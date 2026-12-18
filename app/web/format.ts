import { cardinal, cardinalWord } from '../shared/geo';
import type { AirportRef, DisplaySettings, Flight, MetricKey, Settings } from '../shared/types';

type D = DisplaySettings;

// ---------- identity ----------

/** ICAO callsign looks like 3 letters + digits/letters, e.g. UAE5M. */
export function flightIdent(f: Flight, d: D): string | null {
  if (d.flightId === 'icao') return f.callsign ?? f.flightNumber;
  return f.flightNumber ?? f.callsign;
}

/** The title line pieces. `strong` = the identifier in ink-1, `soft` = the name in ink-2. */
export function title(f: Flight, d: D, hasBigLogo: boolean): { strong: string | null; soft: string | null } {
  const id = flightIdent(f, d);
  const name = f.airline?.name ?? null;
  switch (d.title) {
    case 'flight': return { strong: id ?? f.reg, soft: name };
    case 'callsign': return { strong: f.callsign ?? id ?? f.reg, soft: name };
    case 'reg': return { strong: f.reg ?? f.callsign ?? id, soft: name };
    default:
      // Airline name as title; with a big logo the name is redundant visually but still useful text.
      return { strong: name ?? id ?? f.reg, soft: name ? id ?? (f.reg && !hasBigLogo ? f.reg : null) : null };
  }
}

export function aircraftLine(f: Flight, d: D): string | null {
  const reg = f.reg;
  switch (d.aircraft) {
    case 'hidden': return null;
    case 'code': return f.typeCode ?? f.model;
    case 'reg': return reg ?? f.model ?? f.typeCode;
    default: {
      const m = f.model ?? f.typeCode;
      if (d.appearance.density === 'detailed' && reg && m) return `${m} · ${reg}`;
      return m;
    }
  }
}

export const airportCode = (a: AirportRef | null, d: D) => (a ? (d.route.codes === 'icao' ? a.icao ?? a.iata : a.iata ?? a.icao) : null);

export function placeLine(a: AirportRef | null, d: D): string | null {
  if (!a) return null;
  const parts: string[] = [];
  if (d.route.airportNames && a.name) parts.push(a.name);
  else if (d.route.cities && (a.city ?? a.name)) parts.push(a.city ?? a.name!);
  if (d.route.countries && a.country && !parts.some(p => p.includes(a.country!))) parts.push(a.country);
  return parts.length ? parts.join(', ') : null;
}

const sameAirport = (a: AirportRef | null, b: AirportRef | null) =>
  !!a && !!b && ((!!a.icao && a.icao === b.icao) || (!!a.iata && a.iata === b.iata));

/** "Arriving from Dubai" / "Departing to Dubai" when the anchor airport is one end of the route. */
export function anchorPhrase(f: Flight, s: Settings): string | null {
  const anchor = s.tracking.anchor;
  if (!s.display.route.anchorWording || !anchor) return null;
  const place = (a: AirportRef | null) => a?.city ?? a?.name ?? a?.iata ?? null;
  if (sameAirport(f.destination, anchor) && f.origin) { const p = place(f.origin); return p ? `Arriving from ${p}` : null; }
  if (sameAirport(f.origin, anchor) && f.destination) { const p = place(f.destination); return p ? `Departing to ${p}` : null; }
  return null;
}

// ---------- status ----------

export type Trend = 'up' | 'down' | 'level' | 'ground';
export type StatusInfo = { text: string; trend: Trend | null };

/** Which way the aircraft is going vertically, from its phase or its climb rate. */
export function trendOf(f: Flight): Trend | null {
  const c = f.phase?.code;
  if (f.pos.onGround || c === 'parked' || c === 'on-ground' || c === 'taxi-out' || c === 'taxi-in' || c === 'just-landed') return 'ground';
  if (c === 'taking-off' || c === 'climbing') return 'up';
  if (c === 'descending' || c === 'approach' || c === 'final' || c === 'landing') return 'down';
  if (c === 'cruising') return 'level';
  if (f.pos.vs != null) return f.pos.vs > 300 ? 'up' : f.pos.vs < -300 ? 'down' : 'level';
  return null;
}

