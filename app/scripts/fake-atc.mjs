// A stand-in for LiveATC's Icecast server, for testing the radio without touching LiveATC.
// Streams an MP3 at real-time pace (like Icecast), and can be told to fail in the ways a real feed does.
//
//   node scripts/fake-atc.mjs [port]            → http://127.0.0.1:8099/opkc
//   POST /_ctl?mode=up|down|drop|stall|challenge down = 503, drop = cut live connections, stall = stop sending bytes,
//                                                challenge = 403 HTML page (like LiveATC's bot check)
//   POST /_ctl?delivery=steady|jitter            jitter = audio arrives in uneven bursts 1–8 s apart (like the real feed)
//   POST /_ctl?slowstart=0|1                     1 = first audio only after 10 s
//   POST /_ctl?cors=1|0                          send Access-Control-Allow-Origin (lets the page draw a level meter)
//   GET  /_state                                 current mode and listener count
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const port = Number(process.argv[2] ?? 8099);
const mp3 = path.join(root, '.cache', 'fake-atc.mp3');

// ---- make a few minutes of ATC-like audio: voice-band bursts ("transmissions") separated by silence ----
function synthesize() {
  const rate = 22050, seconds = 180;
  const pcm = new Int16Array(rate * seconds);
  let t = 0, seed = 7;
  const rnd = () => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff);
  // simple band-limited noise: two cascaded one-pole filters over white noise, amplitude-modulated at syllable rate
  let lp1 = 0, lp2 = 0, hp = 0, prev = 0;
  while (t < pcm.length) {
    const gap = Math.floor(rate * (1 + rnd() * 6)); // 1–7 s of silence
    t += gap;
    const len = Math.floor(rate * (1.5 + rnd() * 4)); // 1.5–5.5 s transmission
    const f0 = 3 + rnd() * 3;
    for (let i = 0; i < len && t < pcm.length; i++, t++) {
      const w = rnd() * 2 - 1;
      lp1 += 0.35 * (w - lp1); lp2 += 0.35 * (lp1 - lp2);
      hp = 0.97 * (hp + lp2 - prev); prev = lp2;
      const syll = 0.55 + 0.45 * Math.sin((2 * Math.PI * f0 * i) / rate);
      const edge = Math.min(1, i / 400, (len - i) / 400);
      pcm[t] = Math.max(-32767, Math.min(32767, hp * syll * edge * 26000));
    }
    // squelch tail
    for (let i = 0; i < rate * 0.08 && t < pcm.length; i++, t++) pcm[t] = (rnd() * 2 - 1) * 2500;
  }
  const wav = path.join(root, '.cache', 'fake-atc.wav');
  const header = Buffer.alloc(44);
  header.write('RIFF', 0); header.writeUInt32LE(36 + pcm.length * 2, 4); header.write('WAVE', 8);
  header.write('fmt ', 12); header.writeUInt32LE(16, 16); header.writeUInt16LE(1, 20); header.writeUInt16LE(1, 22);
  header.writeUInt32LE(rate, 24); header.writeUInt32LE(rate * 2, 28); header.writeUInt16LE(2, 32); header.writeUInt16LE(16, 34);
  header.write('data', 36); header.writeUInt32LE(pcm.length * 2, 40);
  fs.mkdirSync(path.dirname(wav), { recursive: true });
  fs.writeFileSync(wav, Buffer.concat([header, Buffer.from(pcm.buffer)]));
  // LiveATC-like: mono MP3, 22.05 kHz, 32 kbps CBR
  execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-i', wav, '-ac', '1', '-ar', '22050', '-b:a', '32k', '-codec:a', 'libmp3lame', mp3]);
  fs.rmSync(wav);
}
if (!fs.existsSync(mp3)) synthesize();
const audio = fs.readFileSync(mp3);
const BYTES_PER_SEC = 32000 / 8;

let mode = 'up', cors = false, delivery = 'steady', slowstart = false, connections = 0;
const live = new Set();

http.createServer((req, res) => {
  const url = new URL(req.url, 'http://x');
  if (url.pathname === '/_ctl') {
    if (url.searchParams.has('mode')) mode = url.searchParams.get('mode');
    if (url.searchParams.has('cors')) cors = url.searchParams.get('cors') === '1';
    if (url.searchParams.has('delivery')) delivery = url.searchParams.get('delivery');
    if (url.searchParams.has('slowstart')) slowstart = url.searchParams.get('slowstart') === '1';
    if (url.searchParams.has('reset')) connections = 0;
    if (mode === 'drop') { for (const r of live) r.destroy(); mode = 'up'; }
    res.writeHead(200, { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*' });
    return res.end(JSON.stringify({ mode, cors, delivery, slowstart, connections, listeners: live.size }));
  }
  if (url.pathname === '/_state') {
    res.writeHead(200, { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*' });
    return res.end(JSON.stringify({ mode, cors, delivery, slowstart, connections, listeners: live.size }));
  }
  if (url.pathname !== '/opkc') { res.writeHead(404); return res.end(); }
  const allow = cors ? { 'Access-Control-Allow-Origin': '*' } : {};
  if (mode === 'down') { res.writeHead(503, { 'Content-Type': 'text/plain', ...allow }); return res.end('Feed down'); }
  // Like a Cloudflare bot check: an HTML page and no cross-origin permission.
  if (mode === 'challenge') { res.writeHead(403, { 'Content-Type': 'text/html' }); return res.end('<html>Just a moment...</html>'); }
  connections++;

  const headers = { 'Content-Type': 'audio/mpeg', 'Cache-Control': 'no-cache', 'icy-name': 'OPKC Gnd/Twr/Radar (fake)', 'icy-br': '32' };
  if (cors) headers['Access-Control-Allow-Origin'] = '*';
  res.writeHead(200, headers);
  live.add(res);
  // Icecast sends a few seconds of burst, then real-time pace.
  let pos = Math.floor(Math.random() * (audio.length - BYTES_PER_SEC * 10));
  const send = n => { const end = Math.min(audio.length, pos + n); res.write(audio.subarray(pos, end)); pos = end >= audio.length ? 0 : end; };
  let owed = 0, nextBurst = Date.now() + 1000;
  const startAt = Date.now() + (slowstart ? 10000 : 0);
  let started = false;
  const timer = setInterval(() => {
    if (Date.now() < startAt) return;
    if (!started) { started = true; send(BYTES_PER_SEC * 3); return; }
    if (mode === 'stall') return;
    if (delivery === 'jitter') {
      // Same average rate as real time, but delivered in uneven clumps.
      owed += BYTES_PER_SEC / 4;
      if (Date.now() >= nextBurst) { send(Math.floor(owed)); owed = 0; nextBurst = Date.now() + 1000 + Math.random() * 7000; }
    } else send(BYTES_PER_SEC / 4);
  }, 250);
  const done = () => { clearInterval(timer); live.delete(res); };
  req.on('close', done);
  res.on('error', done);
}).listen(port, '127.0.0.1', () => console.log(`fake ATC on http://127.0.0.1:${port}/opkc`));
