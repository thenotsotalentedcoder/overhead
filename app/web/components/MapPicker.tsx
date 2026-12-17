import { useEffect, useRef } from 'react';
import * as maplibregl from 'maplibre-gl';
import 'maplibre-gl/dist/maplibre-gl.css';
// Bundle MapLibre's worker (with its shared chunk) and point the library at it explicitly.
import workerUrl from 'maplibre-gl/dist/maplibre-gl-worker.mjs?worker&url';
maplibregl.setWorkerUrl(workerUrl);
import { destination } from '../../shared/geo';

function circle(lat: number, lon: number, km: number) {
  const pts: [number, number][] = [];
  for (let b = 0; b <= 360; b += 4) { const p = destination(lat, lon, b, km); pts.push([p.lon, p.lat]); }
  return { type: 'Feature' as const, properties: {}, geometry: { type: 'Polygon' as const, coordinates: [pts] } };
}

/** Drop or drag a pin; the circle follows the radius slider. */
export function MapPicker({ lat, lon, radiusKm, onPick, viewer }: { lat: number; lon: number; radiusKm: number; onPick: (lat: number, lon: number) => void; viewer: { lat: number; lon: number } | null }) {
  const box = useRef<HTMLDivElement>(null);
  const map = useRef<maplibregl.Map | null>(null);
  const pin = useRef<maplibregl.Marker | null>(null);
  const you = useRef<maplibregl.Marker | null>(null);
  const pickRef = useRef(onPick);
  pickRef.current = onPick;

  useEffect(() => {
    const m = new maplibregl.Map({
      container: box.current!,
      style: 'https://tiles.openfreemap.org/styles/dark',
      center: [lon, lat],
      zoom: 9.6,
      attributionControl: { compact: true },
    });
    map.current = m;
    const el = document.createElement('div');
    el.className = 'map-pin';
    pin.current = new maplibregl.Marker({ element: el, draggable: true }).setLngLat([lon, lat]).addTo(m);
    pin.current.on('dragend', () => { const p = pin.current!.getLngLat(); pickRef.current(p.lat, p.lng); });
    m.on('click', (e: maplibregl.MapMouseEvent) => pickRef.current(e.lngLat.lat, e.lngLat.lng));
    m.on('load', () => {
      m.addSource('circle', { type: 'geojson', data: circle(lat, lon, radiusKm) });
      m.addLayer({ id: 'circle-fill', type: 'fill', source: 'circle', paint: { 'fill-color': '#ECEBE4', 'fill-opacity': 0.06 } });
      m.addLayer({ id: 'circle-line', type: 'line', source: 'circle', paint: { 'line-color': '#ECEBE4', 'line-width': 1.5, 'line-opacity': 0.7 } });
      const r = destination(lat, lon, 45, radiusKm * 1.5), l = destination(lat, lon, 225, radiusKm * 1.5);
      m.fitBounds([[l.lon, l.lat], [r.lon, r.lat]], { duration: 0, padding: 20 });
    });
    // The basemap references a few POI icons we don't show; supply a blank so nothing is requested or logged.
    m.on('styleimagemissing', (e: { id: string }) => { if (!m.hasImage(e.id)) m.addImage(e.id, { width: 1, height: 1, data: new Uint8Array(4) }); });
    return () => { m.remove(); map.current = null; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    const m = map.current;
    if (!m) return;
    pin.current?.setLngLat([lon, lat]);
    const src = m.getSource('circle') as maplibregl.GeoJSONSource | undefined;
    src?.setData(circle(lat, lon, radiusKm));
    const r = destination(lat, lon, 45, radiusKm * 1.5), l = destination(lat, lon, 225, radiusKm * 1.5);
    m.fitBounds([[l.lon, l.lat], [r.lon, r.lat]], { duration: 400, padding: 20 });
  }, [lat, lon, radiusKm]);

  useEffect(() => {
    const m = map.current;
    if (!m) return;
    you.current?.remove();
    you.current = null;
    if (viewer && (Math.abs(viewer.lat - lat) > 1e-4 || Math.abs(viewer.lon - lon) > 1e-4)) {
      const el = document.createElement('div');
      el.className = 'map-you';
      el.title = 'You';
      you.current = new maplibregl.Marker({ element: el }).setLngLat([viewer.lon, viewer.lat]).addTo(m);
    }
  }, [viewer?.lat, viewer?.lon, lat, lon]);

  return <div className="map-picker" ref={box} />;
}
