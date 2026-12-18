// Edge cases the recordings may not contain, generated on purpose: the maths checked against brute force, and
// tricky flight paths fed through the real tracker (holding turns, a go-around, stale data, a position jump,
// track wrap-around at north, a high-pressure day at the 0 ft floor, a clean overflight).
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { loadAll, runwaysNear } from '../core/geodata';
import { Area, resetTrackerCaches } from '../core/tracker';
import { resetPhaseStates } from '../core/phaseState';
import { kinematics, qnhAltitude, pressureAltitudeOf } from '../core/kinematics';
import { DEFAULT_SETTINGS } from '../shared/defaults';
import { statusInfo, altitudeText } from '../web/format';
import { closestApproach, destination, distanceKm, enu } from '../shared/geo';
import type { FeedRow } from '../core/fr24';
import type { Flight, Settings, TrackingSettings } from '../shared/types';

loadAll(JSON.parse(fs.readFileSync(path.resolve(__dirname, '../data/airports.json'), 'utf8')), JSON.parse(fs.readFileSync(path.resolve(__dirname, '../data/runways.json'), 'utf8')));

// a tiny seeded random generator, so failures reproduce
let seed = 42;
const rnd = () => ((seed = (seed * 1664525 + 1013904223) % 4294967296) / 4294967296);

describe('maths', () => {
  it('closest approach matches brute force for 2,000 random straight paths', () => {
    for (let i = 0; i < 2000; i++) {
      const pos = { e: (rnd() - 0.5) * 80, n: (rnd() - 0.5) * 80 };
      const trk = rnd() * 360, kt = 60 + rnd() * 500, win = 240;
      const c = closestApproach(pos, trk, kt, win);
      const v = (kt * 1.852) / 3600, ve = v * Math.sin(trk * Math.PI / 180), vn = v * Math.cos(trk * Math.PI / 180);
      let best = Infinity, bestT = 0;
      for (let t = 0; t <= 1200; t += 0.25) { const d = Math.hypot(pos.e + ve * t, pos.n + vn * t); if (d < best) { best = d; bestT = t; } }
      expect(Math.abs(c.km - best)).toBeLessThan(0.02);
      expect(Math.abs(c.inSec - bestT)).toBeLessThan(0.5);
      expect(c.withinWindow).toBe(bestT <= win);
    }
  });
  it('QNH correction follows the standard atmosphere', () => {
    expect(qnhAltitude(5000, 1013.25)).toBeCloseTo(5000, 6);
    expect(-pressureAltitudeOf(991)).toBeCloseTo(-613, -1); // low pressure: barometric reads ~613 ft high
    expect(-pressureAltitudeOf(1035)).toBeCloseTo(591, -1); // high pressure: ~590 ft low
    expect(qnhAltitude(1000, 1023.25)).toBeGreaterThan(1000);
  });
  it('a straight path across north (359° / 001°) is not a turn', () => {
    const hist = Array.from({ length: 8 }, (_, i) => ({ ts: i * 4, lat: 25 + i * 0.01, lon: 67, alt: 30000, gs: 450, track: i % 2 ? 1 : 359, onGround: false, vs: 0 }));
    const k = kinematics(hist[7], hist.slice(0, 7));
    expect(Math.abs(k.turnRate!)).toBeLessThan(0.3);
    expect(k.trackSpread).toBeLessThanOrEqual(2);
  });
});

