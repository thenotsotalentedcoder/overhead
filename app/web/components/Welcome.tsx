import { useState } from 'react';
import { useStore } from '../state';
import { isNative, locate, locateMessage, type Fix } from '../platform';
import { nearestAirport } from '../airports';
import { distanceKm } from '../../shared/geo';
import type { Settings } from '../../shared/types';

const WELCOMED_KEY = 'aft.welcomed';

/** Settings centred on this phone: the circle and "from you" distances, and the nearest airport as the anchor. */
export async function settingsAt(s: Settings, fix: Fix): Promise<Settings> {
  const c = structuredClone(s);
  const place = { lat: +fix.lat.toFixed(5), lon: +fix.lon.toFixed(5), label: 'This phone', source: 'device' as const };
  c.tracking.mode = 'nearby';
  c.tracking.centre = { ...place };
  c.tracking.viewer = { ...place };
  const ap = await nearestAirport(place.lat, place.lon).catch(() => null);
  c.tracking.anchor = ap ?? null; // the default anchor (Karachi) would be wrong anywhere else
  return c;
}

/**
 * First launch of the app: say what it does and offer to use this phone's location. Permission is asked only when
 * the button is tapped; saying no (or "Not now") starts on the default place, changeable in Settings → Location.
 */
export function Welcome() {
  const [open, setOpen] = useState(() => isNative && !localStorage.getItem(WELCOMED_KEY));
  const [msg, setMsg] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  if (!open) return null;
  const done = () => { localStorage.setItem(WELCOMED_KEY, '1'); setOpen(false); };
  const useLocation = async () => {
    setBusy(true);
    setMsg('Finding this phone…');
    try {
      const fix = await locate({ ask: true });
      const st = useStore.getState();
      st.apply(await settingsAt(st.settings, fix));
      done();
    } catch (e) {
      setMsg(`${locateMessage(e)}. You can choose a place on the map in Settings → Location.`);
    } finally { setBusy(false); }
  };
  return (
    <div className="welcome" role="dialog" aria-modal="true" aria-label="Welcome">
      <div className="welcome-in">
        <h1>Overhead</h1>
        <p>Shows the aircraft passing over you, live, with their airline, route and what they are doing.</p>
        <p className="w-quiet">Your location stays on this phone. Only the area around it is sent to Flightradar24 to look up the flights.</p>
        <div className="w-actions">
          <button type="button" className="w-primary" onClick={() => void useLocation()} disabled={busy}>Use my location</button>
          <button type="button" className="w-quiet-btn" onClick={done} disabled={busy}>Not now</button>
        </div>
        {msg && <p className="w-msg" role="status">{msg}</p>}
      </div>
    </div>
  );
}

/** Each launch, if the circle follows this phone: one quiet fix (no prompt); move only if the phone moved > 1 km. */
export async function refreshPhoneLocation() {
  const s = useStore.getState().settings;
  if (!isNative || s.tracking.viewer?.source !== 'device') return;
  try {
    const fix = await locate({ ask: false, precise: false });
    const v = s.tracking.viewer;
    if (distanceKm(v.lat, v.lon, fix.lat, fix.lon) < 1) return;
    // move "you" (and the circle, when it is around you); airport mode and the anchor stay as they are
    const c = structuredClone(useStore.getState().settings);
    const place = { lat: +fix.lat.toFixed(5), lon: +fix.lon.toFixed(5), label: 'This phone', source: 'device' as const };
    c.tracking.viewer = place;
    if (c.tracking.mode === 'nearby') c.tracking.centre = { ...place };
    useStore.getState().apply(c);
  } catch { /* keep the last place */ }
}
