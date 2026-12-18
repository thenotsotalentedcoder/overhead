// Records real FR24 tracks around airports for the replay tests (tests/replay.test.ts): flights that have just
// landed or just taken off, so each track holds the approach / touchdown / roll-out or the take-off / climb,
// plus FR24's own take-off and landing times as ground truth, and the airport's QNH at the time.
// Usage: npx tsx scripts/record-tracks.ts KHI ISB LHE DXB LHR DEN    (writes tests/fixtures/tracks/<code>.json)
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { setTransport, fetchArea, fetchDetail } from '../core/fr24';
import { loadAll, airportByCode } from '../core/geodata';
import { fetchWeather } from '../core/weather';
import { destination } from '../shared/geo';
import { curlTransport } from '../server/curl';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
setTransport(curlTransport);
loadAll(JSON.parse(fs.readFileSync(path.join(root, 'data/airports.json'), 'utf8')), JSON.parse(fs.readFileSync(path.join(root, 'data/runways.json'), 'utf8')));
const out = path.join(root, 'tests/fixtures/tracks');
fs.mkdirSync(out, { recursive: true });
const sleep = (ms: number) => new Promise(r => setTimeout(r, ms));

for (const arg of process.argv.slice(2)) {
  // "cruise:KHI" records en-route aircraft (above FL200) passing within ~150 km of the airport instead
  const cruise = arg.startsWith('cruise:');
  const code = cruise ? arg.slice(7) : arg;
  const ap = airportByCode(code);
  if (!ap) { console.log(code, 'unknown airport'); continue; }
  const r = cruise ? 150 : 35;
  const n = destination(ap.lat, ap.lon, 0, r).lat, s = destination(ap.lat, ap.lon, 180, r).lat;
  const e = destination(ap.lat, ap.lon, 90, r).lon, w = destination(ap.lat, ap.lon, 270, r).lon;
  const rows = await fetchArea(n, s, w, e);
  const here = (c: string | null) => !!c && (c === ap.iata || c === ap.icao);
  // just landed (on the ground, arrived here) and just departed (low, climbing, left from here)
  const landed = rows.filter(x => x.onGround && here(x.to) && x.gs >= 3).slice(0, 5);
  const departed = rows.filter(x => !x.onGround && here(x.from) && x.alt < 14000 && (x.vs ?? 0) > 0).slice(0, 4);
  const arriving = rows.filter(x => !x.onGround && here(x.to) && x.alt < 3000).slice(0, 3);
  const enroute = rows.filter(x => !x.onGround && x.alt > 20000 && !here(x.to) && !here(x.from) && x.gs > 300).slice(0, 6);
  const wx = await fetchWeather(ap.icao!).catch(() => null);
  const flights = [];
  for (const x of cruise ? enroute : [...landed, ...departed, ...arriving]) {
    try {
      const d = await fetchDetail(x.id);
      if (d.trail.length < 20) continue;
      flights.push({
        id: x.id, flight: x.flight, callsign: x.callsign, type: x.type, from: x.from, to: x.to,
        takeoff: d.times.takeoff, touchdown: d.times.touchdown, eta: d.times.eta,
        trail: d.trail.map(p => [p.ts, p.lat, p.lon, p.alt, p.gs, p.hd]).sort((a, b) => a[0] - b[0]),
      });
      await sleep(2500); // FR24 rate-limits detail requests
    } catch (err) { console.log(code, x.id, 'detail failed', (err as Error).message); }
  }
  const file = path.join(out, `${cruise ? 'cruise-' : ''}${code.toLowerCase()}.json`);
  fs.writeFileSync(file, JSON.stringify({ airport: ap.icao, recordedAt: Math.floor(Date.now() / 1000), qnhHpa: wx?.qnhHpa ?? null, metar: wx?.raw ?? null, flights }));
  console.log(code, `${flights.length} flights`, `qnh ${wx?.qnhHpa ?? '?'}`, `-> ${path.relative(root, file)}`);
  await sleep(1500);
}
