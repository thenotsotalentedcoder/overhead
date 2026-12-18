import { Welcome, refreshPhoneLocation } from './components/Welcome';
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

const DIST = { desk: 1, room: 1.15, lounge: 1.3 } as const;

// Lettering colours. Near-black background and soft (never pure white) ink: calm on IPS, LCD and OLED alike.
const THEMES: Record<Settings['display']['appearance']['theme'], Record<string, string>> = {
  amber: { '--ink-1': '#F4B04E', '--ink-2': '#C08A44', '--ink-3': '#7A5A31', '--accent': '#FFD08A', '--rule': '#2B2116' },
  white: { '--ink-1': '#E9E4D8', '--ink-2': '#A49E91', '--ink-3': '#6B665C', '--accent': '#F4B04E', '--rule': '#26241F' },
  green: { '--ink-1': '#8EE6A2', '--ink-2': '#62A877', '--ink-3': '#3F6B4C', '--accent': '#C9F7D3', '--rule': '#17261C' },
  red: { '--ink-1': '#F28C74', '--ink-2': '#B76A58', '--ink-3': '#74453A', '--accent': '#FFC3B4', '--rule': '#2A1814' },
  colour: { '--ink-1': '#E9E4D8', '--ink-2': '#A49E91', '--ink-3': '#6B665C', '--accent': '#F4B04E', '--rule': '#26241F' },
};

export function App() {
  const s = useView();
  const settingsOpen = useStore(x => x.settingsOpen);
  const snap = useStore(x => x.snapshot);
  const vp = useViewport();
  const care = useScreenCare(s);
  const hasFlights = !!snap?.flights.length;
  // the app: if the circle follows this phone, take one fresh position at launch (no prompt, no tracking)
  useEffect(() => { void refreshPhoneLocation(); }, []);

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

  // Quiet-screen airport: the watched airport, else the anchor, else the nearest airport with scheduled service.
  useEffect(() => {
    const t = s.tracking;
    // watching an airport: that airport's schedule and weather; otherwise the anchor airport
    const chosen = (t.mode === 'airport' ? t.airport : null) ?? t.anchor;
    if (chosen && (chosen.iata || chosen.icao)) { setIdleAirport(chosen); return; }
    let live = true;
    void nearestAirport(t.centre.lat, t.centre.lon).then(a => { if (live) setIdleAirport(a); });
    return () => { live = false; };
  }, [s.tracking.anchor, s.tracking.airport, s.tracking.mode, s.tracking.centre.lat, s.tracking.centre.lon]);
  useEffect(() => { watchIdle(idleAirport); }, [idleAirport]);

  // While the settings sheet is open the screen previews in the remaining space, so scale to that.
  // On a phone in landscape there is no room for both: Settings takes the whole screen (see settings.css).
  const fullSheet = settingsOpen && vp.w >= vp.h && vp.h < 560;
  const sheetW = settingsOpen && vp.w >= vp.h && !fullSheet ? Math.min(760, Math.max(560, vp.w * 0.44)) : 0;
  const sheetH = settingsOpen && vp.w < vp.h ? vp.h * 0.6 : 0;
  const area = { w: vp.w - sheetW, h: vp.h - sheetH };
  const orient = s.display.viewing.orientation === 'auto' ? (vp.w >= vp.h ? 'landscape' : 'portrait') : s.display.viewing.orientation;
  const unit = (orient === 'portrait' ? Math.min(area.h / 160, area.w / 100) : Math.min(area.h / 100, area.w / 160)) * DIST[s.display.viewing.distance];
  const a = s.display.appearance;
  const brand = a.theme === 'colour' ? snap?.flights[0]?.airline?.color ?? null : null;
  const style = {
    '--u': `${unit}px`,
    '--dim': String(1 - care.level),
    '--shift-x': `${care.shift.x}px`,
    '--shift-y': `${care.shift.y}px`,
    ...THEMES[a.theme],
    ...(brand ? { '--brand': brand } : {}),
  } as CSSProperties;

  return (
    <div
      className={`app theme-${a.theme} ${orient} layout-${s.display.layout} ${s.display.motion.reduced ? 'reduced' : ''} ${s.display.motion.lightweight ? 'light' : ''} ${settingsOpen ? 'previewing' : ''} ${fullSheet ? 'sheet-full' : ''}`}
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
      <Welcome />
    </div>
  );
}
