// Shared live tracking: one poll per distinct watched area, fanned out to every screen watching it.
// No timers in here: the PC server drives it with setTimeout, the Cloudflare Durable Object with alarms.
import { fetchArea, fetchFollow, fetchDetail, sourceLabel, type Detail, type FeedRow, HttpError, proxiedImage } from './fr24';
import { inferPhase, type Sample, type PhaseContext } from './phase';
import { runwaysNear, airportByCode, toRef } from './geodata';
import { airlineForFlight, inferAirlineIcao } from './logos';
import { distanceKm, bearingDeg, elevationDeg, enu, closestApproach, destination } from '../shared/geo';
import type { Flight, FeedStatus, Snapshot, TrackingSettings, AirportRef } from '../shared/types';

export const config = { pollMs: 4000, maxAreas: 4 };
export const configure = (c: Partial<typeof config>) => Object.assign(config, c);
const MAX_BACKOFF_MS = 30000;
const HISTORY_SEC = 20 * 60;
const AIRBORNE_MAX_AGE = 90; // s — older airborne positions are not shown as live
const GROUND_MAX_AGE = 900;
const OVERHEAD_DEG = 30;
const APPROACH_KM = 3;
const LOOKAHEAD_S = 240;

// ---- shared caches (across areas) ----
const details = new Map<string, Detail>();
const detailQueue: string[] = [];
const detailInflight = new Set<string>();
const history = new Map<string, Sample[]>(); // by FR24 flight id

function pushHistory(id: string, s: Sample) {
  let h = history.get(id);
  if (!h) history.set(id, (h = []));
  if (h.length && h[h.length - 1].ts >= s.ts) return;
  h.push(s);
  const cut = s.ts - HISTORY_SEC;
  while (h.length && h[0].ts < cut) h.shift();
}

function mergeTrail(id: string, d: Detail) {
  const h = history.get(id) ?? [];
  const known = new Set(h.map(x => x.ts));
  const cut = Date.now() / 1000 - HISTORY_SEC;
  for (const p of d.trail) {
    if (p.ts < cut || known.has(p.ts)) continue;
    h.push({ ts: p.ts, lat: p.lat, lon: p.lon, alt: p.alt, gs: p.gs, track: p.hd, onGround: p.alt <= 0 && p.gs < 60 });
  }
  h.sort((a, b) => a.ts - b.ts);
  history.set(id, h);
}

function wantDetail(id: string, maxAgeMs: number) {
  const d = details.get(id);
  if (d && Date.now() - d.fetchedAt < maxAgeMs) return;
  if (detailInflight.has(id) || detailQueue.includes(id)) return;
  detailQueue.push(id);
}

/** Fetch up to `max` queued flight details, two at a time. Call regularly (every poll is fine). */
export async function pumpDetails(max = 4): Promise<void> {
  const batch = detailQueue.splice(0, max).filter(id => !detailInflight.has(id));
  for (let i = 0; i < batch.length; i += 2) {
    await Promise.all(batch.slice(i, i + 2).map(async id => {
      detailInflight.add(id);
      try { const d = await fetchDetail(id); details.set(id, d); mergeTrail(id, d); }
      catch { /* keep previous detail; queued again on a later poll */ }
      finally { detailInflight.delete(id); }
    }));
  }
}

/** Drop stale caches. Call every few minutes. */
export function evictCaches() {
  const now = Date.now();
  for (const [id, d] of details) if (now - d.fetchedAt > 60 * 60e3) details.delete(id);
  for (const [id, h] of history) if (!h.length || now / 1000 - h[h.length - 1].ts > HISTORY_SEC) history.delete(id);
}

// ---- area ----

export function areaKey(t: TrackingSettings): string {
  const r = (n: number) => n.toFixed(4);
  return JSON.stringify({
    c: [r(t.centre.lat), r(t.centre.lon)], rad: t.radiusKm, v: t.viewer ? [r(t.viewer.lat), r(t.viewer.lon)] : null,
    p: t.pins.map(p => `${p.kind}:${p.query}`), al: t.afterLanding, pref: t.preference, m: t.mode, ew: t.earlyWarning,
  });
}

const resolveCode = (iata: string | null, icao: string | null, fallback?: string | null) => icao ?? iata ?? fallback ?? null;

