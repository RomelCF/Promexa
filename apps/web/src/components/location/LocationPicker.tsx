'use client';

import { useEffect, useRef, useState } from 'react';
import type { CircleMarker, Map as LeafletMap } from 'leaflet';

type Point = { latitude: number; longitude: number };

interface LocationPickerProps {
  latitude?: number | null;
  longitude?: number | null;
  onSelect: (latitude: number, longitude: number) => void;
}

const LIMA_CENTER: Point = { latitude: -12.0464, longitude: -77.0428 };

export default function LocationPicker({ latitude, longitude, onSelect }: LocationPickerProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const mapRef = useRef<LeafletMap | null>(null);
  const markerRef = useRef<CircleMarker | null>(null);
  const leafletRef = useRef<typeof import('leaflet') | null>(null);
  const pointRef = useRef<Point | null>(null);
  const onSelectRef = useRef(onSelect);
  const [loading, setLoading] = useState(true);

  pointRef.current = latitude != null && longitude != null ? { latitude, longitude } : null;
  onSelectRef.current = onSelect;

  useEffect(() => {
    let active = true;
    void import('leaflet').then(leaflet => {
      if (!active || !containerRef.current) return;
      leafletRef.current = leaflet;
      const initialPoint = pointRef.current || LIMA_CENTER;
      const map = leaflet.map(containerRef.current, {
        scrollWheelZoom: false,
        maxBounds: [[-18.5, -81.5], [0.2, -68.5]],
        maxBoundsViscosity: 1,
        minZoom: 5,
      })
        .setView([initialPoint.latitude, initialPoint.longitude], pointRef.current ? 16 : 12);
      mapRef.current = map;
      leaflet.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
        maxZoom: 19,
        attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors',
      }).addTo(map);

      const setMarker = (point: Point) => {
        if (markerRef.current) markerRef.current.setLatLng([point.latitude, point.longitude]);
        else {
          markerRef.current = leaflet.circleMarker([point.latitude, point.longitude], {
            radius: 9,
            color: '#ffffff',
            weight: 3,
            fillColor: '#146b50',
            fillOpacity: 1,
          }).addTo(map);
        }
      };

      if (pointRef.current) setMarker(pointRef.current);
      map.on('click', event => {
        const point = { latitude: event.latlng.lat, longitude: event.latlng.lng };
        setMarker(point);
        onSelectRef.current(point.latitude, point.longitude);
      });
      setLoading(false);
    });

    return () => {
      active = false;
      mapRef.current?.remove();
      mapRef.current = null;
      markerRef.current = null;
      leafletRef.current = null;
    };
  }, []);

  useEffect(() => {
    if (latitude == null || longitude == null || !mapRef.current || !leafletRef.current) return;
    const point = { latitude, longitude };
    if (markerRef.current) markerRef.current.setLatLng([latitude, longitude]);
    else {
      markerRef.current = leafletRef.current.circleMarker([latitude, longitude], {
        radius: 9,
        color: '#ffffff',
        weight: 3,
        fillColor: '#146b50',
        fillOpacity: 1,
      }).addTo(mapRef.current);
    }
    mapRef.current.panTo([point.latitude, point.longitude]);
  }, [latitude, longitude]);

  return (
    <div className="space-y-2">
      <div className="relative overflow-hidden rounded-xl border border-outline-variant/60">
        <div ref={containerRef} className="h-[320px] w-full bg-surface-container-low" aria-label="Mapa para seleccionar ubicación" />
        {loading && (
          <div className="absolute inset-0 flex items-center justify-center bg-surface-container-low text-sm text-outline">
            Cargando mapa...
          </div>
        )}
      </div>
      <p className="text-xs text-outline">Haz clic en el mapa para marcar el punto exacto. Puedes acercar, alejar y mover el mapa.</p>
    </div>
  );
}
