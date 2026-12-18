// Which way is the airport operating? Observed, not assumed: low aircraft established on a runway's
// extended centreline (arriving before the threshold, or departing past it) vote for that direction.
import { fetchArea } from './fr24';
import { airportByCode, RUNWAYS } from './geodata';
import { angleDiff, cardinalWord, destination, distanceKm, enu } from '../shared/geo';
import type { RunwayFlow } from '../shared/types';

type Vote = { ts: number; id: string; hdg: number; kind: 'dep' | 'arr' };
const votes = new Map<string, Vote[]>(); // by airport ICAO
const lastPoll = new Map<string, number>();
const WINDOW_S = 45 * 60;
const POLL_EVERY_MS = 60e3;

export async function observeFlow(icao: string): Promise<void> {
  const ap = airportByCode(icao);
  const rws = RUNWAYS[icao];
  if (!ap || !rws?.length) return;
  if (Date.now() - (lastPoll.get(icao) ?? 0) < POLL_EVERY_MS) return;
  lastPoll.set(icao, Date.now());
  const r = 25;
  const n = destination(ap.lat, ap.lon, 0, r).lat, s = destination(ap.lat, ap.lon, 180, r).lat;
  const e = destination(ap.lat, ap.lon, 90, r).lon, w = destination(ap.lat, ap.lon, 270, r).lon;
  let rows;
  try { rows = await fetchArea(n, s, w, e); } catch { return; }
  const now = Date.now() / 1000;
  const list = votes.get(icao) ?? [];
  for (const row of rows) {
    if (row.onGround || now - row.ts > 60) continue;
    const agl = row.alt - (ap.elev ?? 0);
    if (agl <= 0 || agl > 5000 || distanceKm(ap.lat, ap.lon, row.lat, row.lon) > 22) continue;
    for (const rw of rws) {
      for (const end of [rw.le, rw.he]) {
        if (end.hdg == null || angleDiff(row.track, end.hdg) > 20) continue;
        const d = enu(end.lat, end.lon, row.lat, row.lon);
        const ux = Math.sin((end.hdg * Math.PI) / 180), uy = Math.cos((end.hdg * Math.PI) / 180);
        const along = -(d.e * ux + d.n * uy); // > 0: before this threshold (approach side)
        const cross = Math.abs(d.e * uy - d.n * ux);
        const vs = row.vs ?? 0;
        let kind: Vote['kind'] | null = null;
        if (along > 0.5 && along < 18 && cross < 1.5 && vs <= 100) kind = 'arr';
        else if (along < -1 && cross < 2.5 && vs > 300 && agl < 4000) kind = 'dep';
        if (kind && !list.some(v => v.ts === row.ts && v.id === end.id)) list.push({ ts: row.ts, id: end.id, hdg: end.hdg, kind });
      }
    }
  }
  votes.set(icao, list.filter(v => now - v.ts < WINDOW_S));
}

/** null unless there is clear, recent evidence (≥ 2 sightings in the last 45 minutes). */
export function currentFlow(icao: string): RunwayFlow | null {
  const now = Date.now() / 1000;
  const list = (votes.get(icao) ?? []).filter(v => now - v.ts < WINDOW_S);
  if (list.length < 2) return null;
  // Group by direction (runway number, ignoring L/R/C).
  const groups = new Map<string, Vote[]>();
  for (const v of list) { const k = v.id.slice(0, 2); groups.set(k, [...(groups.get(k) ?? []), v]); }
  const [num, best] = [...groups.entries()].sort((a, b) => b[1].length - a[1].length)[0];
  if (best.length < Math.max(2, list.length * 0.7)) return null; // mixed operations: say nothing
  const ids = [...new Set(best.map(v => v.id))].sort();
  return {
    runway: ids.length === 1 ? ids[0] : num,
    towards: cardinalWord(best[0].hdg),
    sightings: best.length,
    lastSeen: Math.max(...best.map(v => v.ts)),
  };
}
