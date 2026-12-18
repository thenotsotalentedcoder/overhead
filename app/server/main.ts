// Overhead on a PC (Node). Same core as the Cloudflare Worker; here FR24 is reached through curl.
import Fastify from 'fastify';
import fastifyStatic from '@fastify/static';
import fastifyWs from '@fastify/websocket';
import type { WebSocket } from 'ws';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { setTransport, search, getRaw } from '../core/fr24';
import { loadAll } from '../core/geodata';
import { persistOperators } from '../core/logos';
import { Areas, configure, config, pumpDetails, evictCaches, type Area } from '../core/tracker';
import { getIdle } from '../core/idle';
import { updateDevice, readDevice, validDevice, validCode, IMG_HOSTS, imageType, type DeviceRecord } from '../core/devices';
import { withDefaults } from '../shared/defaults';
import { curlTransport } from './curl';
import { homePlace } from './config';
import type { TrackingSettings } from '../shared/types';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PORT = Number(process.env.PORT ?? 4180);
const HOST = process.env.HOST ?? '127.0.0.1';
const userDir = path.join(root, 'user-data');
const cacheDir = path.join(root, '.cache');
const imgDir = path.join(cacheDir, 'img');
fs.mkdirSync(userDir, { recursive: true });
fs.mkdirSync(imgDir, { recursive: true });

setTransport(curlTransport);
configure({ pollMs: Number(process.env.POLL_MS ?? 4000), maxAreas: Number(process.env.MAX_AREAS ?? 4) });
loadAll(JSON.parse(fs.readFileSync(path.join(root, 'data/airports.json'), 'utf8')), JSON.parse(fs.readFileSync(path.join(root, 'data/runways.json'), 'utf8')));
const opsFile = path.join(cacheDir, 'operators.json');
persistOperators(fs.existsSync(opsFile) ? JSON.parse(fs.readFileSync(opsFile, 'utf8')) : null, all => fs.writeFileSync(opsFile, JSON.stringify(all)));

// ---------- per-device settings (JSON file) ----------
const storeFile = path.join(userDir, 'devices.json');
const store: Record<string, DeviceRecord> = fs.existsSync(storeFile) ? JSON.parse(fs.readFileSync(storeFile, 'utf8')) : {};
let saveTimer: NodeJS.Timeout | null = null;
const persist = () => {
  if (saveTimer) clearTimeout(saveTimer);
  saveTimer = setTimeout(() => { fs.writeFileSync(storeFile + '.tmp', JSON.stringify(store, null, 1)); fs.renameSync(storeFile + '.tmp', storeFile); }, 300);
};

// ---------- live tracking driver ----------
type Client = { send: (m: unknown) => void; area: Area | null; idle: string | null };
const clients = new Set<Client>();
const areas = new Areas();
const running = new Set<string>();

async function runArea(a: Area) {
  if (running.has(a.key)) return;
  running.add(a.key);
  try {
    while (areas.map.get(a.key) === a) {
      await a.poll();
      const snap = a.snapshot();
      for (const c of clients) if (c.area === a) c.send(snap);
      await new Promise(r => setTimeout(r, Math.max(250, a.nextPollAt - Date.now())));
      areas.prune(new Set([...clients].map(c => c.area?.key).filter(Boolean) as string[]));
    }
  } finally { running.delete(a.key); }
}
setInterval(() => void pumpDetails(2), 400);
setInterval(evictCaches, 5 * 60e3);
setInterval(async () => {
  for (const code of new Set([...clients].map(c => c.idle).filter(Boolean) as string[])) {
    try { const info = await getIdle(code); for (const c of clients) if (c.idle === code) c.send(info); } catch { /* next round */ }
  }
}, 60e3);

// ---------- http ----------
const app = Fastify({ logger: { level: process.env.LOG ?? 'warn' } });
await app.register(fastifyWs);
const dist = path.join(root, 'dist');
await app.register(fastifyStatic, { root: dist, prefix: '/' }); // resolves files per request, so rebuilds need no restart

app.get('/api/config', async () => ({ home: homePlace() }));
app.get('/api/health', async () => ({ ok: true, areas: areas.map.size, pollMs: config.pollMs }));

app.get<{ Params: { id: string } }>('/api/device/:id', async (req, reply) => {
  if (!validDevice(req.params.id)) return reply.code(400).send({ error: 'bad device id' });
  return readDevice(store[req.params.id]);
});
app.put<{ Params: { id: string }; Body: { settings?: unknown; presets?: unknown } }>('/api/device/:id', async (req, reply) => {
  if (!validDevice(req.params.id)) return reply.code(400).send({ error: 'bad device id' });
  store[req.params.id] = updateDevice(store[req.params.id], req.body);
  persist();
  return { ok: true };
});

app.get<{ Querystring: { q?: string } }>('/api/search', async (req, reply) => {
  const q = (req.query.q ?? '').trim();
  if (q.length < 2) return [];
  try { return await search(q); } catch { return reply.code(502).send({ error: 'search unavailable' }); }
});

app.get<{ Querystring: { u?: string } }>('/api/img', async (req, reply) => {
  let url: URL;
  try { url = new URL(req.query.u ?? ''); } catch { return reply.code(400).send(); }
  if (url.protocol !== 'https:' || !IMG_HOSTS.has(url.hostname)) return reply.code(403).send();
  const file = path.join(imgDir, crypto.createHash('sha1').update(url.href).digest('hex'));
  if (!fs.existsSync(file)) {
    try {
      const r = await getRaw(url.href, 10000, true);
      if (r.status !== 200 || !r.body.length) return reply.code(502).send();
      fs.writeFileSync(file, r.body);
    } catch { return reply.code(502).send(); }
  }
  reply.header('Cache-Control', 'public, max-age=604800').type(imageType(url.pathname));
  return fs.createReadStream(file);
});

app.register(async f => {
  f.get('/ws', { websocket: true }, (socket: WebSocket) => {
    const c: Client = { send: m => { if (socket.readyState === 1) socket.send(JSON.stringify(m)); }, area: null, idle: null };
    clients.add(c);
    socket.on('message', async (raw: Buffer) => {
      let msg: any;
      try { msg = JSON.parse(String(raw)); } catch { return; }
      if (msg?.type === 'subscribe' && msg.tracking) {
        const a = areas.get(withDefaults({ tracking: msg.tracking }).tracking as TrackingSettings);
        c.area = a;
        if (!a) { c.send({ type: 'busy' }); return; }
        if (a.last) c.send(a.last);
        void runArea(a);
      } else if (msg?.type === 'idle' && validCode(msg.code)) {
        c.idle = msg.code;
        try { c.send(await getIdle(msg.code)); } catch { /* next round */ }
      }
    });
    socket.on('close', () => clients.delete(c));
  });
});

app.setNotFoundHandler((req, reply) => {
  if (req.raw.url?.startsWith('/api') || !fs.existsSync(path.join(dist, 'index.html'))) return reply.code(404).send({ error: 'not found' });
  return reply.type('text/html').send(fs.createReadStream(path.join(dist, 'index.html')));
});

await app.listen({ port: PORT, host: HOST });
console.log(`Overhead on http://${HOST === '0.0.0.0' ? 'localhost' : HOST}:${PORT}  (poll ${config.pollMs} ms)`);
