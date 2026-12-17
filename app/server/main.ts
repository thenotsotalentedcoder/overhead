import Fastify from 'fastify';
import fastifyStatic from '@fastify/static';
import fastifyWs from '@fastify/websocket';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { subscribe, areaCount, POLL_MS } from './tracker';
import { getIdle } from './idle';
import { search, getRaw } from './fr24';
import { searchAirports, nearestScheduledAirport, toRef } from './geodata';
import { withDefaults } from '../shared/defaults';
import { homePlace } from './config';
import type { Settings, TrackingSettings, Preset } from '../shared/types';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PORT = Number(process.env.PORT ?? 4180);
const HOST = process.env.HOST ?? '127.0.0.1';
const userDir = path.join(root, 'user-data');
const imgDir = path.join(root, '.cache', 'img');
fs.mkdirSync(userDir, { recursive: true });
fs.mkdirSync(imgDir, { recursive: true });

// ---------- per-device settings & presets (JSON file store) ----------
const storeFile = path.join(userDir, 'devices.json');
type Store = Record<string, { settings: Settings; presets: Preset[]; seen: number }>;
const store: Store = fs.existsSync(storeFile) ? JSON.parse(fs.readFileSync(storeFile, 'utf8')) : {};
let saveTimer: NodeJS.Timeout | null = null;
const persist = () => {
  if (saveTimer) clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    fs.writeFileSync(storeFile + '.tmp', JSON.stringify(store, null, 1));
    fs.renameSync(storeFile + '.tmp', storeFile);
  }, 300);
};
const validDevice = (id: string) => /^[a-zA-Z0-9-]{6,64}$/.test(id);

const app = Fastify({ logger: { level: process.env.LOG ?? 'warn' } });
await app.register(fastifyWs);

// Static: logos (soaring-symbols, MIT) and flags (flag-icons, MIT) served locally for offline use.
await app.register(fastifyStatic, { root: path.join(root, 'node_modules/soaring-symbols/dist/airlines'), prefix: '/static/airlines/', decorateReply: false, maxAge: '7d' });
await app.register(fastifyStatic, { root: path.join(root, 'node_modules/flag-icons/flags/4x3'), prefix: '/static/flags/', decorateReply: false, maxAge: '7d' });
const dist = path.join(root, 'dist');
await app.register(fastifyStatic, { root: dist, prefix: '/' }); // resolves files per request, so rebuilds need no restart

app.get('/api/config', async () => ({ home: homePlace() }));

app.get('/api/health', async () => ({ ok: true, areas: areaCount(), pollMs: POLL_MS }));

app.get<{ Params: { id: string } }>('/api/device/:id', async (req, reply) => {
  const { id } = req.params;
  if (!validDevice(id)) return reply.code(400).send({ error: 'bad device id' });
  const d = store[id];
  return { settings: d ? withDefaults(d.settings) : null, presets: d?.presets ?? [] };
});

app.put<{ Params: { id: string }; Body: { settings?: unknown; presets?: unknown } }>('/api/device/:id', async (req, reply) => {
  const { id } = req.params;
  if (!validDevice(id)) return reply.code(400).send({ error: 'bad device id' });
  const cur = store[id] ?? { settings: withDefaults({}), presets: [], seen: 0 };
  if (req.body?.settings) cur.settings = withDefaults(req.body.settings);
  if (Array.isArray(req.body?.presets)) cur.presets = (req.body.presets as Preset[]).slice(0, 20).map(p => ({ name: String(p.name).slice(0, 40), settings: withDefaults(p.settings), savedAt: Number(p.savedAt) || Date.now() }));
  cur.seen = Date.now();
  store[id] = cur;
  persist();
  return { ok: true };
});

app.get<{ Querystring: { q?: string } }>('/api/airports', async req => searchAirports(req.query.q ?? ''));
app.get<{ Querystring: { lat: string; lon: string } }>('/api/airports/nearest', async req => {
  const a = nearestScheduledAirport(+req.query.lat, +req.query.lon);
  return a ? toRef(a) : null;
});

app.get<{ Querystring: { q?: string } }>('/api/search', async (req, reply) => {
  const q = (req.query.q ?? '').trim();
  if (q.length < 2) return [];
  try { return await search(q); } catch { return reply.code(502).send({ error: 'search unavailable' }); }
});

app.get<{ Querystring: { code?: string } }>('/api/idle', async (req, reply) => {
  const code = (req.query.code ?? '').trim();
  if (!/^[A-Za-z0-9]{3,4}$/.test(code)) return reply.code(400).send({ error: 'bad code' });
  return getIdle(code);
});

// Image proxy + disk cache for logos/photos (only known hosts).
const IMG_HOSTS = new Set(['cdn.jetphotos.com', 'cdn.flightradar24.com', 'www.flightradar24.com', 'images.flightradar24.com']);
app.get<{ Querystring: { u?: string } }>('/api/img', async (req, reply) => {
  let url: URL;
  try { url = new URL(req.query.u ?? ''); } catch { return reply.code(400).send(); }
  if (url.protocol !== 'https:' || !IMG_HOSTS.has(url.hostname)) return reply.code(403).send();
  const hash = crypto.createHash('sha1').update(url.href).digest('hex');
  const file = path.join(imgDir, hash);
  const ctype = /\.png($|\?)/i.test(url.pathname) ? 'image/png' : /\.svg($|\?)/i.test(url.pathname) ? 'image/svg+xml' : 'image/jpeg';
  if (!fs.existsSync(file)) {
    try {
      const r = await getRaw(url.href, 10000, true);
      if (r.status !== 200 || !r.body.length) return reply.code(502).send();
      fs.writeFileSync(file, r.body);
    } catch { return reply.code(502).send(); }
  }
  reply.header('Cache-Control', 'public, max-age=604800').type(ctype);
  return fs.createReadStream(file);
});

// ---------- live channel ----------
app.register(async f => {
  f.get('/ws', { websocket: true }, socket => {
    let unsub: (() => void) | null = null;
    let idleTimer: NodeJS.Timeout | null = null;
    const send = (m: unknown) => { if (socket.readyState === 1) socket.send(JSON.stringify(m)); };
    socket.on('message', async (raw: Buffer) => {
      let msg: any;
      try { msg = JSON.parse(String(raw)); } catch { return; }
      if (msg?.type === 'subscribe' && msg.tracking) {
        unsub?.();
        const t = withDefaults({ tracking: msg.tracking }).tracking as TrackingSettings;
        unsub = subscribe(t, snap => send(snap));
        if (!unsub) send({ type: 'busy', message: 'The tracker is watching its maximum number of areas' });
      } else if (msg?.type === 'idle' && typeof msg.code === 'string' && /^[A-Za-z0-9]{3,4}$/.test(msg.code)) {
        if (idleTimer) clearInterval(idleTimer);
        const push = async () => { try { send(await getIdle(msg.code)); } catch { /* next round */ } };
        void push();
        idleTimer = setInterval(push, 60e3);
      }
    });
    socket.on('close', () => { unsub?.(); if (idleTimer) clearInterval(idleTimer); });
  });
});

// SPA fallback
app.setNotFoundHandler((req, reply) => {
  if (req.raw.url?.startsWith('/api') || !fs.existsSync(path.join(dist, 'index.html'))) return reply.code(404).send({ error: 'not found' });
  return reply.type('text/html').send(fs.createReadStream(path.join(dist, 'index.html')));
});

await app.listen({ port: PORT, host: HOST });
console.log(`Overhead on http://${HOST === '0.0.0.0' ? 'localhost' : HOST}:${PORT}  (poll ${POLL_MS} ms)`);
