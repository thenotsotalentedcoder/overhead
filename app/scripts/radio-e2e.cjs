// Headless end-to-end test of the Karachi ATC radio against scripts/fake-atc.mjs (never touches LiveATC).
// Needs: the app on :4180 (npm run serve), the fake station (node scripts/fake-atc.mjs), and Playwright
// (set PLAYWRIGHT_PATH to an existing install, e.g. the one bundled with @playwright/mcp). Run: node scripts/radio-e2e.cjs
const { chromium } = require(process.env.PLAYWRIGHT_PATH || 'playwright');
const path = require('path');
const APP = 'http://127.0.0.1:4180/?atc=' + encodeURIComponent('http://127.0.0.1:8099/opkc');
const FAKE = 'http://127.0.0.1:8099';
const ctl = q => fetch(`${FAKE}/_ctl?${q}`, { method: 'POST' }).then(r => r.json());
const sleep = ms => new Promise(r => setTimeout(r, ms));
const results = [];
const check = (name, ok, detail = '') => { results.push({ name, ok }); console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? '  · ' + detail : ''}`); };

const settings = (audio, extra = {}) => JSON.stringify({
  tracking: { radiusKm: extra.radiusKm ?? 60 },
  display: { layout: extra.layout ?? 'retro', screen: { nightDim: { on: false } }, audio: { on: true, volume: 0.5, keepOnIdle: true, sleepMin: 0, indicator: true, nightQuieter: false, ...audio } },
});

async function open(browser, s) {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  await ctx.addInitScript(st => {
    if (!sessionStorage.getItem('init')) {
      localStorage.clear();
      localStorage.setItem('aft.settings', st); localStorage.setItem('aft.device', 'radiotest01');
      sessionStorage.setItem('init', '1');
    }
  }, s);
  const p = await ctx.newPage();
  p.on('pageerror', e => console.log('  pageerror:', e.message));
  await p.goto(APP);
  return p;
}
const view = p => p.evaluate(() => window.__radio?.getView());
const label = p => p.locator('.radio-mark').innerText().catch(() => '');
const saved = p => p.evaluate(() => JSON.parse(localStorage.getItem('aft.settings')).display.audio);
async function waitFor(p, pred, ms) {
  const t0 = Date.now();
  while (Date.now() - t0 < ms) { const v = await view(p); if (v && pred(v)) return { v, after: Date.now() - t0 }; await sleep(250); }
  return { v: await view(p), after: null };
}
const isLive = v => v.state === 'live' || v.state === 'buffering';

(async () => {
  await ctl('mode=up&cors=0&delivery=steady&slowstart=0&reset=1');

  // 1. Autoplay blocked until a tap.
  let b = await chromium.launch({ channel: 'chrome', headless: true });
  let p = await open(b, settings({}));
  let r = await waitFor(p, v => v.state === 'needs-tap' || isLive(v), 10000);
  check('no tap yet → "needs-tap"', r.v?.state === 'needs-tap', r.v?.state);
  check('screen says "Tap to resume Karachi ATC"', /tap to resume karachi atc/i.test(await label(p)));
  await p.mouse.click(640, 400);
  r = await waitFor(p, isLive, 10000);
  check('a tap starts the radio', !!r.after, `after ${r.after} ms`);
  await b.close();

  b = await chromium.launch({ channel: 'chrome', headless: true, args: ['--autoplay-policy=no-user-gesture-required'] });

  // 2. Stream without cross-origin permission: plays, and shows no waveform (nothing fake).
  p = await open(b, settings({}));
  r = await waitFor(p, isLive, 15000);
  check('plays a stream that refuses cross-origin reads', !!r.after, `after ${r.after} ms`);
  check('…with no waveform and no fake meter', r.v?.meter === false && (await p.locator('.rm-wave').count()) === 0);
  await p.context().close();

  // 3. With permission: real waveform that draws transmissions.
  await ctl('cors=1&reset=1');
  p = await open(b, settings({}));
  r = await waitFor(p, v => isLive(v) && v.meter, 15000);
  check('waveform available when the stream allows it', !!r.after);
  let inked = 0, tx = new Set();
  for (let i = 0; i < 40; i++) {
    const v = await view(p); tx.add(v.transmitting);
    const px = await p.evaluate(() => { const c = document.querySelector('.rm-wave'); if (!c) return -1; const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data; let n = 0; for (let i = 3; i < d.length; i += 4) if (d[i] > 0) n++; return n; });
    if (px > 0) inked++;
    await sleep(250);
  }
  check('waveform draws real audio', inked > 10, `inked frames ${inked}/40`);
  check('…and tells talking from silence', tx.has(true) && tx.has(false));
  await p.screenshot({ path: path.join(__dirname, '..', 'screens', 'radio-wave.png') });
  await p.context().close();

  // 4. Bursty delivery like the real Karachi feed: must keep playing with ZERO reconnects.
  await ctl('delivery=jitter&reset=1');
  p = await open(b, settings({}));
  r = await waitFor(p, isLive, 15000);
  const t0 = await p.evaluate(() => window.__radio.audio?.currentTime ?? 0);
  const states = new Set();
  for (let i = 0; i < 60; i++) { states.add((await view(p)).state); await sleep(1000); }
  const t1 = await p.evaluate(() => window.__radio.audio?.currentTime ?? 0);
  const st = await fetch(`${FAKE}/_state`).then(x => x.json());
  check('bursty feed: no reconnects in 60 s', st.connections === 1 && (await view(p)).reconnects === 0, `connections ${st.connections}, states ${[...states]}`);
  check('bursty feed: audio kept playing', t1 - t0 > 40, `${(t1 - t0).toFixed(1)} s of audio in 60 s`);
  check('bursty feed: never shown as unavailable', !states.has('unavailable') && !states.has('reconnecting'));
  await p.context().close();

  // 5. Slow first connection: waits instead of retrying.
  await ctl('delivery=steady&slowstart=1&reset=1');
  p = await open(b, settings({}));
  r = await waitFor(p, isLive, 30000);
  const st5 = await fetch(`${FAKE}/_state`).then(x => x.json());
  check('slow start (10 s): connects without retrying', !!r.after && st5.connections === 1, `live after ${r.after} ms, connections ${st5.connections}`);
  await ctl('slowstart=0');

  // 6. Connection dropped: audio must carry on. Chrome often reopens the stream by itself; if it doesn't,
  //    the radio reconnects once data has stopped for 20 s. Either way: audio resumes, no pile-up of connections.
  const tDrop = await p.evaluate(() => window.__radio.audio?.currentTime ?? 0);
  await ctl('mode=drop&reset=1');
  let resumed = null;
  for (let i = 0; i < 140 && resumed == null; i++) {
    await sleep(250);
    const t = await p.evaluate(() => window.__radio.audio?.currentTime ?? 0);
    if (t > tDrop + 8 || (t > 0 && t < tDrop - 1 && t > 5)) resumed = i * 250; // advanced well past, or a fresh connection playing
  }
  const st6 = await fetch(`${FAKE}/_state`).then(x => x.json());
  check('dropped connection → audio carries on', resumed != null && st6.connections <= 2, `resumed by ${resumed} ms, new connections ${st6.connections}`);
  r = await waitFor(p, isLive, 25000);
  check('…and shows live', !!r.after);

  // 7. Stalled (connected, no data): reconnects after ~20 s, not on every pause.
  await ctl('mode=stall');
  const before = (await view(p)).reconnects;
  r = await waitFor(p, v => v.reconnects > before, 40000);
  check('no data for 20 s → reconnect', !!r.after && r.after > 15000, `after ${r.after} ms`);
  await ctl('mode=up');
  r = await waitFor(p, isLive, 25000);
  check('…and recovers', !!r.after);
  await p.context().close();

  // 8. Feed down: says so, keeps retrying, recovers.
  await ctl('mode=down');
  p = await open(b, settings({}));
  r = await waitFor(p, v => v.reason === 'down', 20000);
  check('feed down → "feed down" with the reason', !!r.after && /feed down/i.test(await label(p)), await label(p));
  await ctl('mode=up');
  r = await waitFor(p, isLive, 40000);
  check('…comes back by itself', !!r.after, `after ${r.after} ms`);
  await p.context().close();

  // 9. Bot check (403 HTML without permission): explains it.
  await ctl('mode=challenge');
  p = await open(b, settings({}));
  r = await waitFor(p, v => v.reason === 'verify', 20000);
  check('bot check → "LiveATC wants to verify this browser"', !!r.after && /verify/i.test(await label(p)), await label(p));
  await ctl('mode=up');
  await p.context().close();

  // 10. On/off from outside the app (media keys) stays in sync with settings.
  p = await open(b, settings({}));
  await waitFor(p, isLive, 15000);
  await p.evaluate(() => window.__radio.onUserIntent(false));
  r = await waitFor(p, v => v.state === 'off', 5000);
  check('media-key pause → off, and saved off', !!r.after && (await saved(p)).on === false);
  await p.evaluate(() => window.__radio.onUserIntent(true));
  r = await waitFor(p, isLive, 15000);
  check('media-key play → on, and saved on', !!r.after && (await saved(p)).on === true);

  // 11. R toggles cleanly; repeated start() calls don't open extra connections.
  await ctl('reset=1');
  await p.evaluate(() => { for (let i = 0; i < 5; i++) window.__radio.start(); });
  await sleep(2000);
  check('repeated start() opens no extra connection', (await fetch(`${FAKE}/_state`).then(x => x.json())).connections === 0);
  await p.keyboard.press('r');
  r = await waitFor(p, v => v.state === 'off', 5000);
  check('R turns it off', !!r.after && (await saved(p)).on === false);
  await p.keyboard.press('r');
  r = await waitFor(p, isLive, 15000);
  check('R turns it back on', !!r.after && (await saved(p)).on === true);

  // 12. Mute is visible.
  await p.keyboard.press('m');
  await sleep(500);
  check('M mutes, and the mark says so', /muted/i.test(await label(p)) && (await p.evaluate(() => window.__radio.audio.volume)) === 0, await label(p));
  await p.keyboard.press('m');

  // 13. Sleep timer: off, saved off, no restart.
  await p.evaluate(() => window.__radio.setSleep(0.05));
  r = await waitFor(p, v => v.state === 'off', 10000);
  await sleep(2000);
  check('sleep timer → off, saved off, stays off', !!r.after && (await saved(p)).on === false && (await view(p)).state === 'off');
  await p.context().close();

  // 14. "Only while aircraft are shown" with none in the circle → silent.
  p = await open(b, settings({ keepOnIdle: false }, { radiusKm: 1 }));
  await sleep(8000);
  check('no aircraft + keepOnIdle off → radio off', (await view(p)).state === 'off');
  await p.context().close();

  await b.close();
  const failed = results.filter(x => !x.ok).length;
  console.log(`\n${results.length - failed}/${results.length} passed`);
  process.exit(failed ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