function airportFromDetail(a: Detail['origin'], code: string | null): AirportRef | null {
  if (a) return { iata: a.iata, icao: a.icao, name: a.name, city: a.city, country: a.country, cc: a.cc, lat: a.lat, lon: a.lon, tz: a.tz };
  const ap = airportByCode(code);
  return ap ? toRef(ap) : null;
}

export class Area {
  backoff = config.pollMs;
  nextPollAt = 0; // epoch ms
  lastUsed = Date.now();
  status: FeedStatus = { state: 'starting', lastSuccess: null, lastAttempt: null, error: null, pollMs: config.pollMs };
  rows: FeedRow[] = [];
  pinRows = new Map<string, FeedRow[]>();
  pinLanded = new Map<string, number>(); // pin key -> epoch s when landing was detected
  last: Snapshot | null = null;

  constructor(public key: string, public t: TrackingSettings) {}

  /** One poll of FR24 for this area. Sets `backoff` / `nextPollAt` for the caller's scheduler. */
  async poll(): Promise<void> {
    this.status.lastAttempt = Date.now();
    try {
      const { lat, lon } = this.t.centre;
      // With early warning on, also look beyond the circle for aircraft about to enter it.
      const rKm = this.t.earlyWarning ? this.t.radiusKm * 1.15 + 18 : this.t.radiusKm * 1.15 + 2;
      const n = destination(lat, lon, 0, rKm).lat, s = destination(lat, lon, 180, rKm).lat;
      const e = destination(lat, lon, 90, rKm).lon, w = destination(lat, lon, 270, rKm).lon;
      const [rows, ...pins] = await Promise.all([
        fetchArea(n, s, w, e),
        ...this.t.pins.slice(0, 5).map(p => fetchFollow(p.kind, p.query).catch(() => null)),
      ]);
      this.rows = rows;
      this.t.pins.slice(0, 5).forEach((p, i) => { if (pins[i]) this.pinRows.set(`${p.kind}:${p.query}`, pins[i]!); });
      this.status = { state: 'live', lastSuccess: Date.now(), lastAttempt: this.status.lastAttempt, error: null, pollMs: config.pollMs };
      this.backoff = config.pollMs;
    } catch (err) {
      const blocked = err instanceof HttpError && (err.status === 429 || err.status === 403);
      this.backoff = Math.min(MAX_BACKOFF_MS, blocked ? this.backoff * 2 : this.backoff * 1.5);
      const age = this.status.lastSuccess ? Date.now() - this.status.lastSuccess : Infinity;
      this.status = {
        ...this.status,
        state: age < 60e3 ? 'delayed' : 'outage',
        error: err instanceof Error ? err.message : String(err),
      };
    }
    this.nextPollAt = Date.now() + this.backoff;
  }

  snapshot(): Snapshot {
    this.last = this.build();
    return this.last;
  }

