// Airport search and "nearest airport" in the browser, from a static file (no server work, free on Cloudflare).
import { distanceKm } from '../shared/geo';
import type { AirportRef } from '../shared/types';

type Row = [string | null, string | null, string, string | null, string, number, number, number, 0 | 1];
let rows: Promise<Row[]> | null = null;
const load = () => (rows ??= fetch('/data/airports-search.json').then(r => r.json()).catch(() => { rows = null; return []; }));

let names: Intl.DisplayNames | null = null;
const country = (cc: string) => { try { names ??= new Intl.DisplayNames(['en'], { type: 'region' }); return names.of(cc.toUpperCase()) ?? null; } catch { return null; } };
const ref = (r: Row): AirportRef => ({ iata: r[0], icao: r[1], name: r[2], city: r[3], country: country(r[4]), cc: r[4].toLowerCase(), lat: r[5], lon: r[6], tz: null });

export async function searchAirports(q: string, limit = 8): Promise<AirportRef[]> {
  const s = q.trim().toLowerCase();
  if (s.length < 2) return [];
  const scored: [number, Row][] = [];
  for (const r of await load()) {
    const [iata, icao, name, city] = r;
    let score = 0;
    if (iata?.toLowerCase() === s) score = 100;
    else if (icao?.toLowerCase() === s) score = 95;
    else if (city?.toLowerCase() === s) score = 80;
    else if (city?.toLowerCase().startsWith(s)) score = 60;
    else if (name.toLowerCase().includes(s)) score = 40;
    else if (city?.toLowerCase().includes(s)) score = 30;
    if (score) scored.push([score + r[7] * 5 + (r[8] ? 5 : 0), r]);
  }
  return scored.sort((a, b) => b[0] - a[0]).slice(0, limit).map(([, r]) => ref(r));
}

/** Nearest airport with scheduled service (for the quiet screen's arrivals list). */
export async function nearestAirport(lat: number, lon: number, maxKm = 60): Promise<AirportRef | null> {
  let best: Row | null = null, bd = Infinity;
  for (const r of await load()) {
    if (r[7] < 2 || !r[8] || !r[0]) continue;
    if (Math.abs(r[5] - lat) > 1 || Math.abs(r[6] - lon) > 1) continue;
    const d = distanceKm(lat, lon, r[5], r[6]);
    if (d < bd && d <= maxKm) { bd = d; best = r; }
  }
  return best ? ref(best) : null;
}
