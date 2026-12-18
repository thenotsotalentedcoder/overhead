import { create } from 'zustand';
import { DEFAULT_SETTINGS, withDefaults } from '../shared/defaults';
import type { IdleInfo, Preset, Settings, Snapshot } from '../shared/types';
import { configuredHome, loadDevice, saveDevice } from './platform';

const DEVICE_KEY = 'aft.device';
const SETTINGS_KEY = 'aft.settings';

export function deviceId(): string {
  let id = localStorage.getItem(DEVICE_KEY);
  if (!id) {
    id = (crypto.randomUUID?.() ?? `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`).replace(/[^a-zA-Z0-9-]/g, '');
    localStorage.setItem(DEVICE_KEY, id);
  }
  return id;
}

function loadLocal(): Settings {
  try { return withDefaults(JSON.parse(localStorage.getItem(SETTINGS_KEY) ?? 'null')); } catch { return withDefaults(DEFAULT_SETTINGS); }
}

export type Conn = 'connecting' | 'open' | 'closed';

type State = {
  settings: Settings; // applied
  draft: Settings | null; // being edited in the sheet (previewed live)
  presets: Preset[];
  snapshot: Snapshot | null;
  idle: IdleInfo | null;
  conn: Conn;
  busy: boolean; // server refused: too many areas being watched
  receivedAt: number; // performance.now() of last snapshot
  controlsVisible: boolean;
  settingsOpen: boolean;
  paused: boolean;
  set: (p: Partial<State>) => void;
  apply: (s: Settings) => void;
};

export const useStore = create<State>((set) => ({
  settings: loadLocal(),
  draft: null,
  presets: [],
  snapshot: null,
  idle: null,
  conn: 'connecting',
  busy: false,
  receivedAt: 0,
  controlsVisible: false,
  settingsOpen: false,
  paused: false,
  set: p => set(p),
  apply: s => {
    localStorage.setItem(SETTINGS_KEY, JSON.stringify(s));
    set({ settings: s, draft: null });
    void saveDevice(deviceId(), { settings: s }).catch(() => {});
  },
}));

/** Settings the screen should render with right now: the draft while previewing, else applied. */
export const useView = () => useStore(s => s.draft ?? s.settings);

export async function loadDeviceFromServer() {
  // First visit on this device: start at the home location configured on the server, if any.
  if (!localStorage.getItem(SETTINGS_KEY)) {
    try {
      const home = await configuredHome();
      if (home && !localStorage.getItem(SETTINGS_KEY)) {
        const st = useStore.getState();
        const s = structuredClone(st.settings);
        s.tracking.centre = { ...home };
        s.tracking.viewer = { ...home };
        st.set({ settings: s });
      }
    } catch { /* stays on the public default */ }
  }
  try {
    const d = await loadDevice(deviceId());
    if (!d) return;
    const st = useStore.getState();
    if (d.settings && !localStorage.getItem(SETTINGS_KEY)) st.apply(withDefaults(d.settings));
    st.set({ presets: Array.isArray(d.presets) ? d.presets : [] });
  } catch { /* offline: local settings stand */ }
}

export async function savePresets(presets: Preset[]) {
  useStore.getState().set({ presets });
  await saveDevice(deviceId(), { presets }).catch(() => {});
}
