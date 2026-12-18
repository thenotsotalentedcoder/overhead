import { useEffect, useRef } from 'react';
import { useStore } from '../state';
import { getRadio } from '../radio';
import type { DisplaySettings } from '../../shared/types';

const LAYOUTS: DisplaySettings['layout'][] = ['classic', 'technical', 'journey', 'board'];
const LAYOUT_NAME: Record<string, string> = { classic: 'Classic', technical: 'Technical', journey: 'Journey', board: 'Strips' };

/** Hidden during playback; any tap, pointer move or key shows it for 5 s. */
export function Controls() {
  const visible = useStore(s => s.controlsVisible);
  const paused = useStore(s => s.paused);
  const settings = useStore(s => s.settings);
  const open = useStore(s => s.settingsOpen);
  const set = useStore(s => s.set);
  const timer = useRef<number | undefined>(undefined);

  useEffect(() => {
    const show = () => {
      if (useStore.getState().settingsOpen) return;
      set({ controlsVisible: true });
      window.clearTimeout(timer.current);
      timer.current = window.setTimeout(() => set({ controlsVisible: false }), 5000);
    };
    const onKey = (e: KeyboardEvent) => {
      if (useStore.getState().settingsOpen) { if (e.key === 'Escape') set({ settingsOpen: false, draft: null }); return; }
      if (e.target instanceof HTMLInputElement) return;
      if (e.key === 's' || e.key === 'S') { openSettings(); return; }
      if (e.key === ' ') { e.preventDefault(); set({ paused: !useStore.getState().paused }); }
      if (e.key === 'ArrowRight') (window as any).__next?.();
      if (e.key === 'f' || e.key === 'F') toggleFull();
      if (e.key === 'l' || e.key === 'L') cycleLayoutNow();
      if (e.key === 'r' || e.key === 'R') toggleRadio();
      if (e.key === 'm' || e.key === 'M') getRadio().setMuted(!getRadio().isMuted());
      if (e.key === '[' || e.key === ']') nudgeVolume(e.key === ']' ? 0.1 : -0.1);
      show();
    };
    let lastMove = 0;
    const onMove = (e: PointerEvent) => { if (e.pointerType === 'mouse' && Date.now() - lastMove < 300) return; lastMove = Date.now(); show(); };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerdown', show);
    window.addEventListener('keydown', onKey);
    return () => { window.removeEventListener('pointermove', onMove); window.removeEventListener('pointerdown', show); window.removeEventListener('keydown', onKey); };
  }, [set]);

  const openSettings = () => {
    const st = useStore.getState();
    st.set({ settingsOpen: true, controlsVisible: false, draft: structuredClone(st.settings) });
  };
  const toggleRadio = () => {
    const st = useStore.getState();
    const x = st.settings;
    st.apply({ ...x, display: { ...x.display, audio: { ...x.display.audio, on: !x.display.audio.on } } });
  };
  const nudgeVolume = (dv: number) => {
    const st = useStore.getState();
    const x = st.settings;
    const volume = Math.round(Math.max(0, Math.min(1, x.display.audio.volume + dv)) * 100) / 100;
    st.apply({ ...x, display: { ...x.display, audio: { ...x.display.audio, volume } } });
  };
  const cycleLayoutNow = () => {
    const st = useStore.getState(), x = st.settings;
    st.apply({ ...x, display: { ...x.display, layout: LAYOUTS[(LAYOUTS.indexOf(x.display.layout) + 1) % LAYOUTS.length] } });
  };
  const toggleFull = () => {
    if (document.fullscreenElement) void document.exitFullscreen();
    else void document.documentElement.requestFullscreen?.().catch(() => {});
  };
  const cycleLayout = () => {
    const i = LAYOUTS.indexOf(settings.display.layout);
    const next = LAYOUTS[(i + 1) % LAYOUTS.length];
    useStore.getState().apply({ ...settings, display: { ...settings.display, layout: next } });
  };

  if (open) return null;
  return (
    <nav className={`controls ${visible ? 'show' : ''}`} aria-label="Display controls" aria-hidden={!visible}>
      <button onClick={openSettings}><kbd>S</kbd>Settings</button>
      <button onClick={cycleLayout}><kbd>L</kbd>{LAYOUT_NAME[settings.display.layout]}</button>
      <button onClick={() => (window as any).__next?.()}><kbd>→</kbd>Next</button>
      <button onClick={() => set({ paused: !paused })}><kbd>␣</kbd>{paused ? 'Resume' : 'Pause'}</button>
      <button onClick={toggleRadio} className={settings.display.audio.on ? 'on' : ''}><kbd>R</kbd>ATC {settings.display.audio.on ? 'on' : 'off'}</button>
      <button onClick={toggleFull}><kbd>F</kbd>Full screen</button>
    </nav>
  );
}
