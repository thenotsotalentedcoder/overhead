// Cautious flight-phase inference. Returns null whenever the evidence is thin:
// the spec prefers no status over a wrong one.
import { angleDiff, enu, distanceKm } from '../shared/geo';
import type { Phase, PhaseCode } from '../shared/types';
import type { Runway } from './geodata';

export type Sample = { ts: number; lat: number; lon: number; alt: number; gs: number; track: number; onGround: boolean; vs?: number | null };

export type PhaseContext = {
  airports: { icao: string; iata: string | null; city: string | null; elev: number | null; lat: number; lon: number; runways: Runway[] }[];
  originCode: string | null; // ICAO or IATA
  destinationCode: string | null;
  takeoff: number | null;
  touchdown: number | null;
  /** add to a barometric altitude to get altitude above sea level (from the local QNH); 0 when unknown */
  altOffsetFt?: number;
};

const LABEL: Record<PhaseCode, string> = {
  parked: 'On ground', 'on-ground': 'On ground', 'taxi-out': 'Taxiing out', 'taking-off': 'Taking off', climbing: 'Climbing',
  cruising: 'Cruising', descending: 'Descending', approach: 'On approach', final: 'Final approach', landing: 'Landing',
  'just-landed': 'Just landed', 'taxi-in': 'Taxiing in',
};

const mk = (code: PhaseCode, runway: string | null = null, label = LABEL[code]): Phase => ({ code, label, runway });

type Align = { end: string; along: number; cross: number; hdgDiff: number; onRunway: boolean; lenKm: number; airport: PhaseContext['airports'][number] };

/** Alignment with every runway end near the aircraft. `along` > 0 means before the threshold (approach side), km. */
function alignments(s: Sample, ctx: PhaseContext): Align[] {
  const out: Align[] = [];
  for (const ap of ctx.airports) {
    for (const rw of ap.runways) {
      for (const [end, other] of [[rw.le, rw.he], [rw.he, rw.le]] as const) {
        const hdg = end.hdg ?? null;
        if (hdg == null) continue;
        const d = enu(end.lat, end.lon, s.lat, s.lon);
        const ux = Math.sin((hdg * Math.PI) / 180), uy = Math.cos((hdg * Math.PI) / 180);
        const along = -(d.e * ux + d.n * uy);
        const cross = Math.abs(d.e * uy - d.n * ux);
        const lenKm = distanceKm(end.lat, end.lon, other.lat, other.lon);
        out.push({ end: end.id, along, cross, hdgDiff: angleDiff(s.track, hdg), onRunway: cross < 0.07 && along <= 0.05 && along >= -lenKm - 0.05, lenKm, airport: ap });
      }
    }
  }
  return out;
}

/** Vertical speed: feed value when non-zero, else derived from ≥20 s of history. */
export function verticalSpeed(cur: Sample, hist: Sample[]): number | null {
  if (cur.vs != null && cur.vs !== 0) return cur.vs;
  const ref = [...hist].reverse().find(h => cur.ts - h.ts >= 20 && cur.ts - h.ts <= 120 && !h.onGround);
  if (!ref || cur.onGround) return cur.vs ?? null;
  return ((cur.alt - ref.alt) / (cur.ts - ref.ts)) * 60;
}

/**
 * On the ground for phase purposes: FR24's flag, or FR24 altitude at its 0 floor while at runway speed or slower on
 * or right next to a runway. The flag lags touchdown by a few seconds (seen: 0 ft at 112 kt on Karachi 25L still
 * flagged airborne), and FR24 never reports a real height of 0 (it floors barometric altitude there).
 */
export function groundedNow(s: Sample, ctx: PhaseContext): boolean {
  if (s.onGround) return true;
  if (s.alt > 0 || s.gs >= 200) return false;
  if (s.gs < 60) return true; // at the 0 ft floor and slower than anything that flies: on the ground, anywhere
  return alignments(s, ctx).some(a => a.cross < 0.25 && a.along < 1.5 && a.along > -a.lenKm - 0.5);
}

