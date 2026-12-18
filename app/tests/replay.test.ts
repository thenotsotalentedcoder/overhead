// Replay bench: real FR24 tracks (several airports) fed through the real tracker, as the live feed would deliver
// them (a poll every 4 s, positions ~5 s old, FR24's "on ground" flag one sample late, no feed vertical rate).
// At every tick, what the screen would say is checked against what the aircraft actually did (the rest of its
// recorded track): phase, "overhead", "nearest in N min", altitudes, and that nothing contradicts anything else.
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { loadAll, airportByCode, runwaysNear } from '../core/geodata';
import { Area, resetTrackerCaches } from '../core/tracker';
import { resetPhaseStates } from '../core/phaseState';
import { qnhAltitude } from '../core/kinematics';
import { DEFAULT_SETTINGS } from '../shared/defaults';
import { statusInfo, metricSlots, altitudeText } from '../web/format';
import { distanceKm, destination, elevationDeg } from '../shared/geo';
import type { FeedRow } from '../core/fr24';
import type { Flight, Settings, TrackingSettings } from '../shared/types';

loadAll(JSON.parse(fs.readFileSync(path.resolve(__dirname, '../data/airports.json'), 'utf8')), JSON.parse(fs.readFileSync(path.resolve(__dirname, '../data/runways.json'), 'utf8')));

type Pt = [number, number, number, number, number, number]; // ts, lat, lon, alt, gs, track
type Track = { airport: string; qnh: number | null; id: string; flight: string | null; from: string | null; to: string | null; takeoff: number | null; touchdown: number | null; trail: Pt[] };

function loadTracks(): Track[] {
  const out: Track[] = [];
  const dir = path.resolve(__dirname, 'fixtures/tracks');
  for (const f of fs.existsSync(dir) ? fs.readdirSync(dir) : []) {
    const d = JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8'));
    for (const x of d.flights) out.push({ airport: d.airport, qnh: d.qnhHpa, id: x.id, flight: x.flight, from: x.from, to: x.to, takeoff: x.takeoff, touchdown: x.touchdown, trail: x.trail });
  }
  // the earlier Karachi recording (16-17 Dec 2026)
  const raw = fs.readFileSync(path.resolve(__dirname, 'fixtures/karachi-2026-12-16.js'), 'utf8');
  for (const x of JSON.parse(raw.slice(raw.indexOf('['), raw.lastIndexOf(']') + 1))) {
    out.push({ airport: 'OPKC', qnh: null, id: x.id, flight: x.no, from: x.from?.iata ?? null, to: x.to?.iata ?? null, takeoff: x.time?.real?.departure ?? null, touchdown: x.time?.real?.arrival ?? null, trail: x.trail });
  }
  return out.filter(t => t.trail.length >= 20);
}

const LATENCY = 5, POLL = 4;
const GROUND_WORDS = /Overhead|nearest in|Near you in|Passing now|look /;

/** True state at time t (linear between recorded points). */
function truth(tr: Track, t: number) {
  const p = tr.trail;
  if (t <= p[0][0]) return p[0];
  for (let i = 1; i < p.length; i++) if (p[i][0] >= t) {
    const a = p[i - 1], b = p[i], k = (t - a[0]) / Math.max(1, b[0] - a[0]);
    return [t, a[1] + (b[1] - a[1]) * k, a[2] + (b[2] - a[2]) * k, a[3] + (b[3] - a[3]) * k, a[4] + (b[4] - a[4]) * k, b[5]] as Pt;
  }
  return p[p.length - 1];
}
const onGroundAt = (tr: Track, t: number) => truth(tr, t)[3] <= 0;
/** The air/ground change that lasts (a single 0-ft glitch in a climb is not a landing). */
function lasting(tr: Track, toGround: boolean) {
  const p = tr.trail;
  for (let i = 1; i < p.length; i++) {
    if ((p[i - 1][3] <= 0) === toGround || (p[i][3] <= 0) !== toGround) continue;
    const until = p[i][0] + 60;
    if (p.filter(q => q[0] >= p[i][0] && q[0] <= until).every(q => (q[3] <= 0) === toGround)) return p[i][0];
  }
  return null;
}
const liftoff = (tr: Track) => lasting(tr, false);
const touchdown = (tr: Track) => lasting(tr, true);

/** Observer spots for a track: under its low path, beside the airport, and further out. */
function observers(tr: Track) {
  const ap = airportByCode(tr.airport)!;
  const low = tr.trail.find(p => p[3] > 1200 && p[3] < 3500 && distanceKm(ap.lat, ap.lon, p[1], p[2]) < 25);
  const list = [{ name: 'beside the airport', ...destination(ap.lat, ap.lon, 135, 4) }, { name: '15 km out', ...destination(ap.lat, ap.lon, 300, 15) }];
  if (low) list.push({ name: 'under the low path', lat: low[1], lon: low[2] });
  // en-route tracks: directly under the path, and 6 km to its side, where it passes mid-recording
  const mid = tr.trail.find(p => p[0] >= tr.trail[0][0] + (tr.trail.at(-1)![0] - tr.trail[0][0]) * 0.6 && p[3] > 15000);
  if (mid) {
    list.push({ name: 'under the en-route path', lat: mid[1], lon: mid[2] });
    list.push({ name: '6 km beside the en-route path', ...destination(mid[1], mid[2], (mid[5] + 90) % 360, 6) });
  }
  return { ap, list };
}

