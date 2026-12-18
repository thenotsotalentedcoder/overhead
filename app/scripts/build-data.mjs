// Builds compact static datasets the server needs from public-domain / MIT sources:
//  - OurAirports airports.csv + runways.csv (public domain)  -> data/airports.json, data/runways.json
//  - soaring-symbols airlines.json (MIT)                      -> data/airlines.json
//  + static files the browser / Cloudflare Worker read: web/public/data (airport search, 1° runway tiles),
//    web/public/static (airline logos, flags)
// Run: npm run data   (downloads into .cache/ if missing; also runs on npm install)
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const cache = path.join(root, '.cache');
const out = path.join(root, 'data');
fs.mkdirSync(cache, { recursive: true });
fs.mkdirSync(out, { recursive: true });

async function ensure(file, url) {
  const p = path.join(cache, file);
  if (!fs.existsSync(p)) {
    const r = await fetch(url);
    if (!r.ok) throw new Error(`${url} -> ${r.status}`);
    fs.writeFileSync(p, Buffer.from(await r.arrayBuffer()));
  }
  return fs.readFileSync(p, 'utf8');
}

// RFC4180-ish CSV parser (quoted fields, embedded commas/quotes).
function parseCsv(text) {
  const rows = [];
  let row = [], field = '', q = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) {
      if (c === '"') { if (text[i + 1] === '"') { field += '"'; i++; } else q = false; }
      else field += c;
    } else if (c === '"') q = true;
    else if (c === ',') { row.push(field); field = ''; }
    else if (c === '\n') { row.push(field); rows.push(row); row = []; field = ''; }
    else if (c !== '\r') field += c;
  }
  if (field || row.length) { row.push(field); rows.push(row); }
  const [head, ...body] = rows;
  return body.filter(r => r.length === head.length).map(r => Object.fromEntries(head.map((h, i) => [h, r[i]])));
}

const BASE = 'https://davidmegginson.github.io/ourairports-data/';
const airports = parseCsv(await ensure('airports.csv', BASE + 'airports.csv'));
const runways = parseCsv(await ensure('runways.csv', BASE + 'runways.csv'));

const keepTypes = new Set(['large_airport', 'medium_airport', 'small_airport']);
const ap = [];
const byIdent = new Map();
for (const a of airports) {
  if (!keepTypes.has(a.type)) continue;
  const iata = a.iata_code?.trim() || null;
  const icao = (a.icao_code || a.gps_code || '').trim() || null;
  // Only airports someone could search for by code: IATA, or large/medium with an ICAO code.
  if (!iata && !(icao && a.type !== 'small_airport')) continue;
  const rec = {
    iata, icao,
    name: a.name,
    city: a.municipality || null,
    cc: a.iso_country,
    lat: +(+a.latitude_deg).toFixed(5),
    lon: +(+a.longitude_deg).toFixed(5),
    elev: a.elevation_ft ? +a.elevation_ft : null,
    size: a.type === 'large_airport' ? 3 : a.type === 'medium_airport' ? 2 : 1,
    sched: a.scheduled_service === 'yes',
  };
  ap.push(rec);
  byIdent.set(a.ident, rec);
}
fs.writeFileSync(path.join(out, 'airports.json'), JSON.stringify(ap));

// Runways: keyed by ICAO (or ident) of kept airports; only open, with both threshold coords.
const rw = {};
for (const r of runways) {
  const a = byIdent.get(r.airport_ident);
  if (!a || r.closed === '1') continue;
  const le = [+r.le_latitude_deg, +r.le_longitude_deg], he = [+r.he_latitude_deg, +r.he_longitude_deg];
  if (!le.every(Number.isFinite) || !he.every(Number.isFinite) || !r.le_latitude_deg || !r.he_latitude_deg) continue;
  const key = a.icao || r.airport_ident;
  (rw[key] ||= []).push({
    le: { id: r.le_ident, lat: le[0], lon: le[1], hdg: r.le_heading_degT ? +r.le_heading_degT : null, elev: r.le_elevation_ft ? +r.le_elevation_ft : null },
    he: { id: r.he_ident, lat: he[0], lon: he[1], hdg: r.he_heading_degT ? +r.he_heading_degT : null, elev: r.he_elevation_ft ? +r.he_elevation_ft : null },
    len: +r.length_ft || null,
  });
}
fs.writeFileSync(path.join(out, 'runways.json'), JSON.stringify(rw));

// Airlines with vector logos (soaring-symbols). Prefer the non-cargo slug when an ICAO repeats.
const ss = JSON.parse(fs.readFileSync(path.join(root, 'node_modules/soaring-symbols/dist/airlines.json'), 'utf8'));
const al = {};
for (const a of ss) {
  if (!a.icao) continue;
  const prev = al[a.icao];
  const isCargo = /cargo/i.test(a.slug) || a.business_model === 'cargo';
  if (prev && !prev._cargo) continue;
  const dir = path.join(root, 'node_modules/soaring-symbols/dist/airlines', a.slug);
  const has = f => fs.existsSync(path.join(dir, f));
  al[a.icao] = {
    slug: a.slug, name: a.name, iata: a.iata || null, cc: a.country || null,
    color: a.branding?.primary_color || null,
    icon: has('icon.svg'), logo: has('logo.svg'), logoDark: has('logo-dark.svg'), iconDark: has('icon-dark.svg'),
    _cargo: isCargo,
  };
}
for (const k in al) delete al[k]._cargo;
fs.writeFileSync(path.join(out, 'airlines.json'), JSON.stringify(al));

