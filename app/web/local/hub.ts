// The tracker running inside the Android app: the same core as the PC server and the Cloudflare hub, with
// Android's native HTTP for FR24 / weather (no browser CORS limits) and the runway tiles bundled in the app.
// It talks to the display the way the WebSocket did, through the same messages. It stops polling while the
// screen is off or the app is in the background, and picks up straight away when it's back.
import { CapacitorHttp } from '@capacitor/core';
import { FR24_HEADERS, setImageUrl, setTransport, type Transport } from '../../core/fr24';
import { addTile, hasTile, tilesAround } from '../../core/geodata';
import { Areas, configure, evictCaches, normalizeTracking, pumpDetails, type Area } from '../../core/tracker';
import { getIdle } from '../../core/idle';
import { persistOperators, type Op } from '../../core/logos';
import { withDefaults } from '../../shared/defaults';
import type { TrackingSettings } from '../../shared/types';

const IDLE_EVERY_MS = 60e3;
const OPS_KEY = 'aft.operators';

const b64ToBytes = (b64: string) => { const bin = atob(b64); const out = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i); return out; };

const nativeTransport: Transport = async (url, timeoutMs, binary) => {
  const r = await CapacitorHttp.get({
    url,
    // The phone's own browser identity. Claiming to be desktop Chrome (as the PC tracker does) gets these
    // requests a Cloudflare bot check on FR24's detail/schedule/search endpoints; the honest one doesn't
    // (tested on a Galaxy A10, 2026-12-18).
    headers: { 'User-Agent': navigator.userAgent, Referer: FR24_HEADERS.Referer, Accept: binary ? 'image/*' : 'application/json' },
    connectTimeout: timeoutMs, readTimeout: timeoutMs,
    responseType: binary ? 'blob' : 'text',
  });
  const data = r.data;
  const body = binary ? (typeof data === 'string' ? b64ToBytes(data) : new Uint8Array())
    : new TextEncoder().encode(typeof data === 'string' ? data : JSON.stringify(data));
  return { status: r.status, body };
};

type Out = (m: unknown) => void;
let out: Out = () => {};
let started = false;
const areas = new Areas();
let area: Area | null = null;
let idleReq: { code: string; lat?: number; lon?: number } | null = null;
let lastIdle = 0, lastEvict = Date.now();
let timer: ReturnType<typeof setTimeout> | null = null;
let running = false;

function setup() {
  if (started) return;
  started = true;
  setTransport(nativeTransport);
  setImageUrl(u => u); // the display fetches images itself (platform.readableImage)
  configure({ pollMs: 4000, maxAreas: 2 });
  let saved: Record<string, Op> | null = null;
  try { saved = JSON.parse(localStorage.getItem(OPS_KEY) ?? 'null'); } catch { /* none yet */ }
  let t: ReturnType<typeof setTimeout> | null = null;
  persistOperators(saved, all => { if (t) clearTimeout(t); t = setTimeout(() => localStorage.setItem(OPS_KEY, JSON.stringify(all)), 2000); });
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') kick(0); else stop(); });
}

/** Ready for direct core calls (search) even before the display subscribes. */
export async function ready() { setup(); }

/** Runway/airport tiles ship with the app; load the ones around a point once. */
async function ensureTiles(lat: number, lon: number, marginKm: number) {
  for (const k of tilesAround(lat, lon, marginKm)) {
    if (hasTile(k)) continue;
    try {
      const r = await fetch(`/data/tiles/${k}.json`);
      const text = r.ok ? await r.text() : '';
      addTile(k, text.startsWith('{') ? JSON.parse(text) : { airports: [] });
    } catch { addTile(k, { airports: [] }); }
  }
}

function stop() { if (timer) clearTimeout(timer); timer = null; }
function kick(ms: number) { stop(); if (document.visibilityState !== 'hidden') timer = setTimeout(() => void tick(), ms); }

async function tick() {
  if (running) return;
  running = true;
  try {
    const now = Date.now();
    if (area && area.nextPollAt <= now + 150) {
      await ensureTiles(area.t.centre.lat, area.t.centre.lon, area.t.radiusKm + 40);
      await area.poll();
      out(area.snapshot());
    }
    if (idleReq && now - lastIdle >= IDLE_EVERY_MS) {
      const req = idleReq;
      if (req.lat != null && req.lon != null) await ensureTiles(req.lat, req.lon, 30);
      lastIdle = now;
      try { out(await getIdle(req.code)); } catch { lastIdle = 0; }
    }
    await pumpDetails(3);
    if (now - lastEvict > 5 * 60e3) { evictCaches(); lastEvict = now; }
  } finally {
    running = false;
    const next = Math.min(area ? area.nextPollAt : Infinity, idleReq ? lastIdle + IDLE_EVERY_MS : Infinity, Date.now() + 1500);
    kick(Math.max(300, next - Date.now()));
  }
}

/** Start the hub; `send` receives snapshot / idle / busy messages, exactly as from the WebSocket. */
export function connect(send: Out) {
  setup();
  out = send;
}

/** A message from the display: what to track, and which airport the quiet screen shows. */
export function message(msg: any) {
  setup();
  if (msg?.type === 'subscribe' && msg.tracking) {
    const t = normalizeTracking(withDefaults({ tracking: msg.tracking }).tracking as TrackingSettings);
    const a = areas.get(t);
    if (!a) { out({ type: 'busy' }); return; }
    area = a;
    areas.prune(new Set([a.key]));
    if (a.last) out(a.last); else a.nextPollAt = 0;
    kick(0);
  } else if (msg?.type === 'idle' && typeof msg.code === 'string') {
    idleReq = { code: msg.code, lat: Number.isFinite(msg.lat) ? msg.lat : undefined, lon: Number.isFinite(msg.lon) ? msg.lon : undefined };
    lastIdle = 0;
    kick(0);
  }
}
