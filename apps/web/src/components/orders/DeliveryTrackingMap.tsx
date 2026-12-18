'use client';

import { useEffect, useRef, useState } from 'react';
import type { CircleMarker, Map as LeafletMap } from 'leaflet';
import { LatLng, pointAlong, shipmentProgress } from '@/lib/route-progress';

interface Props {
  path: LatLng[];
  shippedAt: string;
  estimatedDeliveryAt: string;
  delivered?: boolean;
}

/** Reparto simulado: un punto avanza por el trayecto según el tiempo transcurrido desde el despacho. */
export default function DeliveryTrackingMap({ path, shippedAt, estimatedDeliveryAt, delivered }: Props) {
  const containerRef = useRef<HTMLDivElement>(null);
  const mapRef = useRef<LeafletMap | null>(null);
  const vehicleRef = useRef<CircleMarker | null>(null);
  const [progress, setProgress] = useState(() => (delivered ? 1 : shipmentProgress(shippedAt, estimatedDeliveryAt)));

  useEffect(() => {
    let active = true;
    void import('leaflet').then(leaflet => {
      if (!active || !containerRef.current || path.length < 2) return;
      const map = leaflet.map(containerRef.current, { scrollWheelZoom: false, attributionControl: true });
      leaflet.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
        maxZoom: 19,
        attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors',
      }).addTo(map);
      const line = leaflet.polyline(path, { color: '#1d4ed8', weight: 4, opacity: 0.7, dashArray: '8 6' }).addTo(map);
      leaflet.circleMarker(path[0], { radius: 8, color: '#c2410c', fillColor: '#f97316', fillOpacity: 1, weight: 2 })
        .bindTooltip('Local del negocio', { direction: 'top' }).addTo(map);
      leaflet.circleMarker(path[path.length - 1], { radius: 8, color: '#15803d', fillColor: '#22c55e', fillOpacity: 1, weight: 2 })
        .bindTooltip('Tu dirección de entrega', { direction: 'top' }).addTo(map);
      vehicleRef.current = leaflet.circleMarker(pointAlong(path, progress), {
        radius: 9, color: '#ffffff', fillColor: '#2563eb', fillOpacity: 1, weight: 3,
      }).bindTooltip('Repartidor (simulado)', { direction: 'top' }).addTo(map);
      map.fitBounds(line.getBounds(), { padding: [30, 30] });
      mapRef.current = map;
    });
    return () => { active = false; mapRef.current?.remove(); mapRef.current = null; vehicleRef.current = null; };
    // El mapa se crea una vez por trayecto; el avance se actualiza aparte.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [path]);

  useEffect(() => {
    if (delivered) { setProgress(1); return; }
    const tick = () => setProgress(shipmentProgress(shippedAt, estimatedDeliveryAt));
    tick();
    const timer = setInterval(tick, 1000);
    return () => clearInterval(timer);
  }, [shippedAt, estimatedDeliveryAt, delivered]);

  useEffect(() => { vehicleRef.current?.setLatLng(pointAlong(path, progress)); }, [path, progress]);

  const minutesLeft = Math.max(0, Math.ceil((new Date(estimatedDeliveryAt).getTime() - Date.now()) / 60000));
  return (
    <div className="space-y-2">
      <div ref={containerRef} className="h-64 w-full rounded-lg overflow-hidden border border-surface-container z-0" role="img"
        aria-label={`Mapa del envío: ${Math.round(progress * 100)} % del trayecto recorrido`} />
      <div className="h-2 rounded-full bg-surface-container overflow-hidden" aria-hidden="true">
        <div className="h-full bg-primary transition-[width] duration-1000" style={{ width: `${progress * 100}%` }} />
      </div>
      <p className="text-xs text-on-surface-variant" aria-live="polite">
        {delivered ? 'Entregado.'
          : progress >= 1 ? 'El repartidor debería haber llegado a tu dirección.'
            : `En camino · ${Math.round(progress * 100)} % del trayecto · llega en unos ${minutesLeft} min`}
        {' '}<span className="text-outline">(recorrido simulado)</span>
      </p>
    </div>
  );
}
