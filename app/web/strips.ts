// Flight progress strips, the way an electronic strip board (tower EFS) shows them:
//  - the strip's colour says what the flight is (arrival, departure, transit, local) and never changes;
//  - the bay it sits in says what it is doing now (inbound, runway, outbound, transit, ground), so strips
//    move between bays as flights progress;
//  - boxes: time · callsign with type/wake and registration · departure/destination · level · phase/runway.
import type { AirportRef, Flight, Settings } from '../shared/types';
import { altitudeFt, fmtTime, trendOf, zoneFor, type Trend } from './format';
import { wakeCat } from './wake';

export type Purpose = 'arr' | 'dep' | 'transit' | 'local';
export type BayKey = 'inbound' | 'runway' | 'outbound' | 'transit' | 'ground';

const same = (a: AirportRef | null, b: AirportRef | null) => !!a && !!b && ((!!a.icao && a.icao === b.icao) || (!!a.iata && a.iata === b.iata));

/** What the flight is, relative to the watched airport. Without one, from what it is doing (and the bays say so). */
export function purposeOf(f: Flight, anchor: AirportRef | null): Purpose {
  if (!f.origin && !f.destination) return 'local';
  if (anchor) {
    if (same(f.destination, anchor)) return 'arr';
    if (same(f.origin, anchor)) return 'dep';
    return 'transit';
  }
  const t = trendOf(f);
  return t === 'down' ? 'arr' : t === 'up' ? 'dep' : 'transit';
}

const RUNWAY_PHASES = new Set(['taking-off', 'final', 'landing']);

export function bayOf(f: Flight, p: Purpose): BayKey {
  const c = f.phase?.code;
  if (c && RUNWAY_PHASES.has(c)) return 'runway';
  if (c === 'just-landed' && f.pos.gs >= 40) return 'runway';
  if (f.pos.onGround) return 'ground';
  if (p === 'arr') return 'inbound';
  if (p === 'dep') return 'outbound';
  return 'transit';
}

export const BAY_ORDER: BayKey[] = ['inbound', 'runway', 'outbound', 'transit', 'ground'];

export function bayLabel(b: BayKey, anchored: boolean): string {
  if (anchored) return { inbound: 'Inbound', runway: 'Runway', outbound: 'Outbound', transit: 'Transit', ground: 'Ground' }[b];
  return { inbound: 'Descending', runway: 'Runway', outbound: 'Climbing', transit: 'Level', ground: 'Ground' }[b];
}

export type StripData = {
  id: string;
  purpose: Purpose;
  bay: BayKey;
  callsign: string;
  type: string | null; // "A359/H"
  reg: string | null;
  adep: string | null;
  ades: string | null;
  level: string; // hundreds of feet ("034"), or GND
  trend: Trend | null;
  sub: string | null; // under the level: ground speed, or what it is doing on the ground
  time: { label: string; value: string } | null;
  phase: string | null; // "Final", "Taxi"
  runway: string | null;
  sortKey: number;
};

const PHASE_WORD: Record<string, string> = {
  parked: 'Stand', 'on-ground': 'Ground', 'taxi-out': 'Taxi', 'taxi-in': 'Taxi', 'taking-off': 'Take-off', climbing: 'Climb', cruising: 'Cruise',
  descending: 'Descent', approach: 'Approach', final: 'Final', landing: 'Landing', 'just-landed': 'Landed',
};

const code = (a: AirportRef | null) => a?.icao ?? a?.iata ?? null;

export function stripData(f: Flight, s: Settings, now: number): StripData {
  const d = s.display;
  const anchor = s.tracking.anchor ?? (s.tracking.mode === 'airport' ? s.tracking.airport : null);
  const purpose = purposeOf(f, anchor);
  const bay = bayOf(f, purpose);
  const t = f.times;
  const wake = wakeCat(f.typeCode);
  const clock = (v: number, a: AirportRef | null) => fmtTime(v, d, zoneFor(d, a));

  // The one time that matters for this strip, with the abbreviation a controller would write next to it.
  let time: StripData['time'] = null;
  if (t?.touchdown) time = { label: 'LDG', value: clock(t.touchdown, f.destination) };
  else if (f.pos.onGround && !t?.takeoff && (t?.estimatedDeparture || t?.scheduledDeparture)) time = t.estimatedDeparture ? { label: 'ETD', value: clock(t.estimatedDeparture, f.origin) } : { label: 'STD', value: clock(t.scheduledDeparture!, f.origin) };
  else if (purpose === 'dep' && t?.takeoff) time = { label: 'ATD', value: clock(t.takeoff, f.origin) };
  else if (t?.eta && !f.pos.onGround) time = { label: 'ETA', value: clock(t.eta, f.destination) };
  else if (t?.takeoff) time = { label: 'ATD', value: clock(t.takeoff, f.origin) };

  const onGround = f.pos.onGround;
  const sub = onGround ? (f.pos.gs >= 4 ? `${Math.round(f.pos.gs)} kt` : null) : `${Math.round(f.pos.gs)} kt`;
  const sortKey = bay === 'inbound' ? (t?.eta ?? now + 1e6) : bay === 'outbound' ? -(t?.takeoff ?? 0) : f.geom.distKm;

  return {
    id: f.id,
    purpose,
    bay,
    callsign: f.callsign ?? f.flightNumber ?? f.reg ?? '',
    type: f.typeCode ? (wake ? `${f.typeCode}/${wake}` : f.typeCode) : null,
    reg: f.reg && f.reg.replace(/-/g, '') !== (f.callsign ?? '').replace(/-/g, '') ? f.reg : null,
    adep: code(f.origin),
    ades: code(f.destination),
    // hundreds of feet, as on a strip: a flight level at/above 10,000 ft, QNH altitude below (see altitudeFt)
    level: onGround ? 'GND' : (() => { const a = altitudeFt(f); return a == null ? 'GND' : a === 'near-ground' ? '000' : String(Math.max(0, Math.round(a.ft / 100))).padStart(3, '0'); })(),
    trend: onGround ? null : trendOf(f),
    sub,
    time,
    phase: f.phase ? PHASE_WORD[f.phase.code] ?? null : null,
    runway: f.phase?.runway ?? null,
    sortKey,
  };
}

/** Strips grouped into bays, in board order; empty bays are left out. */
export function bays(flights: Flight[], s: Settings, now: number): { key: BayKey; strips: StripData[] }[] {
  const all = flights.map(f => stripData(f, s, now));
  return BAY_ORDER.map(key => ({ key, strips: all.filter(x => x.bay === key).sort((a, b) => a.sortKey - b.sortKey) })).filter(b => b.strips.length);
}
