// Per-device settings & presets: validation shared by the PC server and the Worker.
import { withDefaults } from '../shared/defaults';
import type { Preset, Settings } from '../shared/types';

export type DeviceRecord = { settings: Settings; presets: Preset[]; seen: number };
export const validDevice = (id: string) => /^[a-zA-Z0-9-]{6,64}$/.test(id);

export function updateDevice(cur: DeviceRecord | undefined, body: { settings?: unknown; presets?: unknown } | null): DeviceRecord {
  const rec: DeviceRecord = cur ?? { settings: withDefaults({}), presets: [], seen: 0 };
  if (body?.settings) rec.settings = withDefaults(body.settings);
  if (Array.isArray(body?.presets)) {
    rec.presets = (body!.presets as Preset[]).slice(0, 20).map(p => ({
      name: String(p.name).slice(0, 40), settings: withDefaults(p.settings), savedAt: Number(p.savedAt) || Date.now(),
    }));
  }
  rec.seen = Date.now();
  return rec;
}

export const readDevice = (rec: DeviceRecord | undefined) => ({ settings: rec ? withDefaults(rec.settings) : null, presets: rec?.presets ?? [] });

/** Allowed image hosts for the photo / logo proxy. */
export const IMG_HOSTS = new Set(['cdn.jetphotos.com', 'cdn.flightradar24.com', 'www.flightradar24.com', 'images.flightradar24.com']);
export const imageType = (pathname: string) => (/\.png$/i.test(pathname) ? 'image/png' : /\.svg$/i.test(pathname) ? 'image/svg+xml' : 'image/jpeg');

/** Messages a screen sends over the live channel. */
export type ClientMsg =
  | { type: 'subscribe'; tracking: unknown }
  | { type: 'idle'; code: string; lat?: number; lon?: number };
export const validCode = (c: unknown): c is string => typeof c === 'string' && /^[A-Za-z0-9]{3,4}$/.test(c);
