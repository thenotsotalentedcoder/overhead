import type { AirportRef, Settings } from './types';

// Neutral public default (Karachi city centre). Your real home comes from config.local.json / HOME_LAT+HOME_LON
// on the server (never committed), or from the map pin / device location in settings.
export const DEFAULT_HOME = { lat: 24.8607, lon: 67.0011, label: 'Karachi', source: 'default' as const };

export const KHI: AirportRef = {
  iata: 'KHI', icao: 'OPKC', name: 'Jinnah International Airport', city: 'Karachi', country: 'Pakistan',
  cc: 'pk', lat: 24.90654, lon: 67.16080, tz: 'Asia/Karachi',
};

export const DEFAULT_SETTINGS: Settings = {
  v: 1,
  tracking: {
    mode: 'nearby',
    centre: { ...DEFAULT_HOME },
    radiusKm: 10,
    viewer: { ...DEFAULT_HOME },
    airport: null,
    anchor: KHI,
    pins: [],
    afterLanding: { mode: 'return', delayMin: 10 },
    earlyWarning: true,
    preference: 'priority',
  },
  display: {
    layout: 'classic',
    title: 'airline',
    flightId: 'iata',
    logo: 'large',
    route: { codes: 'iata', cities: true, airportNames: false, countries: false, anchorWording: true, flags: false },
    aircraft: 'model',
    metrics: { slots: ['altitude', 'speed', 'distance', 'direction'], adaptive: true },
    units: { speed: 'kt', altitude: 'ft', vspeed: 'fpm', distance: 'km', direction: 'cardinal' },
    timing: { show: true, progress: true, clock: '24', zone: 'device' },
    rotation: { seconds: 8, transition: 'fade', overflow: 'count', max: 5 },
    appearance: { theme: 'amber', logoStyle: 'colour', pixelLogos: true, density: 'standard' },
    viewing: { distance: 'desk', orientation: 'auto' },
    screen: {
      brightness: 1,
      sleep: { on: false, from: '01:00', to: '07:00' },
      nightDim: { on: true, from: '23:00', to: '07:00', level: 0.55 },
      pixelShift: true,
      keepAwake: true,
    },
    idle: { content: 'combined', count: 3, date: true, alternate: true },
    motion: { reduced: false, lightweight: false },
    status: true,
    audio: { on: false, volume: 0.5, keepOnIdle: true, sleepMin: 0, indicator: true, nightQuieter: true },
  },
};

const LAYOUTS = ['classic', 'technical', 'journey', 'board'];
const THEMES = ['amber', 'white', 'green', 'red', 'colour'];

/** Deep-merge stored settings over defaults so new fields always exist; map retired values to current ones. */
export function withDefaults(s: unknown): Settings {
  const out = merged(s);
  const d = out.display;
  if (!LAYOUTS.includes(d.layout)) d.layout = (d.layout as string) === 'strips' ? 'board' : 'classic';
  if (!THEMES.includes(d.appearance.theme)) d.appearance.theme = 'amber';
  return out;
}

function merged(s: unknown): Settings {
  const merge = (d: any, v: any): any => {
    if (Array.isArray(d)) return Array.isArray(v) ? v : d;
    if (d && typeof d === 'object') {
      if (v === null) return null; // a nullable field the user cleared (e.g. anchor airport)
      const out: any = {};
      for (const k of Object.keys(d)) out[k] = merge(d[k], v?.[k]);
      // keep nullable object fields that defaults set to null
      for (const k of Object.keys(v ?? {})) if (!(k in out)) out[k] = v[k];
      return out;
    }
    if (d === null) return v === undefined ? null : v;
    return v === undefined || typeof v !== typeof d ? d : v;
  };
  return merge(DEFAULT_SETTINGS, s ?? {});
}