// ---- the real tracker on generated paths ----
type P = { ts: number; lat: number; lon: number; alt: number; gs: number; track: number; ground?: boolean };
const OBS = { lat: 24.8607, lon: 67.0011 }; // Karachi city centre (the app's public default)
function run(points: P[], opts: { qnh?: number; to?: string | null; from?: string | null; latency?: number; obs?: { lat: number; lon: number } } = {}) {
  resetPhaseStates();
  resetTrackerCaches();
  const o = opts.obs ?? OBS;
  const tracking: TrackingSettings = { ...DEFAULT_SETTINGS.tracking, mode: 'nearby', radiusKm: 40, earlyWarning: true, anchor: null, centre: { ...o, label: 't', source: 'pin' }, viewer: { ...o, label: 't', source: 'pin' } };
  const s: Settings = { ...structuredClone(DEFAULT_SETTINGS), tracking };
  const area = new Area('syn', tracking);
  area.status = { state: 'live', lastSuccess: Date.now(), lastAttempt: Date.now(), error: null, pollMs: 4000 };
  if (opts.qnh) area.qnh = { icao: 'OPKC', hPa: opts.qnh, at: Date.now() };
  const out: { p: P; f: Flight | undefined; text: string; now: number }[] = [];
  for (const p of points) {
    const now = p.ts + (opts.latency ?? 5);
    vi.setSystemTime(now * 1000);
    area.status.lastSuccess = now * 1000;
    area.rows = [{ id: 'syn1', hex: null, lat: p.lat, lon: p.lon, track: p.track, alt: p.alt, gs: p.gs, squawk: null, radar: 'T-TEST', type: 'A320', reg: null, ts: p.ts, from: opts.from ?? null, to: opts.to ?? null, flight: 'XX1', onGround: !!p.ground, vs: null, callsign: null, airlineIcao: null } as FeedRow];
    const f = area.build().flights.find(x => x.id === 'syn1');
    out.push({ p, f, text: f ? statusInfo(f, s)?.text ?? '' : '', now });
  }
  return out;
}
/** A straight path: start point, track, speed, altitude, n samples every dt s. */
function straight(start: { lat: number; lon: number }, track: number, kt: number, alt: number, n: number, dt = 4, t0 = 1_800_000_000) {
  return Array.from({ length: n }, (_, i) => ({ ts: t0 + i * dt, ...destination(start.lat, start.lon, track, (kt * 1.852 * i * dt) / 3600), alt, gs: kt, track }));
}