export function inferPhase(raw: Sample, hist: Sample[], ctx: PhaseContext): Phase | null {
  const cur: Sample = groundedNow(raw, ctx) && !raw.onGround ? { ...raw, onGround: true } : raw;
  const al = alignments(cur, ctx);
  const now = cur.ts;
  const lastAirborne = [...hist].reverse().find(h => !h.onGround && h.alt > 0)?.ts ?? null;
  const lastGround = [...hist].reverse().find(h => h.onGround)?.ts ?? null;
  const touchdown = ctx.touchdown ?? (cur.onGround && lastAirborne ? lastAirborne : null);
  const sinceTouchdown = touchdown ? now - touchdown : Infinity;

  if (cur.onGround) {
    const rwy = al.find(a => a.onRunway && a.hdgDiff < 20);
    if (cur.gs > 40 && rwy) {
      const prev = [...hist].reverse().find(h => now - h.ts >= 4 && now - h.ts <= 30 && h.onGround);
      const trend = prev ? cur.gs - prev.gs : 0;
      if (sinceTouchdown < 120 || trend < -3) return mk('landing', rwy.end, `Landing, runway ${rwy.end}`);
      if (trend > 3 && !ctx.takeoff) return mk('taking-off', rwy.end, `Taking off, runway ${rwy.end}`);
      // first sight of it at speed on the runway, no trend yet: the flight plan says which way it is going
      const ap = rwy.airport, here = (c: string | null) => !!c && (c === ap.icao || c === ap.iata);
      if (here(ctx.destinationCode) && !here(ctx.originCode)) return mk('landing', rwy.end, `Landing, runway ${rwy.end}`);
      if (here(ctx.originCode) && !here(ctx.destinationCode) && !ctx.takeoff) return mk('taking-off', rwy.end, `Taking off, runway ${rwy.end}`);
      return mk('on-ground');
    }
    if (sinceTouchdown < 180) return mk('just-landed');
    if (cur.gs < 4) return mk('parked'); // stationary; label stays "On ground"
    if (sinceTouchdown < 25 * 60) return mk('taxi-in');
    // Taxiing out only when the flight is due to depart from this airport and has not flown yet.
    const here = ctx.airports[0];
    const fromHere = here && ctx.originCode && (ctx.originCode === here.icao || ctx.originCode === here.iata);
    if (fromHere && !ctx.takeoff && !lastAirborne) return mk('taxi-out');
    return mk('on-ground');
  }

  const vs = verticalSpeed(cur, hist);
  const near = ctx.airports[0];
  const agl = cur.alt + (ctx.altOffsetFt ?? 0) - (near?.elev ?? 0);

  // Taking off: wheels-up within the last ~90 s, still low.
  const wheelsUp = ctx.takeoff ?? (lastGround && lastAirborne ? lastGround : null);
  if (wheelsUp && now - wheelsUp < 90 && agl < 2500 && (vs == null || vs > 0)) {
    const dep = al.filter(a => a.hdgDiff < 25 && a.along < 0 && a.cross < 1.5).sort((a, b) => a.cross - b.cross)[0];
    return mk('taking-off', dep?.end ?? null, dep ? `Taking off, runway ${dep.end}` : 'Taking off');
  }

  // Final approach: established on an extended centreline, low, not climbing.
  const fin = al
    .filter(a => a.along > 0 && a.along < 16 && a.cross < 1.2 + a.along * 0.05 && a.hdgDiff < 20)
    .filter(a => agl < 4500 && (vs == null || vs < 300))
    .sort((a, b) => a.cross - b.cross)[0];
  if (fin) return mk('final', fin.end, `Final approach, runway ${fin.end}`);

  const destIsNear = near && ctx.destinationCode && (ctx.destinationCode === near.icao || ctx.destinationCode === near.iata);
  if (destIsNear && cur.alt < 12000 && (vs == null || vs < 300)) {
    return mk('approach', null, near.city ? `On approach to ${near.city}` : 'On approach');
  }

  if (vs != null && vs < -400) return mk('descending');
  if (vs != null && vs > 400) return mk('climbing');
  if (vs != null && Math.abs(vs) <= 400 && cur.alt >= 20000) return mk('cruising');
  return null;
}
