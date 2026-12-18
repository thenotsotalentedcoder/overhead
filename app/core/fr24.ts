// Flightradar24 public web endpoints (unofficial; private personal use only).
// Every parser is defensive: FR24 omits fields freely, and an absent field must stay null, never be guessed.

export const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36';
export const FR24_HEADERS = { 'User-Agent': UA, Referer: 'https://www.flightradar24.com/' };

export class HttpError extends Error {
  constructor(public status: number, url: string) { super(`HTTP ${status} for ${new URL(url).pathname}`); }
}

/**
 * How HTTP requests are made depends on where Overhead runs:
 *  - PC (Node): curl. FR24's bot protection rejects Node's own HTTP client but accepts curl (verified 2026-12-18).
 *  - Cloudflare Worker: fetch(). FR24 accepts Cloudflare's network (verified with a probe Worker, 2026-12-18).
 * The runtime installs its transport at startup with setTransport().
 */
export type Transport = (url: string, timeoutMs: number, binary: boolean) => Promise<{ status: number; body: Uint8Array }>;

let transport: Transport = async (url, timeoutMs, binary) => {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const r = await fetch(url, { headers: { ...FR24_HEADERS, Accept: binary ? 'image/*' : 'application/json' }, signal: ctrl.signal });
    return { status: r.status, body: new Uint8Array(await r.arrayBuffer()) };
  } finally { clearTimeout(t); }
};
export const setTransport = (t: Transport) => { transport = t; };

export const getRaw = (url: string, timeoutMs = 8000, binary = false) => transport(url, timeoutMs, binary);

/** How a screen should load a third-party image: through the server's /api/img proxy (PC, Cloudflare), or
 *  directly (the Android app fetches images itself). Installed by the runtime, like the transport. */
let imageUrl = (u: string) => `/api/img?u=${encodeURIComponent(u)}`;
export const setImageUrl = (f: (u: string) => string) => { imageUrl = f; };
export const proxiedImage = (u: string) => imageUrl(u);

export async function getJson<T = any>(url: string, timeoutMs = 8000): Promise<T> {
  const { status, body } = await getRaw(url, timeoutMs);
  if (status < 200 || status >= 300) throw new HttpError(status || 599, url);
  return JSON.parse(new TextDecoder().decode(body)) as T;
}

// ---------- Live feed ----------

export type FeedRow = {
  id: string;
  hex: string | null;
  lat: number; lon: number;
  track: number;
  alt: number; // ft
  gs: number; // kt
  squawk: string | null;
  radar: string | null;
  type: string | null;
  reg: string | null;
  ts: number;
  from: string | null; // IATA
  to: string | null;
  flight: string | null; // IATA flight number
  onGround: boolean;
  vs: number | null; // ft/min
  callsign: string | null;
  airlineIcao: string | null;
};

const s = (v: unknown) => (typeof v === 'string' && v.trim() ? v.trim() : null);

export function parseFeed(json: Record<string, unknown>): FeedRow[] {
  const rows: FeedRow[] = [];
  for (const [id, v] of Object.entries(json)) {
    if (!Array.isArray(v) || v.length < 17) continue;
    const lat = Number(v[1]), lon = Number(v[2]);
    if (!Number.isFinite(lat) || !Number.isFinite(lon)) continue;
    rows.push({
      id,
      hex: s(v[0]),
      lat, lon,
      track: Number(v[3]) || 0,
      alt: Number(v[4]) || 0,
      gs: Number(v[5]) || 0,
      squawk: s(v[6]),
      radar: s(v[7]),
      type: s(v[8]),
      reg: s(v[9]),
      ts: Number(v[10]) || 0,
      from: s(v[11]),
      to: s(v[12]),
      flight: s(v[13]),
      onGround: v[14] === 1,
      vs: Number.isFinite(Number(v[15])) ? Number(v[15]) : null,
      callsign: s(v[16]),
      airlineIcao: s(v[18]),
    });
  }
  return rows;
}

const FEED_FLAGS = 'faa=1&satellite=1&mlat=1&flarm=0&adsb=1&gnd=1&air=1&vehicles=0&estimated=0&maxage=900&gliders=0&stats=0';

