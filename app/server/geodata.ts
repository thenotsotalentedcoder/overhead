import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { distanceKm } from '../shared/geo';
import type { AirportRef } from '../shared/types';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const load = (f: string) => JSON.parse(fs.readFileSync(path.join(root, 'data', f), 'utf8'));

type Ap = { iata: string | null; icao: string | null; name: string; city: string | null; cc: string; lat: number; lon: number; elev: number | null; size: number; sched: boolean };
export type RunwayEnd = { id: string; lat: number; lon: number; hdg: number | null; elev: number | null };
export type Runway = { le: RunwayEnd; he: RunwayEnd; len: number | null };
export type AirlineLogoInfo = { slug: string; name: string; iata: string | null; cc: string | null; color: string | null; icon: boolean; logo: boolean; logoDark: boolean; iconDark: boolean };

export const AIRPORTS: Ap[] = load('airports.json');
export const RUNWAYS: Record<string, Runway[]> = load('runways.json');
export const AIRLINE_LOGOS: Record<string, AirlineLogoInfo> = load('airlines.json');

const byIata = new Map<string, Ap>();
const byIcao = new Map<string, Ap>();
for (const a of AIRPORTS) {
  if (a.iata && (!byIata.has(a.iata) || a.size > byIata.get(a.iata)!.size)) byIata.set(a.iata, a);
  if (a.icao) byIcao.set(a.icao, a);
}

const regionNames = new Intl.DisplayNames(['en'], { type: 'region' });
const countryName = (cc: string) => { try { return regionNames.of(cc.toUpperCase()) ?? null; } catch { return null; } };

export function toRef(a: Ap, tz: string | null = null): AirportRef {
  return { iata: a.iata, icao: a.icao, name: a.name, city: a.city, country: countryName(a.cc), cc: a.cc.toLowerCase(), lat: a.lat, lon: a.lon, tz };
}

export const airportByCode = (code: string | null) => (code ? (code.length === 3 ? byIata.get(code) : byIcao.get(code)) ?? null : null);

export function searchAirports(q: string, limit = 8): AirportRef[] {
  const s = q.trim().toLowerCase();
  if (s.length < 2) return [];
  const scored: [number, Ap][] = [];
  for (const a of AIRPORTS) {
    let score = 0;
    if (a.iata?.toLowerCase() === s) score = 100;
    else if (a.icao?.toLowerCase() === s) score = 95;
    else if (a.city?.toLowerCase() === s) score = 80;
    else if (a.city?.toLowerCase().startsWith(s)) score = 60;
    else if (a.name.toLowerCase().includes(s)) score = 40;
    else if (a.city?.toLowerCase().includes(s)) score = 30;
    if (score) scored.push([score + a.size * 5 + (a.sched ? 5 : 0), a]);
  }
  return scored.sort((x, y) => y[0] - x[0]).slice(0, limit).map(([, a]) => toRef(a));
}

/** Airports with runways near a point (for runway alignment and phase inference). */
export function runwaysNear(lat: number, lon: number, maxKm = 25): { icao: string; ap: Ap; runways: Runway[]; distKm: number }[] {
  const out: { icao: string; ap: Ap; runways: Runway[]; distKm: number }[] = [];
  for (const a of AIRPORTS) {
    if (!a.icao || a.size < 2) continue;
    if (Math.abs(a.lat - lat) > 0.4 || Math.abs(a.lon - lon) > 0.4) continue;
    const d = distanceKm(lat, lon, a.lat, a.lon);
    const rw = RUNWAYS[a.icao];
    if (d <= maxKm && rw?.length) out.push({ icao: a.icao, ap: a, runways: rw, distKm: d });
  }
  return out.sort((x, y) => x.distKm - y.distKm);
}

export function nearestScheduledAirport(lat: number, lon: number, maxKm = 60): Ap | null {
  let best: Ap | null = null, bd = Infinity;
  for (const a of AIRPORTS) {
    if (a.size < 2 || !a.sched || !a.iata) continue;
    if (Math.abs(a.lat - lat) > 1 || Math.abs(a.lon - lon) > 1) continue;
    const d = distanceKm(lat, lon, a.lat, a.lon);
    if (d < bd && d <= maxKm) { bd = d; best = a; }
  }
  return best;
}