/**
 * What the aircraft is doing, worded for how the display is set up:
 * - your own location set ("Distances from where I am"): "Overhead now", "Passing near you…"
 * - watching an airport: relative to the airport ("Over KHI", "Approaching KHI…")
 * - a map pin without your location: relative to the area, never "you".
 */
export function statusInfo(f: Flight, s: Settings): StatusInfo | null {
  const d = s.display, t = s.tracking, g = f.geom;
  const trend = trendOf(f);
  const mins = (sec: number) => `${Math.max(1, Math.round(sec / 60))} min`;
  const personal = !!t.viewer && t.mode === 'nearby';
  const place = t.mode === 'airport' && t.airport ? (t.airport.iata ?? t.airport.icao ?? t.airport.name ?? 'the airport') : null;
  // On or just off the runway the phase says it best; "nearest in N min" would project a landing aircraft onwards
  // at its landing speed, and "overhead" is the less useful fact.
  if (f.phase && (['taking-off', 'final', 'landing', 'just-landed'] as const).includes(f.phase.code as 'final')) return { trend, text: f.phase.label };
  if (!f.pos.onGround && f.rankReason === 'overhead') {
    const alt = altitudeText(f, d);
    const tail = alt && alt !== 'Near the ground' ? ` · ${alt}` : '';
    return { trend, text: personal ? `Overhead now${tail} · look ${cardinalWord(g.bearing)}` : place ? `Over ${place}${tail}` : `Over the pin${tail}` };
  }
  // A time to the nearest point exists only for a steady path (tracker: kinematics.predictable); under ~45 s
  // it is "passing now" rather than a countdown that would read "1 min" while the aircraft goes by.
  if (!f.pos.onGround && (f.rankReason === 'incoming' || f.rankReason === 'approaching you') && g.closestInSec != null) {
    if (personal && g.closestInSec < 45) return { trend, text: `Passing now · look ${cardinalWord(g.bearing)}` };
    if (personal) return { trend, text: f.rankReason === 'incoming' ? `In from the ${cardinalWord(g.bearing)} · nearest in ${mins(g.closestInSec)}` : `Near you in ${mins(g.closestInSec)} · look ${cardinalWord(g.bearing)}` };
    // Not personal: fall back to what the aircraft is doing, if known; otherwise say where it is relative to the area.
    if (f.phase) return { trend, text: f.phase.label };
    return { trend, text: place ? `Approaching ${place} · ${mins(g.closestInSec)}` : `Entering the area · ${mins(g.closestInSec)}` };
  }
  return f.phase ? { trend, text: f.phase.label } : null;
}

/** Plain text (screen readers, strips). */
export const statusLine = (f: Flight, s: Settings) => statusInfo(f, s)?.text ?? null;

// ---------- altitude ----------

/** At and above this barometric altitude, altitudes are flight levels (standard pressure), as ATC uses them. */
export const TRANSITION_FT = 10000;

/**
 * The altitude to show, or a phrase when a number would mislead:
 *  - on the ground: null (callers say "On ground");
 *  - at FR24's 0 floor while still flagged airborne, or under 100 ft above the nearby airfield (QNH-corrected):
 *    'near-ground' (a number there would be within its own error, and "0 ft" is never true in the air);
 *  - at or above 10,000 ft: the barometric value as reported (a flight level: FL370 reads "37,000 ft");
 *  - below: corrected to the local pressure (QNH), i.e. above sea level. Without a QNH the barometric value can
 *    be a few hundred feet off, so it is rounded to 100 ft and marked approximate.
 */
export function altitudeFt(f: Flight): { ft: number; approx: boolean; below?: boolean } | 'near-ground' | null {
  const p = f.pos;
  if (p.onGround) return null;
  // FR24's 0 floor: with a high QNH the real height can still be hundreds of feet (QNH 1035: up to ~600 ft),
  // so with a QNH the floor becomes an upper bound ("Below 600 ft"); without one, or when that bound is low,
  // "near the ground" is the honest reading.
  if (p.alt <= 0) return p.altAmsl != null && p.aglFt != null && p.aglFt >= 150 ? { ft: Math.ceil(p.altAmsl / 100) * 100, approx: false, below: true } : 'near-ground';
  if (p.alt >= TRANSITION_FT) return { ft: p.alt, approx: false };
  if (p.altAmsl != null) {
    if (p.aglFt != null && p.aglFt < 100) return 'near-ground';
    return { ft: p.altAmsl, approx: false };
  }
  if (p.aglFt != null && p.aglFt < 300) return 'near-ground';
  return { ft: Math.max(100, Math.round(p.alt / 100) * 100), approx: true };
}

