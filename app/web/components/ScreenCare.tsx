import { useEffect, useState } from 'react';
import type { Settings } from '../../shared/types';

const mins = (hhmm: string) => { const [h, m] = hhmm.split(':').map(Number); return (h || 0) * 60 + (m || 0); };
export function inWindow(from: string, to: string, d = new Date()) {
  const n = d.getHours() * 60 + d.getMinutes(), a = mins(from), b = mins(to);
  return a <= b ? n >= a && n < b : n >= a || n < b; // windows may cross midnight
}

/** Brightness, night dimming, scheduled sleep, pixel shift and keep-awake. */
export function useScreenCare(s: Settings) {
  const sc = s.display.screen;
  const [tick, setTick] = useState(0);
  const [wokenAt, setWokenAt] = useState(0);
  useEffect(() => { const t = setInterval(() => setTick(x => x + 1), 30e3); return () => clearInterval(t); }, []);

  // Keep the screen awake (Wake Lock API; re-acquired when the page becomes visible again).
  useEffect(() => {
    if (!sc.keepAwake || !('wakeLock' in navigator)) return;
    let lock: any = null, dead = false;
    const get = async () => { try { lock = await (navigator as any).wakeLock.request('screen'); } catch { /* not allowed now */ } };
    const onVis = () => { if (document.visibilityState === 'visible' && !dead) void get(); };
    void get();
    document.addEventListener('visibilitychange', onVis);
    return () => { dead = true; document.removeEventListener('visibilitychange', onVis); void lock?.release?.(); };
  }, [sc.keepAwake]);

  const now = new Date();
  const sleeping = sc.sleep.on && inWindow(sc.sleep.from, sc.sleep.to, now) && Date.now() - wokenAt > 2 * 60e3;
  const dim = sc.nightDim.on && inWindow(sc.nightDim.from, sc.nightDim.to, now) ? sc.nightDim.level : 1;
  const level = Math.max(0.12, Math.min(1, sc.brightness * dim));

  // Pixel shift: a slow walk within ±6 px, one step every 3 minutes.
  const step = Math.floor(Date.now() / 180e3);
  const shift = sc.pixelShift ? { x: Math.round(Math.sin(step * 1.7) * 6), y: Math.round(Math.cos(step * 2.3) * 4) } : { x: 0, y: 0 };
  void tick;
  return { sleeping, level, shift, night: dim < 1, wake: () => setWokenAt(Date.now()) };
}