// Second logo source: Flyt Wingsuit (code MIT, data ODbL; ~3,000 airlines incl. small regional and cargo carriers).
// Only its index is kept here; the SVGs load from jsDelivr at the pinned version (they are ~200 MB in total).
// Logo files are the airlines' own trademarks, used for personal display only (same as soaring-symbols).
const WINGSUIT_VERSION = '1.3.0';
{
  const cacheFile = path.join(root, '.cache', `wingsuit-${WINGSUIT_VERSION}.json`);
  let ws = null;
  try { ws = JSON.parse(fs.readFileSync(cacheFile, 'utf8')); } catch { /* not cached yet */ }
  if (!ws) {
    try {
      const r = await fetch(`https://cdn.jsdelivr.net/npm/flyt-wingsuit@${WINGSUIT_VERSION}/data/airlines.json`);
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      ws = await r.json();
      fs.mkdirSync(path.dirname(cacheFile), { recursive: true });
      fs.writeFileSync(cacheFile, JSON.stringify(ws));
    } catch (e) {
      console.warn(`build-data: Flyt Wingsuit index unavailable (${e.message}); only the bundled logos will be used`);
    }
  }
  // When several entries share a code (Emirates and Emirates SkyCargo are both UAE), keep the best match:
  // active over defunct, passenger over cargo, an airline's main code over an alternate one.
  const idx = {}, score = {};
  for (const a of ws?.airlines ?? []) {
    if (!a.logo?.full?.svg && !a.logo?.symbol?.svg) continue;
    const entry = { s: a.slug, n: a.name, iata: a.iata || null, icon: a.logo?.symbol?.kind === 'icon' ? 1 : 0, full: a.logo?.full?.svg ? 1 : 0 };
    const base = (a.status === 'active' || !a.status ? 4 : 0) + (/cargo/i.test(`${a.slug} ${(a.kind ?? []).join(' ')}`) ? 0 : 2) + (a.category === 'airline' ? 1 : 0);
    for (const code of [a.icao, ...(a.icao_alt ?? [])]) {
      if (!code || !/^[A-Z]{3}$/.test(code)) continue;
      const sc = base * 2 + (code === a.icao ? 1 : 0);
      if (score[code] != null && score[code] >= sc) continue;
      idx[code] = entry; score[code] = sc;
    }
  }
  fs.writeFileSync(path.join(out, 'wingsuit.json'), JSON.stringify({ v: WINGSUIT_VERSION, airlines: idx }));
  console.log(`build-data: Flyt Wingsuit index ${Object.keys(idx).length} ICAO codes`);
}

// ---- static files for the browser and the Worker ----
const pub = path.join(root, 'web/public');
const pubData = path.join(pub, 'data');
fs.rmSync(path.join(pubData, 'tiles'), { recursive: true, force: true });
fs.mkdirSync(path.join(pubData, 'tiles'), { recursive: true });

// Airport search (client-side): [iata, icao, name, city, cc, lat, lon, size, sched]
fs.writeFileSync(path.join(pubData, 'airports-search.json'),
  JSON.stringify(ap.map(a => [a.iata, a.icao, a.name, a.city, a.cc, a.lat, a.lon, a.size, a.sched ? 1 : 0])));

// 1°×1° tiles: medium/large airports (or any with scheduled service) with their runways.
const tiles = {};
for (const a of ap) {
  if (!a.icao || (a.size < 2 && !a.sched)) continue;
  const k = `${Math.floor(a.lat)}_${Math.floor(a.lon)}`;
  (tiles[k] ||= { airports: [] }).airports.push({ ...a, runways: rw[a.icao] ?? [] });
}
for (const [k, t] of Object.entries(tiles)) fs.writeFileSync(path.join(pubData, 'tiles', `${k}.json`), JSON.stringify(t));

// Logos (soaring-symbols, MIT) and flags (flag-icons, MIT), served as static files.
const copyDir = (from, to) => { fs.rmSync(to, { recursive: true, force: true }); fs.cpSync(from, to, { recursive: true }); };
copyDir(path.join(root, 'node_modules/soaring-symbols/dist/airlines'), path.join(pub, 'static/airlines'));
copyDir(path.join(root, 'node_modules/flag-icons/flags/4x3'), path.join(pub, 'static/flags'));

console.log(`airports ${ap.length}, runway sets ${Object.keys(rw).length}, airline logos ${Object.keys(al).length}, tiles ${Object.keys(tiles).length}`);
