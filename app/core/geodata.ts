// Airport + runway lookups, runtime-agnostic.
// The PC server loads everything at startup (loadAll). The Cloudflare Worker loads small 1°×1° tiles on demand
// (addTile), so it never parses megabytes of JSON inside a 10 ms CPU budget.
import { distanceKm } from '../shared/geo';
import type { AirportRef } from '../shared/types';
import airlinesJson from '../data/airlines.json';

export type Ap = { iata: string | null; icao: string | null; name: string; city: string | null; cc: string; lat: number; lon: number; elev: number | null; size: number; sched: boolean };
export type RunwayEnd = { id: string; lat: number; lon: number; hdg: number | null; elev: number | null };
export type Runway = { le: RunwayEnd; he: RunwayEnd; len: number | null };
export type AirlineLogoInfo = { slug: string; name: string; iata: string | null; cc: string | null; color: string | null; icon: boolean; logo: boolean; logoDark: boolean; iconDark: boolean };
export type Tile = { airports: (Ap & { runways?: Runway[] })[] };

export const AIRLINE_LOGOS = airlinesJson as unknown as Record<string, AirlineLogoInfo>;
export const AIRPORTS: Ap[] = [];
export const RUNWAYS: Record<string, Runway[]> = {};

const byIata = new Map<string, Ap>();
const byIcao = new Map<string, Ap>();
const loadedTiles = new Set<string>();

function index(a: Ap) {
  if (a.icao && byIcao.has(a.icao)) return;
  AIRPORTS.push(a);
  if (a.iata && (!byIata.has(a.iata) || a.size > byIata.get(a.iata)!.size)) byIata.set(a.iata, a);
  if (a.icao) byIcao.set(a.icao, a);
}

export function loadAll(airports: Ap[], runways: Record<string, Runway[]>) {
  for (const a of airports) index(a);
  Object.assign(RUNWAYS, runways);
}

export const tileKey = (lat: number, lon: number) => `${Math.floor(lat)}_${Math.floor(lon)}`;
export const hasTile = (key: string) => loadedTiles.has(key);

export function addTile(key: string, tile: Tile) {
  loadedTiles.add(key);
  for (const a of tile.airports) {
    const { runways, ...ap } = a;
    index(ap);
    if (ap.icao && runways?.length && !RUNWAYS[ap.icao]) RUNWAYS[ap.icao] = runways;
  }
}

/** Tile keys covering a point plus a margin (km). */
export function tilesAround(lat: number, lon: number, marginKm = 30): string[] {
  const dLat = marginKm / 111, dLon = marginKm / (111 * Math.cos((lat * Math.PI) / 180));
  const keys = new Set<string>();
  for (const la of [lat - dLat, lat, lat + dLat]) for (const lo of [lon - dLon, lon, lon + dLon]) keys.add(tileKey(la, lo));
  return [...keys];
}

let regionNames: Intl.DisplayNames | null = null;
const countryName = (cc: string) => {
  try { regionNames ??= new Intl.DisplayNames(['en'], { type: 'region' }); return regionNames.of(cc.toUpperCase()) ?? null; } catch { return null; }
};

export function toRef(a: Ap, tz: string | null = null): AirportRef {
  return { iata: a.iata, icao: a.icao, name: a.name, city: a.city, country: countryName(a.cc), cc: a.cc.toLowerCase(), lat: a.lat, lon: a.lon, tz };
}

export const airportByCode = (code: string | null) => (code ? (code.length === 3 ? byIata.get(code) : byIcao.get(code)) ?? null : null);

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