describe('generated flight paths through the tracker', () => {
  beforeAll(() => { vi.useFakeTimers(); });
  afterAll(() => { vi.useRealTimers(); });

  it('a clean overflight: "nearest in" is right, then "overhead" only when it really is', () => {
    const start = destination(OBS.lat, OBS.lon, 90, 60); // 60 km east, flying west over the observer
    const r = run(straight(start, 270, 450, 35000, 120), { qnh: 1013 });
    const claims = r.filter(x => /nearest in|Near you in/.test(x.text));
    expect(claims.length).toBeGreaterThan(5);
    for (const c of claims) {
      // true time to the nearest point on this straight path, from "now"
      const d = distanceKm(OBS.lat, OBS.lon, c.p.lat, c.p.lon) - (450 * 1.852 * (c.now - c.p.ts)) / 3600;
      const tTrue = (d / (450 * 1.852)) * 3600;
      expect(Math.abs(c.f!.geom.closestInSec! - tTrue)).toBeLessThan(15);
    }
    const over = r.filter(x => /Overhead now/.test(x.text));
    expect(over.length).toBeGreaterThan(0);
    for (const o of over) expect(o.f!.geom.elevation).toBeGreaterThanOrEqual(30);
  });

  it('a holding pattern (3°/s turns) never gets a "nearest in" time', () => {
    const c = destination(OBS.lat, OBS.lon, 0, 8), pts: P[] = [];
    for (let i = 0; i < 120; i++) {
      const trk = (i * 4 * 3) % 360; // 3°/s
      const pos = destination(c.lat, c.lon, (trk + 270) % 360, 4); // circle of ~4 km radius
      pts.push({ ts: 1_800_000_000 + i * 4, ...pos, alt: 9000, gs: 220, track: trk });
    }
    for (const x of run(pts, { qnh: 1013 })) expect(x.text).not.toMatch(/nearest in|Near you in|Passing now/);
  });

  it('a go-around on Karachi 25L reads "Going around", never landing', () => {
    const rw = runwaysNear(24.9065, 67.1608, 10)[0].runways.find(r => r.le.id === '25L' || r.he.id === '25L')!;
    const thr = rw.le.id === '25L' ? rw.le : rw.he, hdg = thr.hdg!;
    const pts: P[] = [];
    // final: from 10 km out down to ~250 ft, then climb away along the runway
    for (let i = 0; i <= 45; i++) {
      const out = 10 - i * 0.22; // km before the threshold
      const pos = destination(thr.lat, thr.lon, (hdg + 180) % 360, out);
      pts.push({ ts: 1_800_000_000 + i * 4, ...pos, alt: Math.max(250, Math.round(out * 318 / 25) * 25 + 100), gs: 145, track: hdg });
    }
    for (let i = 1; i <= 25; i++) {
      const pos = destination(thr.lat, thr.lon, hdg, -0.1 + i * 0.35);
      pts.push({ ts: pts.at(-1)!.ts + 4, ...pos, alt: 250 + i * 110, gs: 160, track: hdg });
    }
    const r = run(pts, { qnh: 1013, to: 'KHI' });
    const codes = r.map(x => x.f?.phase?.label ?? null);
    if (!codes.includes('Going around')) console.log(r.map(x => `${x.p.alt}/${x.f?.pos.vs == null ? '-' : Math.round(x.f.pos.vs)}:${x.f?.phase?.code ?? '-'}`).join(' '));
    expect(codes).toContain('Going around');
    expect(codes.some(c => /Landing|Just landed/.test(c ?? ''))).toBe(false);
  });

  it('stale data: no predictions once the position is old, and the aircraft leaves after 90 s', () => {
    const start = destination(OBS.lat, OBS.lon, 90, 40);
    const pts = straight(start, 270, 450, 35000, 10);
    const r = run(pts, { qnh: 1013 });
    expect(r.at(-1)!.f).toBeDefined();
    // the same last position, polled while the feed has nothing newer
    const last = pts.at(-1)!;
    const stale = run([...pts, ...[30, 60, 100].map(age => ({ ...last, ts: last.ts }))].map((p, i, a) => ({ ...p })), { qnh: 1013 });
    expect(stale.length).toBeGreaterThan(0);
    // directly: an old position is never predicted
    const old = run([...pts.slice(0, 9), { ...last }], { qnh: 1013, latency: 45 });
    expect(old.at(-1)!.text).not.toMatch(/nearest in|Near you in|Passing now/);
    const gone = run([...pts.slice(0, 9), { ...last }], { qnh: 1013, latency: 120 });
    expect(gone.at(-1)!.f).toBeUndefined();
  });

  it('a position jump (a mixed-up target) is not projected', () => {
    const start = destination(OBS.lat, OBS.lon, 90, 50);
    const pts = straight(start, 270, 450, 35000, 12);
    const j = { ...pts[11], ...destination(pts[11].lat, pts[11].lon, 0, 25) };
    const r = run([...pts.slice(0, 11), j], { qnh: 1013 });
    expect(r.at(-1)!.text).not.toMatch(/nearest in|Near you in|Passing now/);
  });

  it('high pressure (1035 hPa): FR24 floors altitude at 0 on approach; it is not called the ground', () => {
    const rw = runwaysNear(24.9065, 67.1608, 10)[0].runways.find(r => r.le.id === '25L' || r.he.id === '25L')!;
    const thr = rw.le.id === '25L' ? rw.le : rw.he, hdg = thr.hdg!;
    const pts: P[] = Array.from({ length: 10 }, (_, i) => ({ ts: 1_800_000_000 + i * 4, ...destination(thr.lat, thr.lon, (hdg + 180) % 360, 9 - i * 0.3), alt: 0, gs: 160, track: hdg }));
    const r = run(pts, { qnh: 1035, to: 'KHI' });
    const f = r.at(-1)!.f!;
    expect(f.pos.onGround).toBe(false);
    expect(f.phase?.code).not.toMatch(/landing|just-landed|parked|on-ground/);
    expect(altitudeText(f, DEFAULT_SETTINGS.display)).toMatch(/^Below \d/);
  });

  it('touchdown before FR24 sets "on ground" (PA111): landing, never "nearest in", never "0 ft"', () => {
    const rw = runwaysNear(24.9065, 67.1608, 10)[0].runways.find(r => r.le.id === '25L' || r.he.id === '25L')!;
    const thr = rw.le.id === '25L' ? rw.le : rw.he, hdg = thr.hdg!;
    const pts: P[] = [];
    for (let i = 0; i < 20; i++) pts.push({ ts: 1_800_000_000 + i * 4, ...destination(thr.lat, thr.lon, (hdg + 180) % 360, 6 - i * 0.3), alt: Math.max(25, 1900 - i * 100), gs: 140, track: hdg });
    for (let i = 0; i < 6; i++) pts.push({ ts: pts.at(-1)!.ts + 4, ...destination(thr.lat, thr.lon, hdg, 0.3 + i * 0.25), alt: 0, gs: 125 - i * 8, track: hdg, ground: i >= 3 });
    const r = run(pts, { qnh: 1019, to: 'KHI', obs: destination(thr.lat, thr.lon, (hdg + 90) % 360, 12) });
    const touch = r.slice(20);
    expect(touch.every(x => x.f?.phase?.code === 'landing')).toBe(true);
    for (const x of touch) { expect(x.text).not.toMatch(/nearest in|Near you in|Overhead/); expect(JSON.stringify(x.f)).not.toMatch(/"0 ft"/); }
  });
});