/** Altitude as display text ("6,200 ft", "About 2,300 ft"), or "Near the ground"; null on the ground. */
export function altitudeText(f: Flight, d: D): string | null {
  const a = altitudeFt(f);
  if (a == null) return null;
  if (a === 'near-ground') return 'Near the ground';
  const v = fmtAlt(a.ft, d);
  return `${a.below ? 'Below ' : a.approx ? 'About ' : ''}${num(v.v)} ${v.u}`;
}

// ---------- units ----------

export function fmtAlt(ft: number, d: D) {
  if (d.units.altitude === 'm') return { v: Math.round(ft * 0.3048 / 10) * 10, u: 'm' };
  return { v: Math.round(ft / 25) * 25, u: 'ft' };
}
export function fmtSpeed(kt: number, d: D) {
  if (d.units.speed === 'kmh') return { v: Math.round(kt * 1.852), u: 'km/h' };
  if (d.units.speed === 'mph') return { v: Math.round(kt * 1.15078), u: 'mph' };
  return { v: Math.round(kt), u: 'kt' };
}
export function fmtVs(fpm: number, d: D) {
  if (d.units.vspeed === 'ms') return { v: +(fpm * 0.00508).toFixed(1), u: 'm/s' };
  return { v: Math.round(fpm / 50) * 50, u: 'ft/min' };
}
export function fmtDist(km: number, d: D) {
  const v = d.units.distance === 'nm' ? km / 1.852 : d.units.distance === 'mi' ? km / 1.609344 : km;
  const u = d.units.distance === 'nm' ? 'nm' : d.units.distance === 'mi' ? 'mi' : 'km';
  return { v: v < 10 ? +v.toFixed(1) : Math.round(v), u };
}
export const num = (v: number) => v.toLocaleString('en-US');

// ---------- time ----------

export function zoneFor(d: D, airport: AirportRef | null): string | undefined {
  if (d.timing.zone === 'utc') return 'UTC';
  if (d.timing.zone === 'airport' && airport?.tz) return airport.tz;
  return undefined; // device local
}

export function fmtTime(epochS: number, d: D, tz?: string): string {
  return new Intl.DateTimeFormat(d.timing.clock === '12' ? 'en-US' : 'en-GB', {
    hour: d.timing.clock === '12' ? 'numeric' : '2-digit', minute: '2-digit', hour12: d.timing.clock === '12', timeZone: tz,
  }).format(new Date(epochS * 1000));
}

export function fmtDuration(sec: number): string {
  const m = Math.max(0, Math.round(sec / 60));
  if (m < 60) return `${m} min`;
  const h = Math.floor(m / 60), r = m % 60;
  return r ? `${h} h ${r} min` : `${h} h`;
}

// ---------- metrics ----------

export const METRIC_LABEL: Record<MetricKey, string> = {
  altitude: 'Altitude', speed: 'Ground speed', vspeed: 'Vertical speed', track: 'Track', distance: 'Distance',
  direction: 'Direction', eta: 'Arrival', remaining: 'Time remaining', elevation: 'Look up',
};

export type MetricOut = { key: MetricKey | 'landed' | 'tookoff'; label: string; value: string; unit: string | null };