  build(): Snapshot {
    const now = Date.now() / 1000;
    const t = this.t;
    const obs = t.viewer ?? t.centre;
    const from: 'viewer' | 'centre' = t.viewer ? 'viewer' : 'centre';
    const fromLabel = t.viewer ? 'you' : t.mode === 'airport' && t.airport ? (t.airport.iata ?? t.airport.name ?? 'the airport') : 'the map pin';
    const obsElevFt = 50; // observer height above the reference (Karachi is near sea level; FR24 altitudes are barometric)

    if (this.status.state === 'outage') {
      return { type: 'snapshot', areaKey: this.key, serverTime: Date.now(), status: this.status, flights: [], totalInCircle: 0 };
    }

    // Candidate rows: circle + pins.
    const seen = new Map<string, { row: FeedRow; pinned: boolean }>();
    let inCircle = 0;
    const incoming = new Set<string>();
    for (const row of this.rows) {
      const age = now - row.ts;
      if (age > (row.onGround ? GROUND_MAX_AGE : AIRBORNE_MAX_AGE)) continue;
      const dc = distanceKm(t.centre.lat, t.centre.lon, row.lat, row.lon);
      if (dc > t.radiusKm) {
        // Early warning: airborne, heading in, and predicted to pass inside the circle within 2 minutes.
        if (!t.earlyWarning || row.onGround || row.gs < 60) continue;
        const cpa = closestApproach(enu(t.centre.lat, t.centre.lon, row.lat, row.lon), row.track, row.gs, 120);
        if (cpa.km > t.radiusKm || cpa.inSec <= 0) continue;
        incoming.add(row.id);
        seen.set(row.id, { row, pinned: false });
        continue;
      }
      inCircle++;
      seen.set(row.id, { row, pinned: false });
    }
    for (const p of t.pins) {
      const key = `${p.kind}:${p.query}`;
      for (const row of this.pinRows.get(key) ?? []) {
        if (now - row.ts > AIRBORNE_MAX_AGE * 2 && !row.onGround) continue;
        // After landing: return to local traffic after the delay, or keep pinned until removed.
        let pinned = true;
        const d = details.get(row.id);
        const landedAt = d?.times.touchdown ?? (row.onGround ? this.pinLanded.get(key) ?? (this.pinLanded.set(key, now), now) : null);
        if (landedAt && t.afterLanding.mode === 'return' && now - landedAt > t.afterLanding.delayMin * 60) pinned = false;
        if (pinned || seen.has(row.id)) seen.set(row.id, { row, pinned });
      }
    }

    const flights: Flight[] = [];
    for (const { row, pinned } of seen.values()) {
      pushHistory(row.id, { ts: row.ts, lat: row.lat, lon: row.lon, alt: row.alt, gs: row.gs, track: row.track, onGround: row.onGround, vs: row.vs });
      wantDetail(row.id, pinned ? 60e3 : 120e3);
      const d = details.get(row.id);

      const near = runwaysNear(row.lat, row.lon, 25).map(n => ({
        icao: n.icao, iata: n.ap.iata, city: n.ap.city, elev: n.ap.elev, lat: n.ap.lat, lon: n.ap.lon, runways: n.runways,
      }));
      const ctx: PhaseContext = {
        airports: near,
        originCode: resolveCode(d?.origin?.iata ?? null, d?.origin?.icao ?? null, row.from),
        destinationCode: resolveCode(d?.destination?.iata ?? null, d?.destination?.icao ?? null, row.to),
        takeoff: d?.times.takeoff ?? null,
        touchdown: d?.times.touchdown ?? null,
      };
      const hist = history.get(row.id) ?? [];
      const cur: Sample = { ts: row.ts, lat: row.lat, lon: row.lon, alt: row.alt, gs: row.gs, track: row.track, onGround: row.onGround, vs: row.vs };
      const phase = inferPhase(cur, hist.filter(h => h.ts < row.ts), ctx);

      // FR24 posts actual takeoff/landing times with a lag. When we watched the air/ground transition ourselves,
      // use it: that is the same ADS-B on-ground flag FR24 derives its times from (accurate to one poll).
      let times = d ? { ...d.times } : null;
      const all = [...hist.filter(h => h.ts < row.ts), cur];
      if (times && !times.touchdown && cur.onGround) {
        for (let i = all.length - 1; i > 0; i--) if (all[i].onGround && !all[i - 1].onGround) { times.touchdown = all[i].ts; break; }
      }
      if (times && !times.takeoff && !cur.onGround) {
        for (let i = 1; i < all.length; i++) if (!all[i].onGround && all[i - 1].onGround) { times.takeoff = all[i].ts; break; }
      }

      // Geometry from the observer.
      const dist = distanceKm(obs.lat, obs.lon, row.lat, row.lon);
      const brg = bearingDeg(obs.lat, obs.lon, row.lat, row.lon);
      const elev = row.onGround ? -90 : elevationDeg(dist, row.alt - obsElevFt);
      const rel = enu(obs.lat, obs.lon, row.lat, row.lon);
      const cpa = row.onGround || row.gs < 30 ? null : closestApproach(rel, row.track, row.gs, LOOKAHEAD_S);
      const approaching = !!cpa && cpa.inSec > 0 && cpa.km < dist - 0.2;

      // FR24's airline field is the operator; the flight number belongs to the marketing airline.
      // (FR24's "owner" can be a lessor, so it is never shown as the operator.)
      const opIcao = d?.airline?.icao || row.airlineIcao || inferAirlineIcao(d?.callsign ?? row.callsign ?? null, d?.flightNumber ?? row.flight ?? null);
      const { airline, operatedBy } = airlineForFlight(d?.flightNumber ?? row.flight, opIcao || d?.airline?.name ? { icao: opIcao, name: d?.airline?.name ?? null, iata: d?.airline?.iata ?? null } : null);

      // Priority bucket.
      let rank: number, rankReason: string;
      const ground = row.onGround;
      if (pinned) { rank = 0; rankReason = 'pinned'; }
      else if (incoming.has(row.id)) { rank = 1; rankReason = 'incoming'; }
      else if (!ground && elev >= OVERHEAD_DEG) { rank = 1; rankReason = 'overhead'; }
      else if (!ground && approaching && cpa!.km <= APPROACH_KM) { rank = 1; rankReason = 'approaching you'; }
      else if (phase && ['taking-off', 'landing', 'final', 'just-landed'].includes(phase.code)) { rank = 2; rankReason = 'takeoff or landing'; }
      else if (!ground) { rank = 3; rankReason = 'airborne'; }
      else if (row.gs >= 4) { rank = 4; rankReason = 'taxiing'; }
      else { rank = 5; rankReason = 'stationary'; }
      if (t.preference === 'airport-activity' && rank === 2) rank = 0.5;

      flights.push({
        id: row.id,
        hex: d?.hex ?? row.hex,
        reg: d?.reg ?? row.reg,
        typeCode: d?.typeCode ?? row.type,
        model: d?.model ?? null,
        callsign: d?.callsign ?? row.callsign,
        flightNumber: d?.flightNumber ?? row.flight,
        airline,
        operatedBy,
        origin: airportFromDetail(d?.origin ?? null, row.from),
        destination: airportFromDetail(d?.destination ?? null, row.to),
        pos: { lat: row.lat, lon: row.lon, alt: row.alt, gs: row.gs, track: row.track, vs: row.vs, onGround: row.onGround, ts: row.ts, source: sourceLabel(row.radar) },
        geom: {
          from, fromLabel, distKm: dist, bearing: brg, elevation: elev, approaching,
          closestKm: cpa ? cpa.km : null, closestInSec: cpa ? cpa.inSec : null,
        },
        phase,
        times,
        photo: d?.photo ? { url: proxiedImage(d.photo.url), by: d.photo.by, link: d.photo.link } : null,
        pinned,
        rank,
        rankReason,
      });
    }

    // Order: bucket, then soonest closest approach / nearest.
    const key = (f: Flight) => (f.geom.approaching && f.geom.closestInSec != null && f.rank === 1 ? f.geom.closestInSec / 60 : f.geom.distKm);
    if (t.preference === 'nearest') flights.sort((a, b) => (a.pinned === b.pinned ? a.geom.distKm - b.geom.distKm : a.pinned ? -1 : 1));
    else flights.sort((a, b) => a.rank - b.rank || key(a) - key(b));

    // Keep ground traffic from filling the first round while something is airborne: at most 2 of the first 5.
    const airborne = flights.some(f => !f.pos.onGround);
    if (airborne) {
      const first: Flight[] = [], rest: Flight[] = [];
      let groundCount = 0;
      for (const f of flights) {
        if (f.pos.onGround && !f.pinned && first.length < 5) {
          if (groundCount >= 2) { rest.push(f); continue; }
          groundCount++;
        }
        (first.length < 5 ? first : rest).push(f);
      }
      flights.splice(0, flights.length, ...first, ...rest);
    }

    return { type: 'snapshot', areaKey: this.key, serverTime: Date.now(), status: this.status, flights, totalInCircle: inCircle };
  }
}

/** Clamp what a client may ask for: the tracker is shared, so strangers can't make it poll more. */
export function normalizeTracking(t: TrackingSettings): TrackingSettings {
  return { ...t, radiusKm: Math.min(80, Math.max(1, Number(t.radiusKm) || 10)), pins: (t.pins ?? []).slice(0, 5) };
}

/** The set of areas being watched. At most config.maxAreas at once. */
export class Areas {
  map = new Map<string, Area>();
  /** Existing or new area for these settings; null when the cap is reached. */
  get(t: TrackingSettings): Area | null {
    t = normalizeTracking(t);
    const key = areaKey(t);
    let a = this.map.get(key);
    if (!a) {
      if (this.map.size >= config.maxAreas) return null;
      a = new Area(key, t);
      this.map.set(key, a);
    }
    a.lastUsed = Date.now();
    return a;
  }
  /** Forget areas nobody has watched for `graceMs` (a short grace keeps history across settings round-trips). */
  prune(active: Set<string>, graceMs = 30e3) {
    for (const [k, a] of this.map) {
      if (active.has(k)) a.lastUsed = Date.now();
      else if (Date.now() - a.lastUsed > graceMs) this.map.delete(k);
    }
  }
}
