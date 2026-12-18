import { lazy, Suspense, useEffect, useState, type CSSProperties } from 'react';
import { useStore, useView, loadDeviceFromServer } from './state';
import { startNet, track, watchIdle } from './net';
import { Stage } from './components/Stage';
import { Controls } from './components/Controls';
// The map library only loads when settings open, so the display stays light on older tablets.
const SettingsSheet = lazy(() => import('./components/Settings').then(m => ({ default: m.SettingsSheet })));
import { useScreenCare } from './components/ScreenCare';
import type { AirportRef, Settings } from '../shared/types';
import { nearestAirport } from './airports';
import { getRadio } from './radio';
import { RadioMark } from './components/RadioMark';

function useViewport() {
  const [vp, setVp] = useState({ w: innerWidth, h: innerHeight });
  useEffect(() => {
    const on = () => setVp({ w: innerWidth, h: innerHeight });
    addEventListener('resize', on);
    return () => removeEventListener('resize', on);
  }, []);
  return vp;
}

const DIST = { desk: 1, room: 1.2, lounge: 1.4 } as const;

function hexMix(hex: string, amount: number, base = '#000000') {
  const p = (h: string) => [1, 3, 5].map(i => parseInt(h.slice(i, i + 2), 16));
  const [a, b] = [p(hex.length === 7 ? hex : '#000000'), p(base)];
  return `rgb(${a.map((v, i) => Math.round(b[i] + (v - b[i]) * amount)).join(',')})`;
}

function themeVars(s: Settings, airlineColor: string | null): Record<string, string> {
  const a = s.display.appearance;
  switch (a.theme) {
    case 'midnight': return { '--bg': '#05080F', '--ink-1': '#E4E9F2', '--ink-2': '#98A2B3', '--ink-3': '#5F6878', '--accent': '#8FB4FF' };
    case 'amber': return { '--bg': '#000000', '--ink-1': '#FFB347', '--ink-2': '#C98A35', '--ink-3': '#7A5523', '--accent': '#FFB347' };
    case 'airline': return { '--bg': airlineColor ? hexMix(airlineColor, 0.16) : '#000000', '--accent': airlineColor ?? '#ECEBE4' };
    case 'custom': return { '--bg': hexMix(a.custom, 0.1), '--ink-2': hexMix(a.custom, 0.45, '#A6A49B'), '--accent': a.custom };
    default: return {};
  }
}

export function App() {
  const s = useView();
  const settingsOpen = useStore(x => x.settingsOpen);
  const snap = useStore(x => x.snapshot);
  const vp = useViewport();
  const care = useScreenCare(s);
  const hasFlights = !!snap?.flights.length;

  // ---- Karachi ATC radio: follows settings, screen sleep, the quiet screen and night dimming ----
  const au = s.display.audio;
  // "Only while aircraft are shown": keep playing for a minute after the last one leaves, so aircraft drifting in
  // and out of the circle don't make the radio connect and disconnect every few seconds.
  const [flightsRecently, setFlightsRecently] = useState(hasFlights);
  useEffect(() => {
    if (hasFlights) { setFlightsRecently(true); return; }
    const t = setTimeout(() => setFlightsRecently(false), 60e3);
    return () => clearTimeout(t);
  }, [hasFlights]);
  const radioWanted = au.on && !care.sleeping && (au.keepOnIdle || flightsRecently);
  useEffect(() => {
    const r = getRadio();
    if (radioWanted) r.start(); else r.stop();
  }, [radioWanted]);
  useEffect(() => { getRadio().setVolume(au.volume * (au.nightQuieter && care.night ? 0.5 : 1)); }, [au.volume, au.nightQuieter, care.night]);
  useEffect(() => { getRadio().setSleep(au.on ? au.sleepMin : 0); }, [au.on, au.sleepMin]);
  useEffect(() => {
    // Every on/off goes through the saved setting, so the screen, settings and sound never disagree.
    const setOn = (on: boolean) => {
      const st = useStore.getState();
      const flip = (x: Settings) => ({ ...x, display: { ...x.display, audio: { ...x.display.audio, on } } });
      st.apply(flip(st.settings));
      if (st.draft) st.set({ draft: flip(st.draft) });
    };
    const r = getRadio();
    r.onUserIntent = setOn; // media keys
    r.onSleepEnd = () => setOn(false); // sleep timer: stays off, no restart
  }, []);

  const [idleAirport, setIdleAirport] = useState<AirportRef | null>(null);

  useEffect(() => { startNet(); void loadDeviceFromServer(); }, []);

  // Track with the settings on screen (draft preview included), so previews show real results.
  useEffect(() => { track(s.tracking); }, [s.tracking]);

  // Quiet-screen airport: anchor, else the chosen airport, else the nearest airport with scheduled service.
  useEffect(() => {
    const t = s.tracking;
    const chosen = t.anchor ?? (t.mode === 'airport' ? t.airport : null);
    if (chosen && (chosen.iata || chosen.icao)) { setIdleAirport(chosen); return; }
    let live = true;
    void nearestAirport(t.centre.lat, t.centre.lon).then(a => { if (live) setIdleAirport(a); });
    return () => { live = false; };
  }, [s.tracking.anchor, s.tracking.airport, s.tracking.mode, s.tracking.centre.lat, s.tracking.centre.lon]);
  useEffect(() => { watchIdle(idleAirport); }, [idleAirport]);

  // While the settings sheet is open the screen previews in the remaining space, so scale to that.
  const sheetW = settingsOpen && vp.w >= vp.h ? Math.min(560, vp.w) : 0;
  const sheetH = settingsOpen && vp.w < vp.h ? vp.h * 0.55 : 0;
  const area = { w: vp.w - sheetW, h: vp.h - sheetH };
  const orient = s.display.viewing.orientation === 'auto' ? (vp.w >= vp.h ? 'landscape' : 'portrait') : s.display.viewing.orientation;
  const unit = (orient === 'portrait' ? Math.min(area.h / 160, area.w / 100) : Math.min(area.h / 100, area.w / 160)) * DIST[s.display.viewing.distance] * s.display.appearance.scale;
  const featuredColor = snap?.flights[0]?.airline?.color ?? null;
  const a = s.display.appearance;
  const style = {
    '--u': `${unit}px`,
    '--w': a.weight,
    '--track': `${a.spacing}em`,
    '--dim': String(1 - care.level),
    '--shift-x': `${care.shift.x}px`,
    '--shift-y': `${care.shift.y}px`,
    ...themeVars(s, featuredColor),
  } as CSSProperties;

  return (
    <div
      className={`app theme-${a.theme} font-${a.font} ${orient} layout-${s.display.layout} ${s.display.motion.reduced ? 'reduced' : ''} ${s.display.motion.lightweight ? 'light' : ''} ${settingsOpen ? 'previewing' : ''}`}
      style={style}
      onPointerDown={() => { getRadio().unlock(); if (care.sleeping) care.wake(); }}
    >
      <main className="screen" aria-label="Flights near you">
        <Stage s={s} unitPx={unit} />
        <RadioMark s={s} />
      </main>
      <div className="dimmer" aria-hidden="true" />
      {care.sleeping && !settingsOpen && <div className="sleep" aria-label="Screen asleep. Tap to wake." />}
      <Controls />
      {settingsOpen && <Suspense fallback={null}><SettingsSheet /></Suspense>}
    </div>
  );
}
