// Phase inference checked against real FR24 trails recorded over Karachi (16–17 Dec 2026).
import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { inferPhase, type Sample, type PhaseContext } from '../core/phase';
import { runwaysNear, loadAll } from '../core/geodata';

loadAll(JSON.parse(fs.readFileSync(path.resolve(__dirname, '../data/airports.json'), 'utf8')), JSON.parse(fs.readFileSync(path.resolve(__dirname, '../data/runways.json'), 'utf8')));

const raw = fs.readFileSync(path.resolve(__dirname, 'fixtures/karachi-2026-12-16.js'), 'utf8');
const flights: any[] = JSON.parse(raw.slice(raw.indexOf('['), raw.lastIndexOf(']') + 1));
const byNo = (no: string) => flights.find(f => f.no === no)!;

const samples = (f: any): Sample[] =>
  f.trail.map(([ts, lat, lon, alt, gs, hd]: number[]) => ({ ts, lat, lon, alt, gs, track: hd, onGround: alt <= 0 }));

function ctx(s: Sample, f: any): PhaseContext {
  return {
    airports: runwaysNear(s.lat, s.lon, 25).map(n => ({ icao: n.icao, iata: n.ap.iata, city: n.ap.city, elev: n.ap.elev, lat: n.ap.lat, lon: n.ap.lon, runways: n.runways })),
    originCode: f.from?.icao ?? null,
    destinationCode: f.to?.icao ?? null,
    takeoff: null,
    touchdown: null,
  };
}

/** Phase at every trail point, using only the history before it (as live). */
function walk(f: any) {
  const s = samples(f);
  return s.map((cur, i) => ({ cur, phase: inferPhase(cur, s.slice(0, i), ctx(cur, f)) }));
}

describe('arrivals', () => {
  it('QR604 is on final for runway 07 before touchdown, then landing, then just landed', () => {
    const w = walk(byNo('QR604'));
    const final = w.filter(x => x.phase?.code === 'final');
    expect(final.length).toBeGreaterThan(2);
    expect(final.every(x => x.phase!.runway?.startsWith('07'))).toBe(true);
    expect(final.every(x => x.cur.alt < 4600)).toBe(true);
    const groundCodes = new Set(w.filter(x => x.cur.onGround).map(x => x.phase?.code));
    expect(groundCodes.has('landing') || groundCodes.has('just-landed')).toBe(true);
    // never claims a takeoff while arriving
    expect(w.some(x => x.phase?.code === 'taking-off' || x.phase?.code === 'taxi-out')).toBe(false);
  });

  it('XY805 descends toward Karachi and is never called climbing', () => {
    const w = walk(byNo('XY805'));
    expect(w.some(x => x.phase && ['descending', 'approach', 'final'].includes(x.phase.code))).toBe(true);
    expect(w.some(x => x.phase?.code === 'climbing')).toBe(false);
  });
});

describe('departures', () => {
  for (const no of ['PK731', 'FZ330', '9P692']) {
    it(`${no} takes off from the runway matching its heading, then climbs`, () => {
      const w = walk(byNo(no));
      const to = w.filter(x => x.phase?.code === 'taking-off');
      expect(to.length).toBeGreaterThan(0);
      const withRw = to.filter(x => x.phase!.runway);
      expect(withRw.length).toBeGreaterThan(0);
      // Runway number is the magnetic heading / 10: track ~75° -> 07, ~255° -> 25.
      for (const x of withRw) expect(x.phase!.runway!.slice(0, 2)).toBe(x.cur.track < 180 ? '07' : '25');
      expect(w.some(x => x.phase?.code === 'climbing')).toBe(true);
      expect(w.some(x => x.phase && ['landing', 'just-landed', 'final', 'taxi-in'].includes(x.phase.code))).toBe(false);
    });
  }

  it('taxiing before departure reads "Taxiing out", stationary reads "On ground"', () => {
    const w = walk(byNo('9P600'));
    const ground = w.filter(x => x.cur.onGround && x.cur.gs < 40);
    expect(ground.some(x => x.phase?.code === 'taxi-out')).toBe(true);
    for (const g of ground) if (g.cur.gs < 4) expect(g.phase?.label).toBe('On ground');
  });
});

describe('caution', () => {
  it('returns null for level flight below cruise with no other evidence', () => {
    const s: Sample = { ts: 1000, lat: 26.5, lon: 64.0, alt: 12000, gs: 300, track: 90, onGround: false, vs: 0 };
    expect(inferPhase(s, [], { airports: [], originCode: null, destinationCode: null, takeoff: null, touchdown: null })).toBeNull();
  });
});

describe('cloudflare tiles', () => {
  it('the Karachi tile carries Jinnah International with both runways, for the Worker', () => {
    const tile = JSON.parse(fs.readFileSync(path.resolve(__dirname, '../web/public/data/tiles/24_67.json'), 'utf8'));
    const khi = tile.airports.find((a: any) => a.icao === 'OPKC');
    expect(khi?.iata).toBe('KHI');
    expect(khi.runways.map((r: any) => r.le.id).sort()).toEqual(['07L', '07R']);
  });
});
