// Live channel. In a browser: a WebSocket to the tracker (PC server or Cloudflare) with quiet automatic
// reconnect. In the Android app: the tracker runs inside the app (local/hub.ts), same messages, no network hop.
import { useStore } from './state';
import { isNative } from './platform';
import type { AirportRef, IdleInfo, Snapshot, TrackingSettings } from '../shared/types';

let ws: WebSocket | null = null;
let local: typeof import('./local/hub') | null = null;
let wantTracking: TrackingSettings | null = null;
let wantIdle: { type: 'idle'; code: string; lat?: number; lon?: number } | null = null;
let retry = 1000;

function receive(m: Snapshot | IdleInfo | { type: 'busy' }) {
  if (m.type === 'busy') useStore.getState().set({ busy: true });
  else if (m.type === 'snapshot') useStore.getState().set({ snapshot: m, receivedAt: performance.now(), busy: false });
  else if (m.type === 'idle') useStore.getState().set({ idle: m });
}

function send(m: unknown) {
  if (local) local.message(m);
  else if (ws?.readyState === 1) ws.send(JSON.stringify(m));
}

function connect() {
  const st = useStore.getState();
  st.set({ conn: 'connecting' });
  const proto = location.protocol === 'https:' ? 'wss' : 'ws';
  ws = new WebSocket(`${proto}://${location.host}/ws`);
  ws.onopen = () => {
    retry = 1000;
    useStore.getState().set({ conn: 'open' });
    if (wantTracking) send({ type: 'subscribe', tracking: wantTracking });
    if (wantIdle) send(wantIdle);
  };
  ws.onmessage = e => {
    let m: Snapshot | IdleInfo | { type: 'busy' };
    try { m = JSON.parse(e.data); } catch { return; }
    receive(m);
  };
  ws.onclose = () => {
    useStore.getState().set({ conn: 'closed' });
    setTimeout(connect, retry);
    retry = Math.min(15000, retry * 1.6);
  };
  ws.onerror = () => ws?.close();
}

let started = false;
export function startNet() {
  if (started) return;
  started = true;
  if (!isNative) { connect(); return; }
  void import('./local/hub').then(h => {
    local = h;
    h.connect(m => receive(m as Snapshot | IdleInfo | { type: 'busy' }));
    useStore.getState().set({ conn: 'open' });
    if (wantTracking) send({ type: 'subscribe', tracking: wantTracking });
    if (wantIdle) send(wantIdle);
  });
}

export function track(t: TrackingSettings) {
  const same = JSON.stringify(t) === JSON.stringify(wantTracking);
  wantTracking = t;
  if (!same) { useStore.getState().set({ snapshot: null }); send({ type: 'subscribe', tracking: t }); }
}

/** The airport whose schedule, weather and runway direction the quiet screen shows. */
export function watchIdle(a: AirportRef | null) {
  const code = a?.iata ?? a?.icao ?? null;
  if (code === (wantIdle?.code ?? null)) return;
  // lat/lon let the tracker load just the runway tile it needs.
  wantIdle = code ? { type: 'idle', code, lat: a?.lat ?? undefined, lon: a?.lon ?? undefined } : null;
  if (wantIdle) send(wantIdle);
}