export function metric(k: MetricKey | 'landed' | 'tookoff', f: Flight, s: Settings, now: number): MetricOut | null {
  const d = s.display;
  const p = f.pos;
  switch (k) {
    case 'altitude': {
      if (p.onGround) return { key: k, label: 'Altitude', value: 'On ground', unit: null };
      const al = altitudeFt(f);
      if (al === 'near-ground' || al == null) return { key: k, label: 'Altitude', value: 'Near the ground', unit: null };
      const a = fmtAlt(al.ft, d); return { key: k, label: al.below ? 'Altitude, below' : al.approx ? 'Altitude, about' : 'Altitude', value: num(a.v), unit: a.u };
    }
    case 'speed': { const v = fmtSpeed(p.gs, d); return { key: k, label: 'Ground speed', value: num(v.v), unit: v.u }; }
    case 'vspeed': {
      if (p.vs == null || p.onGround) return null;
      const v = fmtVs(p.vs, d);
      return { key: k, label: p.vs > 100 ? 'Climbing' : p.vs < -100 ? 'Descending' : 'Vertical speed', value: (v.v > 0 ? '+' : v.v < 0 ? '−' : '') + num(Math.abs(v.v)), unit: v.u };
    }
    case 'track': return { key: k, label: 'Track', value: `${String(Math.round(p.track) % 360).padStart(3, '0')}°`, unit: d.units.direction === 'cardinal' ? cardinal(p.track) : null };
    case 'distance': {
      const v = fmtDist(f.geom.distKm, d);
      return { key: k, label: f.geom.from === 'viewer' ? 'From you' : `From ${f.geom.fromLabel}`, value: num(v.v), unit: v.u };
    }
    case 'direction': {
      const b = f.geom.bearing;
      return { key: k, label: 'Direction', value: d.units.direction === 'degrees' ? `${Math.round(b)}°` : cardinal(b), unit: null };
    }
    case 'elevation': {
      if (p.onGround || f.geom.elevation < 1) return null;
      return { key: k, label: 'Look up', value: `${Math.round(f.geom.elevation)}°`, unit: null };
    }
    case 'eta': {
      const t = f.times;
      if (t?.touchdown) return { key: k, label: 'Landed', value: fmtTime(t.touchdown, d, zoneFor(d, f.destination)), unit: null };
      if (!t?.eta || p.onGround) return null;
      return { key: k, label: 'Estimated landing', value: fmtTime(t.eta, d, zoneFor(d, f.destination)), unit: null };
    }
    case 'remaining': {
      const t = f.times;
      if (!t?.eta || t.touchdown || p.onGround || t.eta - now < 30) return null; // nothing to count down
      return { key: k, label: 'To landing', value: fmtDuration(t.eta - now), unit: null };
    }
    case 'landed': {
      const t = f.times?.touchdown;
      return t ? { key: k, label: 'Landed', value: fmtTime(t, d, zoneFor(d, f.destination)), unit: null } : null;
    }
    case 'tookoff': {
      const t = f.times?.takeoff;
      return t ? { key: k, label: 'Took off', value: fmtTime(t, d, zoneFor(d, f.origin)), unit: null } : null;
    }
  }
}

/** Adaptive slots: altitude + climb after takeoff, landing time + ground speed after touchdown. */
export function metricSlots(f: Flight, s: Settings, now: number): MetricOut[] {
  const d = s.display;
  let keys: (MetricKey | 'landed' | 'tookoff')[] = d.metrics.slots;
  if (d.metrics.adaptive && f.phase) {
    const c = f.phase.code;
    if (c === 'just-landed' || c === 'taxi-in' || c === 'landing') keys = ['landed', 'speed', ...keys.filter(k => k !== 'altitude' && k !== 'vspeed' && k !== 'speed')];
    else if (c === 'taking-off' || c === 'climbing') keys = ['altitude', 'vspeed', ...keys.filter(k => k !== 'altitude' && k !== 'vspeed')];
    else if (c === 'final' || c === 'approach' || c === 'descending') keys = ['altitude', 'eta', ...keys.filter(k => k !== 'altitude' && k !== 'eta')];
  }
  const out: MetricOut[] = [];
  for (const k of keys) {
    if (out.length >= d.metrics.slots.length) break;
    const m = metric(k, f, s, now);
    if (m && !out.some(o => o.label === m.label)) out.push(m);
  }
  return out;
}

export function progress(f: Flight, now: number): number | null {
  const t = f.times;
  if (!t) return null;
  const start = t.takeoff, end = t.touchdown ?? t.eta;
  if (!start || !end || end <= start) return null;
  return Math.min(1, Math.max(0, (now - start) / (end - start)));
}