/** bounds order is N,S,W,E as FR24 expects */
export async function fetchArea(n: number, sth: number, w: number, e: number): Promise<FeedRow[]> {
  const url = `https://data-cloud.flightradar24.com/zones/fcgi/feed.js?bounds=${n.toFixed(3)},${sth.toFixed(3)},${w.toFixed(3)},${e.toFixed(3)}&${FEED_FLAGS}`;
  return parseFeed(await getJson(url));
}

export async function fetchFollow(kind: 'flight' | 'callsign' | 'reg', q: string): Promise<FeedRow[]> {
  const url = `https://data-cloud.flightradar24.com/zones/fcgi/feed.js?${kind}=${encodeURIComponent(q)}&${FEED_FLAGS}`;
  return parseFeed(await getJson(url));
}

// ---------- Flight detail ----------

export type Detail = {
  id: string;
  flightNumber: string | null;
  callsign: string | null;
  model: string | null;
  typeCode: string | null;
  reg: string | null;
  hex: string | null;
  airline: { name: string | null; icao: string | null; iata: string | null } | null;
  owner: { name: string | null; icao: string | null } | null;
  origin: DetailAirport | null;
  destination: DetailAirport | null;
  times: {
    scheduledDeparture: number | null; scheduledArrival: number | null;
    takeoff: number | null; touchdown: number | null;
    estimatedDeparture: number | null; eta: number | null;
  };
  photo: { url: string; by: string | null; link: string | null } | null;
  trail: { ts: number; lat: number; lon: number; alt: number; gs: number; hd: number }[];
  fetchedAt: number;
};

export type DetailAirport = {
  iata: string | null; icao: string | null; name: string | null; city: string | null;
  country: string | null; cc: string | null; lat: number | null; lon: number | null; tz: string | null;
};

const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) && v > 0 ? v : null);

function airport(a: any): DetailAirport | null {
  if (!a || typeof a !== 'object') return null;
  const code = a.code ?? {};
  const pos = a.position ?? {};
  const r = {
    iata: s(code.iata), icao: s(code.icao), name: s(a.name),
    city: s(pos.region?.city),
    country: s(pos.country?.name),
    cc: s(pos.country?.code)?.toLowerCase() ?? null,
    lat: typeof pos.latitude === 'number' ? pos.latitude : null,
    lon: typeof pos.longitude === 'number' ? pos.longitude : null,
    tz: s(a.timezone?.name),
  };
  return r.iata || r.icao || r.name ? r : null;
}

export async function fetchDetail(id: string): Promise<Detail> {
  const d: any = await getJson(`https://data-live.flightradar24.com/clickhandler/?version=1.5&flight=${encodeURIComponent(id)}`);
  const ident = d.identification ?? {};
  const ac = d.aircraft ?? {};
  const t = d.time ?? {};
  const img = ac.images?.large?.[0] ?? ac.images?.medium?.[0] ?? null;
  return {
    id,
    flightNumber: s(ident.number?.default),
    callsign: s(ident.callsign),
    model: s(ac.model?.text),
    typeCode: s(ac.model?.code),
    reg: s(ac.registration),
    hex: s(ac.hex),
    airline: d.airline ? { name: s(d.airline.name), icao: s(d.airline.code?.icao), iata: s(d.airline.code?.iata) } : null,
    owner: d.owner ? { name: s(d.owner.name), icao: s(d.owner.code?.icao) } : null,
    origin: airport(d.airport?.origin),
    destination: airport(d.airport?.destination),
    times: {
      scheduledDeparture: num(t.scheduled?.departure),
      scheduledArrival: num(t.scheduled?.arrival),
      takeoff: num(t.real?.departure),
      touchdown: num(t.real?.arrival),
      estimatedDeparture: num(t.estimated?.departure),
      eta: num(t.other?.eta) ?? num(t.estimated?.arrival),
    },
    photo: img?.src ? { url: String(img.src), by: s(img.copyright), link: s(img.link) } : null,
    trail: Array.isArray(d.trail)
      ? d.trail.map((p: any) => ({ ts: p.ts, lat: p.lat, lng: p.lng, alt: p.alt, gs: p.spd, hd: p.hd }))
          .map((p: any) => ({ ts: p.ts, lat: p.lat, lon: p.lng, alt: p.alt, gs: p.gs, hd: p.hd }))
          .filter((p: any) => Number.isFinite(p.ts) && Number.isFinite(p.lat))
          .sort((a: any, b: any) => a.ts - b.ts)
      : [],
    fetchedAt: Date.now(),
  };
}

// ---------- Airport schedule & details ----------

