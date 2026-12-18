// METAR from aviationweather.gov (NOAA, free, no key). Decoded conservatively.
import { getJson } from './fr24';
import type { Weather } from '../shared/types';

const WX: Record<string, string> = {
  HZ: 'Haze', FU: 'Smoke', BR: 'Mist', FG: 'Fog', DU: 'Dust', SA: 'Sand', DS: 'Duststorm', SS: 'Sandstorm',
  RA: 'Rain', DZ: 'Drizzle', SH: 'Showers', TS: 'Thunderstorm', SN: 'Snow', GR: 'Hail', SQ: 'Squalls', VA: 'Volcanic ash',
};
const INTENSITY: Record<string, string> = { '-': 'Light', '+': 'Heavy' };

export function decodeWx(wx: string | null | undefined): string | null {
  if (!wx) return null;
  const first = wx.split(' ')[0];
  const m = first.match(/^([+-]|VC)?(MI|BC|PR|DR|BL|SH|TS|FZ)?([A-Z]{2})?([A-Z]{2})?$/);
  if (!m) return null;
  const words: string[] = [];
  if (m[1] && INTENSITY[m[1]]) words.push(INTENSITY[m[1]]);
  if (m[2] === 'TS') words.push('Thunderstorm');
  if (m[2] === 'SH' && !m[3]) words.push('Showers');
  if (m[3]) words.push(words.length ? WX[m[3]]?.toLowerCase() ?? '' : WX[m[3]] ?? '');
  if (m[2] === 'SH' && m[3]) words.push('showers');
  const phrase = words.filter(Boolean).join(' ').trim();
  if (m[1] === 'VC' && phrase) return `${phrase} nearby`;
  return phrase || null;
}

const COVER: Record<string, string> = {
  SKC: 'Clear sky', CLR: 'Clear sky', NSC: 'No significant cloud', NCD: 'No cloud detected', CAVOK: 'Clear, good visibility',
  FEW: 'Few clouds', SCT: 'Scattered clouds', BKN: 'Broken cloud', OVC: 'Overcast',
};

export async function fetchWeather(icao: string): Promise<Weather | null> {
  const arr: any[] = await getJson(`https://aviationweather.gov/api/data/metar?ids=${encodeURIComponent(icao)}&format=json`, 8000);
  const m = arr?.[0];
  if (!m?.rawOb) return null;
  const n = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : null);
  const visib = typeof m.visib === 'number' ? m.visib : typeof m.visib === 'string' && m.visib.startsWith('10') ? 10 : typeof m.visib === 'string' && m.visib.startsWith('6') ? 6.2 : null;
  // Prefer the metric visibility group straight from the raw report (e.g. "5000", "9999").
  const rawVis = String(m.rawOb).match(/\s(\d{4})\s/);
  const visibilityM = rawVis ? (rawVis[1] === '9999' ? 10000 : +rawVis[1]) : visib != null ? Math.round(visib * 1609.34) : null;
  const clouds: any[] = Array.isArray(m.clouds) ? m.clouds : [];
  const top = clouds.length ? clouds[clouds.length - 1] : null;
  const rawCover = (String(m.rawOb).match(/\b(NSC|NCD|SKC|CAVOK)\b/) ?? [])[1];
  const sky = top ? `${COVER[top.cover] ?? top.cover}${top.base ? ` at ${Number(top.base).toLocaleString('en')} ft` : ''}` : rawCover ? COVER[rawCover] : m.cover ? COVER[m.cover] ?? null : null;
  return {
    station: m.icaoId,
    raw: m.rawOb,
    observed: n(m.obsTime),
    tempC: n(m.temp),
    dewC: n(m.dewp),
    windDir: typeof m.wdir === 'number' ? m.wdir : null, // "VRB" → null
    windKt: n(m.wspd),
    gustKt: n(m.wgst),
    visibilityM,
    condition: decodeWx(m.wxString),
    sky,
    // hPa for every station (US "A3005" reports arrive converted); sanity-bounded, since it corrects altitudes
    qnhHpa: typeof m.altim === 'number' && m.altim >= 900 && m.altim <= 1090 ? m.altim : null,
  };
}
