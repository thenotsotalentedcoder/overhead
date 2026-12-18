// Where the display is running, and the few things that differ between a browser (served by the PC tracker or
// Cloudflare) and the Android app (which runs the tracker itself and talks to FR24 directly).
import { Capacitor, CapacitorHttp } from '@capacitor/core';
import type { SearchHit } from '../core/fr24';
import type { Place, Preset, Settings } from '../shared/types';

export const isNative = Capacitor.isNativePlatform();

const PRESETS_KEY = 'aft.presets';

/** Flight / airport search for Settings. */
export async function searchFlights(q: string): Promise<SearchHit[]> {
  if (isNative) {
    const [{ search }] = await Promise.all([import('../core/fr24'), import('./local/hub').then(h => h.ready())]);
    return search(q);
  }
  const r = await fetch(`/api/search?q=${encodeURIComponent(q)}`);
  if (!r.ok) throw new Error('search unavailable');
  return r.json();
}

/** The home location the PC tracker was configured with (the app has none: it can use the phone's location). */
export async function configuredHome(): Promise<Place | null> {
  if (isNative) return null;
  const c = await (await fetch('/api/config')).json();
  return c?.home ?? null;
}

/** Settings and presets kept for this screen. The app keeps them on the phone; browsers also sync to the tracker. */
export async function loadDevice(id: string): Promise<{ settings?: Settings; presets?: Preset[] } | null> {
  if (isNative) {
    try { return { presets: JSON.parse(localStorage.getItem(PRESETS_KEY) ?? '[]') }; } catch { return { presets: [] }; }
  }
  const r = await fetch(`/api/device/${id}`);
  return r.ok ? r.json() : null;
}

export async function saveDevice(id: string, body: { settings?: Settings; presets?: Preset[] }): Promise<void> {
  if (isNative) {
    if (body.presets) localStorage.setItem(PRESETS_KEY, JSON.stringify(body.presets));
    return;
  }
  await fetch(`/api/device/${id}`, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
}

/**
 * Logos are drawn on a canvas (pixel art), which needs image bytes the page may read. In a browser the tracker's
 * /api/img proxy provides that; in the app, images from other sites are fetched natively and handed over as blobs.
 * Same-site files and hosts that allow it (jsDelivr) load as they are.
 */
const blobCache = new Map<string, Promise<string>>();
export function readableImage(src: string): Promise<string> {
  if (!isNative || !/^https?:\/\//.test(src) || src.startsWith('https://cdn.jsdelivr.net/')) return Promise.resolve(src);
  if (!blobCache.has(src)) {
    blobCache.set(src, (async () => {
      const r = await CapacitorHttp.get({ url: src, responseType: 'blob', connectTimeout: 10000, readTimeout: 10000 });
      if (r.status !== 200 || typeof r.data !== 'string') throw new Error(`image ${r.status}`);
      const type = String(r.headers['Content-Type'] ?? r.headers['content-type'] ?? 'image/png');
      const bin = atob(r.data);
      const bytes = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
      return URL.createObjectURL(new Blob([bytes], { type }));
    })().catch(e => { blobCache.delete(src); throw e; }));
  }
  return blobCache.get(src)!;
}