type Issue = string;
type Stats = { ticks: number; predictions: number; predictionsOk: number; overheads: number; overheadsOk: number };

function replay(tr: Track, obs: { name: string; lat: number; lon: number }, issues: Issue[], stats: Stats) {
  resetPhaseStates();
  resetTrackerCaches();
  const tracking: TrackingSettings = {
    ...DEFAULT_SETTINGS.tracking, mode: 'nearby', radiusKm: 30, earlyWarning: true, anchor: null,
    centre: { lat: obs.lat, lon: obs.lon, label: 'test', source: 'pin' }, viewer: { lat: obs.lat, lon: obs.lon, label: 'test', source: 'pin' },
  };
  const s: Settings = { ...structuredClone(DEFAULT_SETTINGS), tracking };
  const area = new Area('replay', tracking);
  area.status = { state: 'live', lastSuccess: Date.now(), lastAttempt: Date.now(), error: null, pollMs: POLL * 1000 };
  if (tr.qnh) area.qnh = { icao: tr.airport, hPa: tr.qnh, at: Date.now() };
  const apElev = airportByCode(tr.airport)?.elev ?? 0;
  // the physical events in the track (FR24's official times were seen up to ~35 s later than wheels-down)
  const lift = liftoff(tr) ?? tr.takeoff, down = touchdown(tr) ?? tr.touchdown;
  const tag = `${tr.flight ?? tr.id} @${tr.airport} (${obs.name})`;
  let lastPhase: string | null = null, changes = 0, firstTs = 0, lastTs = 0;
  let prevIdx = -1;
  const t0 = tr.trail[0][0] + LATENCY, t1 = tr.trail[tr.trail.length - 1][0] + LATENCY;
  for (let now = t0; now <= t1; now += POLL) {
    // the newest position the feed would have now
    let idx = -1;
    for (let i = 0; i < tr.trail.length && tr.trail[i][0] <= now - LATENCY; i++) idx = i;
    if (idx < 0 || idx === prevIdx) continue;
    const p = tr.trail[idx];
    // FR24's ground flag: set one sample after the altitude reaches the floor, cleared at once on lift-off
    const flag = p[3] <= 0 && idx > 0 && tr.trail[idx - 1][3] <= 0 && p[4] < 100;
    prevIdx = idx;
    const row: FeedRow = { id: tr.id, hex: null, lat: p[1], lon: p[2], track: p[5], alt: p[3], gs: p[4], squawk: null, radar: 'T-TEST', type: 'A320', reg: null, ts: p[0], from: tr.from, to: tr.to, flight: tr.flight, onGround: flag, vs: null, callsign: null, airlineIcao: null };
    vi.setSystemTime(now * 1000);
    area.rows = [row];
    area.status.lastSuccess = now * 1000;
    const f: Flight | undefined = area.build().flights.find(x => x.id === tr.id);
    if (!f) continue;
    stats.ticks++;
    const st = statusInfo(f, s)?.text ?? '';
    const metrics = metricSlots(f, { ...s, display: { ...s.display, metrics: { slots: ['altitude', 'speed', 'vspeed', 'distance', 'eta', 'remaining', 'elevation'], adaptive: false } } }, now);
    const all = JSON.stringify([st, metrics, altitudeText(f, s.display), f.phase]);
    const at = `${tag} t+${Math.round(p[0] - tr.trail[0][0])}s alt ${p[3]} gs ${p[4]}`;
    if (/NaN|undefined|Infinity/.test(all)) issues.push(`${at}: bad value ${all}`);
    if (/"-?0 ft"|"0","unit":"ft"|-\d+ ft|"About 0/.test(all)) issues.push(`${at}: zero/negative altitude ${all}`);

    const gGround = onGroundAt(tr, now - LATENCY);
    const code = f.phase?.code ?? null;
    // on the ground: nothing about the sky, no airborne phase
    if (gGround && p[4] < 60 && GROUND_WORDS.test(st)) issues.push(`${at}: on the ground but says "${st}"`);
    if (gGround && p[4] < 60 && code && ['climbing', 'cruising', 'descending', 'approach', 'final'].includes(code)) issues.push(`${at}: on the ground but phase ${code}`);
    // phases against what happened next
    const ahead = truth(tr, p[0] + 30)[3] - p[3];
    if (code === 'climbing' && f.phase!.label !== 'Going around' && ahead < -250) issues.push(`${at}: "climbing" but drops ${Math.round(-ahead)} ft in 30 s`);
    if ((code === 'descending' || code === 'approach' || code === 'final') && ahead > 300) issues.push(`${at}: "${code}" but climbs ${Math.round(ahead)} ft in 30 s`);
    if (code === 'landing' && down != null && (p[0] < down - 20 || p[0] > down + 150)) issues.push(`${at}: "landing" ${Math.round(p[0] - down)} s from touchdown`);
    if (code === 'final' && down != null && p[0] > down + 5) issues.push(`${at}: "final" ${Math.round(p[0] - down)} s after touchdown`);
    if (code === 'taking-off' && lift != null && (p[0] < lift - 90 || p[0] > lift + 150)) issues.push(`${at}: "taking-off" ${Math.round(p[0] - lift)} s from lift-off`);
    if (down != null && p[0] > down + 35 && p[0] < down + 150 && p[4] > 20 && code && !['landing', 'just-landed', 'taxi-in', 'on-ground'].includes(code)) issues.push(`${at}: ${Math.round(p[0] - down)} s after touchdown shows "${code}"`);
    // QNH correction: just before touchdown the corrected altitude is close to the field elevation
    if (tr.qnh && down != null && p[0] >= down - 12 && p[0] < down && p[3] > 0 && p[3] < 1200 && f.pos.altAmsl != null && Math.abs(f.pos.altAmsl - apElev) > 300) {
      issues.push(`${at}: corrected altitude ${f.pos.altAmsl} ft vs field ${apElev} ft just before touchdown`);
    }
    // "overhead": true elevation now
    if (/Overhead now/.test(st)) {
      stats.overheads++;
      const tp = truth(tr, now);
      const h = (tr.qnh ? qnhAltitude(tp[3], tr.qnh) : tp[3]) - (runwaysNear(obs.lat, obs.lon, 40)[0]?.ap.elev ?? 0);
      const e = elevationDeg(distanceKm(obs.lat, obs.lon, tp[1], tp[2]), h);
      if (e >= 20) stats.overheadsOk++; else issues.push(`${at}: "Overhead now" but ${e.toFixed(0)}° up`);
    }
    // "nearest in N min": when was it really nearest, and how near?
    if (f.geom.closestInSec != null && f.geom.closestKm != null && /nearest in|Near you in|Passing now/.test(st)) {
      stats.predictions++;
      let tMin = now, dMin = Infinity;
      for (let t = now; t <= now + f.geom.closestInSec + 240; t += 2) {
        const tp = truth(tr, t);
        if (t > tr.trail[tr.trail.length - 1][0]) break;
        const dd = distanceKm(obs.lat, obs.lon, tp[1], tp[2]);
        if (dd < dMin) { dMin = dd; tMin = t; }
      }
      // what the text claims: the time ("nearest in N min" / "in N min"), and for "near you" / "passing now"
      // that it really comes close (within 4 km); "in from the X" claims no distance.
      const dt = Math.abs((tMin - now) - f.geom.closestInSec);
      const near = /Near you|Passing now/.test(st);
      const ok = dt <= Math.max(35, 0.3 * f.geom.closestInSec) && (!near || dMin <= 4);
      if (ok) stats.predictionsOk++;
      else issues.push(`${at}: "${st}" predicted ${Math.round(f.geom.closestInSec)} s / ${f.geom.closestKm.toFixed(1)} km, really ${Math.round(tMin - now)} s / ${dMin.toFixed(1)} km`);
    }
    if (code !== lastPhase) { if (lastPhase !== null) changes++; lastPhase = code; }
    if (!firstTs) firstTs = now;
    lastTs = now;
  }
  const minutes = Math.max(1, (lastTs - firstTs) / 60);
  if (changes / minutes > 3) issues.push(`${tag}: phase changed ${changes} times in ${minutes.toFixed(1)} min`);
}

describe('replay of real tracks through the tracker', () => {
  beforeAll(() => { vi.useFakeTimers(); });
  afterAll(() => { vi.useRealTimers(); });
  const tracks = loadTracks();
  it(`has real tracks to replay (${tracks.length})`, () => { expect(tracks.length).toBeGreaterThan(8); });
  const issues: Issue[] = [];
  const stats: Stats = { ticks: 0, predictions: 0, predictionsOk: 0, overheads: 0, overheadsOk: 0 };
  it('says nothing that the aircraft did not actually do', () => {
    for (const tr of tracks) for (const o of observers(tr).list) replay(tr, o, issues, stats);
    console.log(`replay: ${tracks.length} tracks, ${stats.ticks} screen updates, ${stats.predictions} "nearest in" claims (${stats.predictionsOk} right), ${stats.overheads} "overhead" claims (${stats.overheadsOk} right)`);
    if (issues.length) console.log(issues.slice(0, 60).join('\n'));
    expect(issues).toEqual([]);
  }, 180_000);
});
