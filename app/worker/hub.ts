// The live tracker on Cloudflare: one Durable Object holds every screen's WebSocket and polls FR24 with alarms.
// It polls only while at least one screen is connected; with nobody watching it schedules nothing and sleeps.
import { DurableObject } from 'cloudflare:workers';
import { addTile, hasTile, tilesAround } from '../core/geodata';
import { Areas, configure, pumpDetails, evictCaches, normalizeTracking } from '../core/tracker';
import { getIdle } from '../core/idle';
import { persistOperators, type Op } from '../core/logos';
import { updateDevice, readDevice, validDevice, validCode, type DeviceRecord } from '../core/devices';
import { withDefaults } from '../shared/defaults';
import type { TrackingSettings } from '../shared/types';
import type { Env } from './env';

type Attachment = { tracking?: TrackingSettings; idle?: { code: string; lat?: number; lon?: number } };
const IDLE_EVERY_MS = 60e3;

export class Hub extends DurableObject<Env> {
  areas = new Areas();
  lastIdle = new Map<string, number>();
  lastEvict = Date.now();

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    configure({ pollMs: Number(env.POLL_MS ?? 4000), maxAreas: Number(env.MAX_AREAS ?? 4) });
    ctx.blockConcurrencyWhile(async () => {
      const ops = await ctx.storage.get<Record<string, Op>>('operators');
      let t: ReturnType<typeof setTimeout> | null = null;
      persistOperators(ops ?? null, all => {
        if (t) clearTimeout(t);
        t = setTimeout(() => void ctx.storage.put('operators', all), 2000);
      });
    });
  }

  // ---------- requests forwarded by the Worker ----------
  async fetch(req: Request): Promise<Response> {
    const url = new URL(req.url);
    if (url.pathname === '/ws') {
      if (req.headers.get('Upgrade') !== 'websocket') return new Response('Expected a WebSocket', { status: 426 });
      const pair = new WebSocketPair();
      const [client, server] = Object.values(pair);
      this.ctx.acceptWebSocket(server);
      return new Response(null, { status: 101, webSocket: client });
    }
    const m = url.pathname.match(/^\/api\/device\/([^/]+)$/);
    if (m) {
      const id = m[1];
      if (!validDevice(id)) return Response.json({ error: 'bad device id' }, { status: 400 });
      const key = `device:${id}`;
      if (req.method === 'PUT') {
        const body = await req.json().catch(() => null) as { settings?: unknown; presets?: unknown } | null;
        await this.ctx.storage.put(key, updateDevice(await this.ctx.storage.get<DeviceRecord>(key), body));
        return Response.json({ ok: true });
      }
      return Response.json(readDevice(await this.ctx.storage.get<DeviceRecord>(key)));
    }
    return new Response('Not found', { status: 404 });
  }

  // ---------- live channel ----------
  async webSocketMessage(ws: WebSocket, raw: string | ArrayBuffer) {
    let msg: any;
    try { msg = JSON.parse(typeof raw === 'string' ? raw : new TextDecoder().decode(raw)); } catch { return; }
    const att: Attachment = (ws.deserializeAttachment() as Attachment | null) ?? {};
    if (msg?.type === 'subscribe' && msg.tracking) {
      const t = normalizeTracking(withDefaults({ tracking: msg.tracking }).tracking as TrackingSettings);
      const a = this.areas.get(t);
      if (!a) { ws.send(JSON.stringify({ type: 'busy' })); return; }
      att.tracking = t;
      ws.serializeAttachment(att);
      if (a.last) ws.send(JSON.stringify(a.last));
      else a.nextPollAt = 0; // poll straight away
    } else if (msg?.type === 'idle' && validCode(msg.code)) {
      att.idle = { code: msg.code, lat: Number.isFinite(msg.lat) ? msg.lat : undefined, lon: Number.isFinite(msg.lon) ? msg.lon : undefined };
      ws.serializeAttachment(att);
      if (att.idle.lat != null && att.idle.lon != null) await this.ensureTiles(att.idle.lat, att.idle.lon, 30);
      this.lastIdle.set(msg.code, Date.now()); // claim this round before awaiting, so the alarm doesn't send it twice
      try { ws.send(JSON.stringify(await getIdle(msg.code))); } catch { this.lastIdle.delete(msg.code); }
    }
    await this.wake();
  }

  async webSocketClose(ws: WebSocket, code: number) { try { ws.close(code, 'bye'); } catch { /* already closed */ } }
  async webSocketError() { /* the alarm notices the socket is gone */ }

  private async wake() {
    if ((await this.ctx.storage.getAlarm()) == null) await this.ctx.storage.setAlarm(Date.now() + 100);
  }

  /** Runway/airport tiles are static files; load the ones around a point once. */
  private async ensureTiles(lat: number, lon: number, marginKm: number) {
    for (const k of tilesAround(lat, lon, marginKm)) {
      if (hasTile(k)) continue;
      try {
        const r = await this.env.ASSETS.fetch(new Request(`https://assets.local/data/tiles/${k}.json`));
        const text = r.ok ? await r.text() : '';
        addTile(k, text.startsWith('{') ? JSON.parse(text) : { airports: [] }); // SPA fallback returns HTML: no airports there
      } catch { addTile(k, { airports: [] }); }
    }
  }

  // ---------- the poll loop ----------
  async alarm() {
    const sockets = this.ctx.getWebSockets();
    if (!sockets.length) { this.areas.map.clear(); return; } // nobody watching: no further alarms, the object sleeps

    const watchers = new Map<string, WebSocket[]>();
    const idle = new Map<string, { lat?: number; lon?: number; sockets: WebSocket[] }>();
    for (const ws of sockets) {
      const att = ws.deserializeAttachment() as Attachment | null;
      if (att?.tracking) {
        const a = this.areas.get(att.tracking); // re-creates areas after the object was evicted
        if (a) watchers.set(a.key, [...(watchers.get(a.key) ?? []), ws]);
      }
      if (att?.idle) {
        const e = idle.get(att.idle.code) ?? { lat: att.idle.lat, lon: att.idle.lon, sockets: [] };
        e.sockets.push(ws);
        idle.set(att.idle.code, e);
      }
    }
    this.areas.prune(new Set(watchers.keys()));

    const now = Date.now();
    for (const [key, list] of watchers) {
      const a = this.areas.map.get(key);
      if (!a || a.nextPollAt > now + 150) continue;
      await this.ensureTiles(a.t.centre.lat, a.t.centre.lon, a.t.radiusKm + 40);
      await a.poll();
      const snap = JSON.stringify(a.snapshot());
      for (const ws of list) { try { ws.send(snap); } catch { /* closed */ } }
    }
    for (const [code, e] of idle) {
      if (now - (this.lastIdle.get(code) ?? 0) < IDLE_EVERY_MS) continue;
      if (e.lat != null && e.lon != null) await this.ensureTiles(e.lat, e.lon, 30);
      this.lastIdle.set(code, now);
      try {
        const info = JSON.stringify(await getIdle(code));
        for (const ws of e.sockets) { try { ws.send(info); } catch { /* closed */ } }
      } catch { /* next round */ }
    }
    await pumpDetails(4);
    if (now - this.lastEvict > 5 * 60e3) { evictCaches(); this.lastEvict = now; }

    const polls = [...this.areas.map.values()].map(a => a.nextPollAt);
    const next = Math.min(now + IDLE_EVERY_MS, ...polls);
    await this.ctx.storage.setAlarm(Math.max(next, Date.now() + 500));
  }
}