export type RawScheduleItem = {
  flightNumber: string | null;
  airline: { name: string | null; icao: string | null; iata: string | null } | null;
  other: DetailAirport | null;
  scheduled: number | null; estimated: number | null; actual: number | null;
  status: string | null;
  live: boolean;
};

export async function fetchSchedule(code: string, limit = 25): Promise<{ arrivals: RawScheduleItem[]; departures: RawScheduleItem[]; airport: DetailAirport | null }> {
  const url = `https://api.flightradar24.com/common/v1/airport.json?code=${encodeURIComponent(code.toLowerCase())}&plugin[]=schedule&plugin[]=details&page=1&limit=${limit}`;
  const d: any = await getJson(url, 10000);
  const ap = d?.result?.response?.airport?.pluginData ?? {};
  const sched = ap.schedule ?? {};
  const map = (kind: 'arrivals' | 'departures') =>
    (sched[kind]?.data ?? []).map((row: any): RawScheduleItem => {
      const f = row.flight ?? {};
      const t = f.time ?? {};
      const other = kind === 'arrivals' ? f.airport?.origin : f.airport?.destination;
      const side = kind === 'arrivals' ? 'arrival' : 'departure';
      return {
        flightNumber: s(f.identification?.number?.default),
        airline: f.airline ? { name: s(f.airline.name), icao: s(f.airline.code?.icao), iata: s(f.airline.code?.iata) } : null,
        other: airport(other),
        scheduled: num(t.scheduled?.[side]),
        estimated: num(t.estimated?.[side]) ?? (side === 'arrival' ? num(t.other?.eta) : null),
        actual: num(t.real?.[side]),
        status: s(f.status?.text),
        live: !!f.status?.live,
      };
    });
  const det = ap.details;
  const airportRef: DetailAirport | null = det
    ? {
        iata: s(det.code?.iata), icao: s(det.code?.icao), name: s(det.name),
        city: s(det.position?.region?.city), country: s(det.position?.country?.name),
        cc: s(det.position?.country?.code)?.toLowerCase() ?? null,
        lat: det.position?.latitude ?? null, lon: det.position?.longitude ?? null, tz: s(det.timezone?.name),
      }
    : null;
  return { arrivals: map('arrivals'), departures: map('departures'), airport: airportRef };
}

// ---------- Search (follow mode) ----------

export type SearchHit = { kind: 'flight' | 'callsign' | 'reg'; query: string; label: string; live: boolean; detail: string | null };

export async function search(q: string): Promise<SearchHit[]> {
  const d: any = await getJson(`https://www.flightradar24.com/v1/search/web/find?query=${encodeURIComponent(q)}&limit=12`);
  const out: SearchHit[] = [];
  for (const r of d?.results ?? []) {
    const det = r.detail ?? {};
    if (r.type === 'live') {
      const flight = s(det.flight), cs = s(det.callsign), reg = s(det.reg);
      const query = flight ?? cs ?? reg;
      if (!query) continue;
      out.push({ kind: flight ? 'flight' : cs ? 'callsign' : 'reg', query, label: s(r.label) ?? query, live: true, detail: [s(det.route), s(det.ac_type)].filter(Boolean).join(' · ') || null });
    } else if (r.type === 'schedule') {
      const flight = s(det.flight);
      if (flight) out.push({ kind: 'flight', query: flight, label: s(r.label) ?? flight, live: false, detail: null });
    } else if (r.type === 'aircraft') {
      const reg = s(r.id);
      if (reg) out.push({ kind: 'reg', query: reg, label: s(r.label) ?? reg, live: false, detail: s(det.equip) });
    }
  }
  // de-duplicate by kind+query, live first
  const seen = new Set<string>();
  return out.sort((a, b) => Number(b.live) - Number(a.live)).filter(h => {
    const k = h.kind + h.query; if (seen.has(k)) return false; seen.add(k); return true;
  });
}

/** Map FR24 radar ids to a human source label. */
export function sourceLabel(radar: string | null): string | null {
  if (!radar) return null;
  if (radar.startsWith('MLAT')) return 'MLAT';
  if (radar.startsWith('T-')) return radar.includes('MLAT') ? 'MLAT' : 'ADS-B';
  if (radar.startsWith('F-')) return 'ADS-B';
  if (radar.startsWith('SAT')) return 'Satellite';
  return 'ADS-B';
}
