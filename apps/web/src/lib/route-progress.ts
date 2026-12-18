export type LatLng = [number, number];

/** Avance simulado del reparto (0 a 1): del despacho a la llegada estimada. */
export function shipmentProgress(shippedAt: string | Date, estimatedAt: string | Date, now = Date.now()): number {
  const start = new Date(shippedAt).getTime();
  const end = new Date(estimatedAt).getTime();
  if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start) return 1;
  return Math.min(1, Math.max(0, (now - start) / (end - start)));
}

// Distancia plana corregida por latitud: suficiente para repartir el avance dentro de una ciudad.
const segmentLength = ([lat1, lng1]: LatLng, [lat2, lng2]: LatLng) => {
  const x = (lng2 - lng1) * Math.cos(((lat1 + lat2) / 2) * Math.PI / 180);
  return Math.hypot(x, lat2 - lat1);
};

/** Punto del trayecto a una fracción de su longitud total (no del número de puntos). */
export function pointAlong(path: LatLng[], fraction: number): LatLng {
  if (!path.length) throw new Error('El trayecto está vacío');
  if (path.length === 1 || fraction <= 0) return path[0];
  if (fraction >= 1) return path[path.length - 1];
  const lengths = path.slice(1).map((point, i) => segmentLength(path[i], point));
  let remaining = lengths.reduce((sum, length) => sum + length, 0) * fraction;
  for (let i = 0; i < lengths.length; i++) {
    if (remaining <= lengths[i] && lengths[i] > 0) {
      const t = remaining / lengths[i];
      return [path[i][0] + (path[i + 1][0] - path[i][0]) * t, path[i][1] + (path[i + 1][1] - path[i][1]) * t];
    }
    remaining -= lengths[i];
  }
  return path[path.length - 1];
}
