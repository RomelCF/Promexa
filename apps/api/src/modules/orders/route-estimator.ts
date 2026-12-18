import { BadRequestException, Injectable, ServiceUnavailableException } from '@nestjs/common';

export interface RouteEstimate {
  distanceKm: number;
  durationMinutes: number;
}

interface Coordinates {
  latitude: number;
  longitude: number;
}

@Injectable()
export class RouteEstimator {
  async estimate(originAddress: string, destinationAddress: string): Promise<RouteEstimate> {
    const [origin, destination] = await Promise.all([
      this.geocode(originAddress),
      this.geocode(destinationAddress),
    ]);
    return this.estimateCoordinates(origin, destination);
  }

  async estimateFromAddressAndCoordinates(originAddress: string, destination: Coordinates): Promise<RouteEstimate> {
    return this.estimateCoordinates(await this.geocode(originAddress), destination);
  }

  async estimateCoordinates(origin: Coordinates, destination: Coordinates): Promise<RouteEstimate> {
    this.validateCoordinates(origin);
    this.validateCoordinates(destination);
    if (process.env.OSRM_ENABLED === 'false') return this.approximateRoute(origin, destination);
    const baseUrl = this.localBaseUrl('OSRM_BASE_URL', 'http://localhost:5000');
    const routeUrl = new URL(
      `${baseUrl}/route/v1/driving/${origin.longitude},${origin.latitude};${destination.longitude},${destination.latitude}`,
    );
    routeUrl.searchParams.set('overview', 'false');
    const result = await this.requestJson(
      routeUrl,
      'El servicio local de rutas (OSRM) no está disponible. Verifica su configuración e inténtalo nuevamente; no se creó el pedido.',
    );
    if (!result || typeof result !== 'object' || !Array.isArray((result as { routes?: unknown }).routes)) {
      throw new ServiceUnavailableException('El servicio local no devolvió una ruta válida');
    }

    const route = (result as { routes: unknown[] }).routes[0];
    if (!route || typeof route !== 'object') {
      throw new BadRequestException('No se encontró una ruta entre las direcciones indicadas');
    }
    const { distance, duration } = route as { distance?: unknown; duration?: unknown };
    if (typeof distance !== 'number' || !Number.isFinite(distance) || distance < 0
      || typeof duration !== 'number' || !Number.isFinite(duration) || duration < 0) {
      throw new ServiceUnavailableException('El servicio local no devolvió una duración de ruta válida');
    }

    return {
      distanceKm: Math.round(distance / 100) / 10,
      durationMinutes: Math.ceil(duration / 60),
    };
  }

  /**
   * Trayecto para simular el envío en el mapa: por calles si hay OSRM; si no (o si falla), línea recta.
   * Nunca bloquea el despacho: el recorrido es solo visual.
   */
  async routePath(origin: Coordinates, destination: Coordinates): Promise<[number, number][]> {
    this.validateCoordinates(origin);
    this.validateCoordinates(destination);
    const straight: [number, number][] = [[origin.latitude, origin.longitude], [destination.latitude, destination.longitude]];
    if (process.env.OSRM_ENABLED === 'false') return straight;
    try {
      const url = new URL(`${this.localBaseUrl('OSRM_BASE_URL', 'http://localhost:5000')}/route/v1/driving/`
        + `${origin.longitude},${origin.latitude};${destination.longitude},${destination.latitude}`);
      url.searchParams.set('overview', 'full');
      url.searchParams.set('geometries', 'geojson');
      const result = await this.requestJson(url, 'OSRM no disponible') as { routes?: { geometry?: { coordinates?: unknown } }[] };
      const coordinates = result?.routes?.[0]?.geometry?.coordinates;
      if (!Array.isArray(coordinates) || coordinates.length < 2) return straight;
      const points = coordinates.filter((point): point is [number, number] => Array.isArray(point)
        && point.length >= 2 && Number.isFinite(point[0]) && Number.isFinite(point[1]));
      if (points.length < 2) return straight;
      // Como mucho ~500 puntos guardados: suficiente para dibujar calles sin inflar la fila del pedido.
      const step = Math.ceil(points.length / 500);
      const sampled = points.filter((_, index) => index % step === 0 || index === points.length - 1);
      return [straight[0], ...sampled.map(([lng, lat]) => [lat, lng] as [number, number]), straight[1]];
    } catch {
      return straight;
    }
  }

