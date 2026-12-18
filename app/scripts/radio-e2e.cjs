// Headless end-to-end test of the Karachi ATC radio against scripts/fake-atc.mjs (never touches LiveATC).
// Needs: the app on :4180 (npm run serve), the fake station (node scripts/fake-atc.mjs), and Playwright
// (set PLAYWRIGHT_PATH to an existing install, e.g. the one bundled with @playwright/mcp). Run: node scripts/radio-e2e.cjs
const { chromium } = require(process.env.PLAYWRIGHT_PATH || 'playwright');
const APP = 'http://127.0.0.1:4180/?atc=' + encodeURIComponent('http://127.0.0.1:8099/opkc');
const FAKE = 'http://127.0.0.1:8099';
const ctl = q => fetch(`${FAKE}/_ctl?${q}`, { method: 'POST' }).then(r => r.json());
const sleep = ms => new Promise(r => setTimeout(r, ms));
const results = [];
const check = (name, ok, detail = '') => { results.push({ name, ok }); console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? '  · ' + detail : ''}`); };

const settings = (audio, extra = {}) => JSON.stringify({
  tracking: { radiusKm: extra.radiusKm ?? 60 },
  display: { screen: { nightDim: { on: false } }, audio: { on: true, volume: 0.5, keepOnIdle: true, sleepMin: 0, indicator: true, nightQuieter: false, ...audio } },
});

async function page(browser, s, { clearCors = true } = {}) {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  await ctx.addInitScript(([st, clear]) => {
    if (!sessionStorage.getItem('init')) {
      localStorage.setItem('aft.settings', st); localStorage.setItem('aft.device', 'radiotest01');
      if (clear) localStorage.removeItem('atc.cors');
      sessionStorage.setItem('init', '1');
    }
  }, [s, clearCors]);
  const p = await ctx.newPage();
  p.on('pageerror', e => console.log('  pageerror:', e.message));
  await p.goto(APP);
  return p;
}
const view = p => p.evaluate(() => window.__radio?.getView());
const playing = p => p.evaluate(() => { const a = window.__radio?.audio; return a ? { t: +a.currentTime.toFixed(1), paused: a.paused, vol: a.volume } : null; });
async function waitState(p, want, ms) {
  const t0 = Date.now();
  while (Date.now() - t0 < ms) { const v = await view(p); if (v && want.includes(v.state)) return { v, after: Date.now() - t0 }; await sleep(250); }
  return { v: await view(p), after: null };
}

(async () => {
  await ctl('mode=up&cors=0');

  // 1. Autoplay blocked until a tap.
  let b = await chromium.launch({ channel: 'chrome', headless: true });
  let p = await page(b, settings({}));
  let r = await waitState(p, ['needs-tap', 'live'], 8000);
  check('autoplay is blocked without a tap → "needs-tap"', r.v?.state === 'needs-tap', r.v?.state);
  const tapText = await p.locator('.radio-mark').innerText().catch(() => '');
  check('screen says "Tap to resume Karachi ATC"', /Tap to resume Karachi ATC/i.test(tapText), tapText);
  await p.mouse.click(640, 400);
  r = await waitState(p, ['live'], 8000);
  check('a tap starts the radio', r.v?.state === 'live', `${r.v?.state} after ${r.after} ms`);
  await b.close();

  // From here on, allow autoplay (a tablet/TV app will).
  b = await chromium.launch({ channel: 'chrome', headless: true, args: ['--autoplay-policy=no-user-gesture-required'] });

  // 2. No CORS on the stream → plays, honestly without a meter.
  p = await page(b, settings({}));
  r = await waitState(p, ['live'], 10000);
  const a1 = await playing(p); await sleep(3000); const a2 = await playing(p);
  check('plays a stream that refuses cross-origin reads', r.v?.state === 'live' && a2.t > a1.t, `t ${a1?.t}→${a2?.t}`);
  check('…and shows no fake meter', r.v?.meter === false && (await view(p)).transmitting === null);
  const st = await fetch(`${FAKE}/_state`).then(r => r.json());
  check('exactly one connection to the station', st.listeners === 1, `listeners ${st.listeners}`);
  await p.context().close();

  // 3. With CORS → real level meter that follows transmissions and silence.
  await ctl('cors=1');
  p = await page(b, settings({}));
  r = await waitState(p, ['live'], 10000);
  let tx = new Set(), maxLevel = 0;
  for (let i = 0; i < 60; i++) { const v = await view(p); tx.add(v.transmitting); maxLevel = Math.max(maxLevel, v.level); await sleep(250); }
  check('meter available when the stream allows it', r.v?.meter === true);
  check('meter sees both transmissions and silence', tx.has(true) && tx.has(false), `states ${[...tx]} · max level ${maxLevel}`);
  const litBars = await p.locator('.rm-meter i.on').count().catch(() => -1);
  check('on-screen ATC mark rendered with meter', (await p.locator('.radio-mark .rm-meter').count()) === 1, `lit now ${litBars}`);
  await p.screenshot({ path: require('path').join(__dirname, '..', 'screens', 'radio-live.png') });

  // 4. Connection dropped → quiet reconnect.
  await ctl('mode=drop');
  r = await waitState(p, ["reconnecting", "connecting"], 15000);
  check("drop → noticed and reconnecting", !!r.after, `after ${r.after} ms`);
  r = await waitState(p, ['live'], 12000);
  check('…then live again by itself', r.v?.state === 'live', `after ${r.after} ms`);

  // 5. Feed down for a while → retries, then recovers when it's back.
  await ctl('mode=down'); await ctl('mode=drop'); await ctl('mode=down');
  r = await waitState(p, ['reconnecting', 'unavailable'], 6000);
  const markDown = await p.locator('.radio-mark').innerText().catch(() => '');
  check('feed down → retrying, said plainly on screen', /unavailable · retrying/i.test(markDown), markDown);
  await sleep(7000);
  const vDown = await view(p);
  check('backs off (second wait is longer)', vDown.retryIn != null && vDown.retryIn > 5, `retry in ${vDown.retryIn}s`);
  await ctl('mode=up');
  r = await waitState(p, ['live'], 32000);
  check('feed back → live again', r.v?.state === 'live', `after ${r.after} ms`);

  // 6. Stalled stream (connected but no bytes) → detected and reconnected.
  await ctl('mode=stall');
  const t0 = Date.now();
  r = await waitState(p, ['reconnecting', 'connecting'], 25000);
  check('stall detected', !!r.after, `after ${Math.round((Date.now() - t0) / 1000)} s`);
  await ctl('mode=up');
  r = await waitState(p, ['live'], 20000);
  check('…and recovered', r.v?.state === 'live');

  // 7. Keyboard: mute and volume.
  await p.keyboard.press('m'); await sleep(300);
  check('M mutes', (await playing(p)).vol === 0);
  await p.keyboard.press('m'); await p.keyboard.press(']'); await sleep(400);
  const vol = await p.evaluate(() => JSON.parse(localStorage.getItem('aft.settings')).display.audio.volume);
  check('] raises the saved volume', Math.abs(vol - 0.6) < 0.001, `volume ${vol}`);
  await p.context().close();

  // 8. Sleep timer stops the radio and remembers it is off.
  p = await page(b, settings({}));
  await waitState(p, ['live'], 10000);
  await p.evaluate(() => window.__radio.setSleep(0.05)); // 3 seconds
  r = await waitState(p, ['off'], 8000);
  const savedOn = await p.evaluate(() => JSON.parse(localStorage.getItem('aft.settings')).display.audio.on);
  check('sleep timer stops the radio', r.v?.state === 'off');
  check('…and saves it as off (no restart)', savedOn === false);
  await p.context().close();

  // 9. "Keep playing on the quiet screen" off + no aircraft → silent.
  p = await page(b, settings({ keepOnIdle: false }, { radiusKm: 1 }));
  await sleep(9000);
  const vIdle = await view(p);
  check('quiet screen with keepOnIdle off → radio off', vIdle.state === 'off', vIdle.state);
  await p.context().close();

  await b.close();
  const failed = results.filter(x => !x.ok).length;
  console.log(`\n${results.length - failed}/${results.length} passed`);
  process.exit(failed ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