  // shortcut: línea recta x1.4 a 20 km/h (tráfico urbano de Lima), no sigue calles; usar OSRM si se necesita la ruta real.
  private approximateRoute(origin: Coordinates, destination: Coordinates): RouteEstimate {
    const rad = Math.PI / 180;
    const a = Math.sin((destination.latitude - origin.latitude) * rad / 2) ** 2
      + Math.cos(origin.latitude * rad) * Math.cos(destination.latitude * rad)
      * Math.sin((destination.longitude - origin.longitude) * rad / 2) ** 2;
    const straightKm = 2 * 6371 * Math.asin(Math.min(1, Math.sqrt(a)));
    // Como OSRM con el extracto de Lima: fuera de la zona no hay pedido.
    if (straightKm > 100) throw new BadRequestException('El punto de entrega está fuera de la zona de envío');
    const distanceKm = straightKm * 1.4;
    return { distanceKm: Math.round(distanceKm * 10) / 10, durationMinutes: Math.ceil(distanceKm / 20 * 60) };
  }

  async reverseGeocode(latitude: number, longitude: number): Promise<string | null> {
    this.validateCoordinates({ latitude, longitude });
    const baseUrl = this.localBaseUrl('NOMINATIM_BASE_URL', 'http://localhost:8080');
    const url = new URL(`${baseUrl}/reverse`);
    url.searchParams.set('format', 'jsonv2');
    url.searchParams.set('lat', String(latitude));
    url.searchParams.set('lon', String(longitude));
    url.searchParams.set('zoom', '18');
    const result = await this.requestJson(
      url,
      'El servicio local de direcciones (Nominatim) no está disponible. Verifica su configuración e inténtalo nuevamente; no se creó el pedido.',
    );
    if (!result || typeof result !== 'object') {
      throw new ServiceUnavailableException('El servicio local de geocodificación devolvió una respuesta inválida');
    }
    const address = (result as { display_name?: unknown }).display_name;
    return typeof address === 'string' && address.trim() ? address.trim().slice(0, 500) : null;
  }

  private async geocode(address: string): Promise<Coordinates> {
    const baseUrl = this.localBaseUrl('NOMINATIM_BASE_URL', 'http://localhost:8080');
    const url = new URL(`${baseUrl}/search`);
    url.searchParams.set('format', 'jsonv2');
    url.searchParams.set('limit', '1');
    url.searchParams.set('countrycodes', 'pe');
    url.searchParams.set('q', `${address}, Perú`);
    const results = await this.requestJson(
      url,
      'El servicio local de direcciones (Nominatim) no está disponible. Verifica su configuración e inténtalo nuevamente; no se creó el pedido.',
    );
    if (!Array.isArray(results) || !results.length) {
      throw new BadRequestException('No se pudo ubicar una de las direcciones. Revísala e intenta nuevamente');
    }

    const match = results[0];
    if (!match || typeof match !== 'object') {
      throw new ServiceUnavailableException('El servicio local de geocodificación devolvió una respuesta inválida');
    }
    const { lat, lon } = match as { lat?: unknown; lon?: unknown };
    const latitude = typeof lat === 'string' ? Number(lat) : NaN;
    const longitude = typeof lon === 'string' ? Number(lon) : NaN;
    if (!Number.isFinite(latitude) || !Number.isFinite(longitude)
      || latitude < -90 || latitude > 90 || longitude < -180 || longitude > 180) {
      throw new ServiceUnavailableException('El servicio local de geocodificación devolvió coordenadas inválidas');
    }
    return { latitude, longitude };
  }

  private validateCoordinates(coordinates: Coordinates): void {
    if (!Number.isFinite(coordinates.latitude) || coordinates.latitude < -90 || coordinates.latitude > 90
      || !Number.isFinite(coordinates.longitude) || coordinates.longitude < -180 || coordinates.longitude > 180) {
      throw new BadRequestException('Las coordenadas de ubicación no son válidas');
    }
  }

  private localBaseUrl(variable: string, fallback: string): string {
    const configured = process.env[variable] || fallback;
    let url: URL;
    try {
      url = new URL(configured);
    } catch {
      throw new ServiceUnavailableException(`La configuración local ${variable} no es una URL válida`);
    }
    const localHosts = new Set(['localhost', '127.0.0.1', '::1', '[::1]', 'nominatim', 'osrm']);
    if (url.protocol !== 'http:' || !localHosts.has(url.hostname.toLowerCase())) {
      throw new ServiceUnavailableException(`${variable} debe apuntar a un servicio de mapas local`);
    }
    return url.toString().replace(/\/+$/, '');
  }

  private async requestJson(url: URL, unavailableMessage: string): Promise<unknown> {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 15000);
    try {
      const response = await fetch(url, {
        signal: controller.signal,
        headers: { 'User-Agent': 'Promexa-local-route-estimator/1.0' },
      });
      if (!response.ok) throw new Error(`Local map service responded with ${response.status}`);
      return await response.json();
    } catch {
      throw new ServiceUnavailableException(unavailableMessage);
    } finally {
      clearTimeout(timeout);
    }
  }
}
