import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { useStore, savePresets } from '../state';
import { DEFAULT_SETTINGS } from '../../shared/defaults';
import type { AirportRef, FollowPin, MetricKey, Settings as S } from '../../shared/types';
import { MapPicker } from './MapPicker';
import { METRIC_LABEL } from '../format';
import { searchAirports } from '../airports';
import { useRadio, getRadio, FEED_LABEL, FEED_DETAIL, LIVEATC_PLAYER } from '../radio';

// ---------- primitives ----------

function Seg<T extends string | number>({ label, value, options, onChange, hint }: { label: string; value: T; options: [T, string][]; onChange: (v: T) => void; hint?: string }) {
  return (
    <fieldset className="field seg">
      <legend>{label}</legend>
      <div className="seg-row" role="radiogroup" aria-label={label}>
        {options.map(([v, l]) => (
          <button key={String(v)} type="button" role="radio" aria-checked={value === v} className={value === v ? 'on' : ''} onClick={() => onChange(v)}>{l}</button>
        ))}
      </div>
      {hint && <p className="hint">{hint}</p>}
    </fieldset>
  );
}

function Toggle({ label, checked, onChange, hint, disabled }: { label: string; checked: boolean; onChange: (v: boolean) => void; hint?: string; disabled?: boolean }) {
  return (
    <label className={`field toggle ${disabled ? 'disabled' : ''}`}>
      <span className="tl">{label}{hint && <span className="hint">{hint}</span>}</span>
      <input type="checkbox" checked={checked} disabled={disabled} onChange={e => onChange(e.target.checked)} />
      <span className="switch" aria-hidden="true" />
    </label>
  );
}

function Range({ label, value, min, max, step, onChange, fmt }: { label: string; value: number; min: number; max: number; step: number; onChange: (v: number) => void; fmt: (v: number) => string }) {
  return (
    <label className="field range">
      <span className="rl"><span>{label}</span><output>{fmt(value)}</output></span>
      <input type="range" min={min} max={max} step={step} value={value} onChange={e => onChange(Number(e.target.value))} />
    </label>
  );
}

function TimeRange({ from, to, onChange }: { from: string; to: string; onChange: (f: string, t: string) => void }) {
  return (
    <div className="field timerange">
      <label>From <input type="time" value={from} onChange={e => onChange(e.target.value, to)} /></label>
      <label>to <input type="time" value={to} onChange={e => onChange(from, e.target.value)} /></label>
    </div>
  );
}

function Section({ id, title, children }: { id: string; title: string; children: ReactNode }) {
  return <section className="s-section" id={`s-${id}`}><h3>{title}</h3>{children}</section>;
}

// ---------- searches ----------

function useDebounced<T>(v: T, ms: number) {
  const [d, setD] = useState(v);
  useEffect(() => { const t = setTimeout(() => setD(v), ms); return () => clearTimeout(t); }, [v, ms]);
  return d;
}

function AirportSearch({ onPick, placeholder }: { onPick: (a: AirportRef) => void; placeholder: string }) {
  const [q, setQ] = useState('');
  const dq = useDebounced(q, 200);
  const [res, setRes] = useState<AirportRef[]>([]);
  useEffect(() => {
    if (dq.trim().length < 2) { setRes([]); return; }
    let live = true;
    void searchAirports(dq).then(r => { if (live) setRes(r); });
    return () => { live = false; };
  }, [dq]);
  return (
    <div className="search">
      <input type="search" value={q} placeholder={placeholder} onChange={e => setQ(e.target.value)} aria-label={placeholder} />
      {res.length > 0 && (
        <ul className="results">
          {res.map(a => (
            <li key={(a.icao ?? '') + (a.iata ?? '') + a.name}>
              <button type="button" onClick={() => { onPick(a); setQ(''); setRes([]); }}>
                <span className="r-code">{a.iata ?? a.icao}</span>
                <span className="r-name">{a.name}{a.city && !a.name?.includes(a.city) ? `, ${a.city}` : ''}</span>
                <span className="r-sub">{[a.icao, a.country].filter(Boolean).join(' · ')}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

type Hit = { kind: FollowPin['kind']; query: string; label: string; live: boolean; detail: string | null };

function FollowSearch({ onAdd, disabled }: { onAdd: (p: FollowPin) => void; disabled: boolean }) {
  const [q, setQ] = useState('');
  const dq = useDebounced(q, 350);
  const [res, setRes] = useState<Hit[] | null>(null);
  const [err, setErr] = useState(false);
  useEffect(() => {
    if (dq.trim().length < 2) { setRes(null); return; }
    let live = true;
    setErr(false);
    fetch(`/api/search?q=${encodeURIComponent(dq.trim())}`).then(r => { if (!r.ok) throw new Error(); return r.json(); })
      .then(r => { if (live) setRes(r); }).catch(() => { if (live) { setErr(true); setRes(null); } });
    return () => { live = false; };
  }, [dq]);
  return (
    <div className="search">
      <input type="search" value={q} disabled={disabled} placeholder="Flight number, callsign or registration" onChange={e => setQ(e.target.value)} aria-label="Search flights" />
      {err && <p className="hint">Search is unavailable right now</p>}
      {res && res.length === 0 && <p className="hint">No matching flights or aircraft</p>}
      {res && res.length > 0 && (
        <ul className="results">
          {res.slice(0, 8).map(h => (
            <li key={h.kind + h.query}>
              <button type="button" onClick={() => { onAdd({ kind: h.kind, query: h.query, label: h.label, addedAt: Date.now() }); setQ(''); setRes(null); }}>
                <span className="r-code">{h.query}</span>
                <span className="r-name">{h.label}</span>
                <span className="r-sub">{h.live ? `Flying now${h.detail ? ` · ${h.detail}` : ''}` : h.kind === 'reg' ? 'Aircraft' : 'Scheduled flight'}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

// ---------- radio ----------

function RadioSettings({ d, up }: { d: S['display']; up: (fn: (s: S) => void) => void }) {
  const v = useRadio();
  const a = d.audio;
  const status = !a.on ? 'Off'
    : v.state === 'off' ? 'Paused (quiet screen, or the screen is asleep)'
      : v.state === 'needs-tap' ? 'Tap anywhere to start the sound'
        : v.state === 'live' ? `Playing live${v.meter ? (v.transmitting ? ' · someone is talking' : v.quietFor != null && v.quietFor >= 60 ? ` · quiet for ${Math.floor(v.quietFor / 60)} min` : ' · quiet channel') : ''}${v.muted ? ' · muted' : ''}`
          : v.state === 'buffering' ? 'Connected · waiting for audio from Karachi'
            : v.state === 'connecting' || v.state === 'reconnecting' ? 'Connecting… (this feed can take a few seconds)'
              : v.reason === 'down' ? `LiveATC's Karachi feed is down · retrying${v.retryIn != null ? ` in ${v.retryIn} s` : ''}`
                : v.reason === 'verify' ? 'LiveATC wants to check this browser: open the feed once below, then it reconnects'
                  : v.reason === 'offline' ? 'No internet connection'
                    : `Can't reach the feed · retrying${v.retryIn != null ? ` in ${v.retryIn} s` : ''}`;
  return (
    <>
      <Toggle label="Play Karachi air traffic control" hint={`${FEED_LABEL} · ${FEED_DETAIL}. The channel can be silent for minutes; that's normal.`}
        checked={a.on} onChange={on => up(s => { s.display.audio.on = on; })} />
      <p className="hint radio-status" aria-live="polite">{status}{a.on && v.sleepAt ? ` · stops at ${new Date(v.sleepAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}` : ''}</p>
      <Range label="Volume" value={a.volume} min={0} max={1} step={0.05} onChange={x => up(s => { s.display.audio.volume = x; })} fmt={x => `${Math.round(x * 100)}%`} />
      <Seg label="Sleep timer" value={a.sleepMin} options={[[0, 'Off'], [30, '30 min'], [60, '1 hour'], [120, '2 hours']]} onChange={x => up(s => { s.display.audio.sleepMin = x; })} />
      <Toggle label="Keep playing on the quiet screen" hint="Off: the radio plays only while aircraft are shown" checked={a.keepOnIdle} onChange={x => up(s => { s.display.audio.keepOnIdle = x; })} />
      <Toggle label="Quieter at night" hint="Half volume while night dimming is on" checked={a.nightQuieter} onChange={x => up(s => { s.display.audio.nightQuieter = x; })} />
      <Toggle label="Show the ATC mark on screen" hint="A small mark with a level meter that lights up only when someone transmits" checked={a.indicator} onChange={x => up(s => { s.display.audio.indicator = x; })} />
      <div className="row">
        <button type="button" className="btn quiet" onClick={() => getRadio().setMuted(!getRadio().isMuted())}>Mute / unmute</button>
        {v.reason === 'verify' && <a className="btn" href="https://d.liveatc.net/opkc" target="_blank" rel="noreferrer">Open the feed to verify</a>}
        <a className="btn quiet" href={LIVEATC_PLAYER} target="_blank" rel="noreferrer">Open LiveATC's own player</a>
      </div>
    </>
  );
}

// ---------- the sheet ----------

const NAV: [string, string][] = [
  ['where', 'Location'], ['layout', 'Layout'], ['content', 'Content'], ['metrics', 'Metrics'], ['units', 'Units & time'],
  ['rotation', 'Rotation'], ['look', 'Appearance'], ['screen', 'Screen care'], ['idle', 'Quiet screen'], ['radio', 'Radio'], ['presets', 'Presets'],
];

export function SettingsSheet() {
  const draft = useStore(s => s.draft);
  const settings = useStore(s => s.settings);
  const presets = useStore(s => s.presets);
  const set = useStore(s => s.set);
  const apply = useStore(s => s.apply);
  const [presetName, setPresetName] = useState('');
  const [geoMsg, setGeoMsg] = useState<string | null>(null);
  const dirty = useMemo(() => JSON.stringify(draft) !== JSON.stringify(settings), [draft, settings]);
  if (!draft) return null;

  const up = (fn: (s: S) => void) => { const c = structuredClone(draft); fn(c); set({ draft: c }); };
  const t = draft.tracking, d = draft.display;
  const close = () => set({ settingsOpen: false, draft: null });
  const commit = () => { apply(draft); set({ settingsOpen: false }); };

  const useDevice = () => {
    if (!navigator.geolocation) { setGeoMsg('This browser cannot share its location'); return; }
    setGeoMsg('Finding this device…');
    navigator.geolocation.getCurrentPosition(
      p => {
        setGeoMsg(`Located to within ${Math.round(p.coords.accuracy)} m`);
        up(s => {
          const place = { lat: +p.coords.latitude.toFixed(5), lon: +p.coords.longitude.toFixed(5), label: 'This device', source: 'device' as const };
          s.tracking.viewer = place;
          if (s.tracking.mode === 'nearby') s.tracking.centre = { ...place };
        });
      },
      e => setGeoMsg(e.code === 1 ? 'Location permission was declined' : 'Location unavailable'),
      { enableHighAccuracy: true, timeout: 15000 },
    );
  };

  const metricsAll: MetricKey[] = ['altitude', 'speed', 'vspeed', 'track', 'distance', 'direction', 'elevation', 'eta', 'remaining'];

  return (
    <div className="sheet-wrap" role="dialog" aria-modal="true" aria-label="Settings">
      <div className="sheet">
        <header className="sheet-head">
          <h2>Settings</h2>
          <p className="preview-note">{dirty ? 'Previewing changes behind this panel' : 'No changes'}</p>
        </header>
        <nav className="sheet-nav" aria-label="Settings sections">
          {NAV.map(([id, l]) => <a key={id} href={`#s-${id}`} onClick={e => { e.preventDefault(); document.getElementById(`s-${id}`)?.scrollIntoView({ behavior: 'smooth', block: 'start' }); }}>{l}</a>)}
        </nav>
        <div className="sheet-body">
          <Section id="where" title="Location">
            <Seg label="Watch" value={t.mode} options={[['nearby', 'Nearby'], ['airport', 'Airport']]} onChange={v => up(s => {
              s.tracking.mode = v;
              if (v === 'nearby' && s.tracking.viewer) s.tracking.centre = { ...s.tracking.viewer };
              if (v === 'airport' && s.tracking.airport?.lat != null) s.tracking.centre = { lat: s.tracking.airport.lat, lon: s.tracking.airport.lon!, label: s.tracking.airport.name ?? 'Airport', source: 'airport' };
            })} />
            {t.mode === 'airport' && (
              <div className="field">
                <p className="cur">{t.airport ? <>Centred on <b>{t.airport.name}</b> {t.airport.iata && `(${t.airport.iata})`}</> : 'Choose an airport'}</p>
                <AirportSearch placeholder="Airport name, IATA or ICAO" onPick={a => up(s => {
                  s.tracking.airport = a;
                  if (a.lat != null && a.lon != null) s.tracking.centre = { lat: a.lat, lon: a.lon, label: a.name ?? a.iata ?? 'Airport', source: 'airport' };
                })} />
              </div>
            )}
            <MapPicker lat={t.centre.lat} lon={t.centre.lon} radiusKm={t.radiusKm} viewer={t.viewer}
              onPick={(lat, lon) => up(s => {
                s.tracking.centre = { lat: +lat.toFixed(5), lon: +lon.toFixed(5), label: 'Map pin', source: 'pin' };
                if (s.tracking.mode === 'nearby') s.tracking.viewer = { ...s.tracking.centre, label: 'You' };
                if (s.tracking.mode === 'airport') s.tracking.airport = null;
              })} />
            <p className="hint">{t.mode === 'nearby' ? 'Tap the map or drag the pin to where you are.' : 'The circle is centred on the airport; tap the map to move it instead.'} {t.centre.lat.toFixed(4)}, {t.centre.lon.toFixed(4)}</p>
            <div className="row">
              <button type="button" className="btn" onClick={useDevice}>Use this device's location</button>
              {geoMsg && <span className="hint">{geoMsg}</span>}
            </div>
            <Range label="Radius" value={t.radiusKm} min={1} max={80} step={1} onChange={v => up(s => { s.tracking.radiusKm = v; })} fmt={v => `${v} km`} />
            <Toggle label="Early warning" hint="Also show aircraft about to cross into the circle, up to two minutes ahead" checked={t.earlyWarning} onChange={v => up(s => { s.tracking.earlyWarning = v; })} />
            <Toggle label="Measure distances from where I am" hint={t.viewer ? `Your location: ${t.viewer.label}` : 'Off: distances are measured from the centre of the circle'} checked={!!t.viewer}
              onChange={v => up(s => { s.tracking.viewer = v ? { ...s.tracking.centre, label: 'You' } : null; })} />

            <h4>Anchor airport</h4>
            <p className="cur">{t.anchor ? <>Routes to and from <b>{t.anchor.city ?? t.anchor.name}</b> read as “Arriving from…” or “Departing to…”</> : 'No anchor airport'}</p>
            <div className="row">
              <AirportSearch placeholder="Set anchor airport" onPick={a => up(s => { s.tracking.anchor = a; })} />
              {t.anchor && <button type="button" className="btn quiet" onClick={() => up(s => { s.tracking.anchor = null; })}>Clear</button>}
            </div>

            <h4>Follow a flight</h4>
            <p className="hint">A followed flight comes first, even outside the circle. Up to five.</p>
            <FollowSearch disabled={t.pins.length >= 5} onAdd={p => up(s => { if (!s.tracking.pins.some(x => x.kind === p.kind && x.query === p.query)) s.tracking.pins.push(p); })} />
            {t.pins.length > 0 && (
              <ul className="pins">
                {t.pins.map(p => (
                  <li key={p.kind + p.query}><span>{p.label}</span><button type="button" className="btn quiet" onClick={() => up(s => { s.tracking.pins = s.tracking.pins.filter(x => !(x.kind === p.kind && x.query === p.query)); })}>Remove</button></li>
                ))}
              </ul>
            )}
            <Seg label="After a followed flight lands" value={t.afterLanding.mode} options={[['return', 'Return to local traffic'], ['keep', 'Keep it pinned']]} onChange={v => up(s => { s.tracking.afterLanding.mode = v; })} />
            {t.afterLanding.mode === 'return' && <Range label="Return after" value={t.afterLanding.delayMin} min={0} max={60} step={5} onChange={v => up(s => { s.tracking.afterLanding.delayMin = v; })} fmt={v => (v ? `${v} min` : 'Right away')} />}
            <Seg label="Show first" value={t.preference} options={[['priority', 'Overhead & approaching'], ['nearest', 'Nearest'], ['airport-activity', 'Takeoffs & landings']]} onChange={v => up(s => { s.tracking.preference = v; })} />
          </Section>

          <Section id="layout" title="Layout">
            <Seg label="Layout" value={d.layout} options={[['classic', 'Classic'], ['technical', 'Technical'], ['journey', 'Journey'], ['retro', 'Retro LED'], ['strips', 'Flight strips']]} onChange={v => up(s => { s.display.layout = v; })}
              hint={{ classic: 'Logo, route and aircraft. Nothing else.', technical: 'Classic plus live altitude, speed and other readouts.', journey: 'Progress, takeoff time, arrival estimate and time remaining.', retro: 'Classic, set in dot-matrix lettering.', strips: 'The featured flight with the next aircraft in a tray on the right.' }[d.layout]} />
            <Seg label="Orientation" value={d.viewing.orientation} options={[['auto', 'Follow the screen'], ['landscape', 'Landscape'], ['portrait', 'Portrait']]} onChange={v => up(s => { s.display.viewing.orientation = v; })} />
          </Section>

          <Section id="content" title="Content">
            <Seg label="Title" value={d.title} options={[['airline', 'Airline name'], ['flight', 'Flight number'], ['callsign', 'Callsign'], ['reg', 'Registration']]} onChange={v => up(s => { s.display.title = v; })} />
            <Seg label="Flight identifier" value={d.flightId} options={[['iata', 'IATA flight number (FZ336)'], ['icao', 'ICAO callsign (FDB336)']]} onChange={v => up(s => { s.display.flightId = v; })} />
            <Seg label="Logo" value={d.logo} options={[['large', 'Large'], ['medium', 'Medium'], ['small', 'Small'], ['hidden', 'Hidden']]} onChange={v => up(s => { s.display.logo = v; })} />
            <Seg label="Airport codes" value={d.route.codes} options={[['iata', 'IATA (KHI)'], ['icao', 'ICAO (OPKC)']]} onChange={v => up(s => { s.display.route.codes = v; })} />
            <Toggle label="City names" checked={d.route.cities} onChange={v => up(s => { s.display.route.cities = v; })} />
            <Toggle label="Full airport names" hint="Replaces city names" checked={d.route.airportNames} onChange={v => up(s => { s.display.route.airportNames = v; })} />
            <Toggle label="Countries" checked={d.route.countries} onChange={v => up(s => { s.display.route.countries = v; })} />
            <Toggle label="Country flags" checked={d.route.flags} onChange={v => up(s => { s.display.route.flags = v; })} />
            <Toggle label="Anchor airport wording" hint="“Arriving from Dubai” instead of city names" checked={d.route.anchorWording} onChange={v => up(s => { s.display.route.anchorWording = v; })} />
            <Seg label="Aircraft" value={d.aircraft} options={[['model', 'Full model'], ['code', 'Type code'], ['reg', 'Registration'], ['hidden', 'Hidden']]} onChange={v => up(s => { s.display.aircraft = v; })} />
            <Toggle label="Flight activity" hint="“Final approach, runway 07R”, “Climbing”. Hidden when the evidence is thin." checked={d.status} onChange={v => up(s => { s.display.status = v; })} />
            <Toggle label="Aircraft photo" hint="From JetPhotos, with the photographer's credit" checked={d.photo} onChange={v => up(s => { s.display.photo = v; })} />
          </Section>

          <Section id="metrics" title="Metrics">
            <p className="hint">Shown in the Technical layout. Up to four, in this order.</p>
            <ol className="slots">
              {d.metrics.slots.map((k, i) => (
                <li key={k}>
                  <span>{METRIC_LABEL[k]}</span>
                  <span className="slot-btns">
                    <button type="button" className="btn quiet" disabled={i === 0} onClick={() => up(s => { const a = s.display.metrics.slots; [a[i - 1], a[i]] = [a[i], a[i - 1]]; })} aria-label={`Move ${METRIC_LABEL[k]} up`}>Up</button>
                    <button type="button" className="btn quiet" onClick={() => up(s => { s.display.metrics.slots.splice(i, 1); })}>Remove</button>
                  </span>
                </li>
              ))}
            </ol>
            {d.metrics.slots.length < 4 && (
              <div className="seg-row wrap">
                {metricsAll.filter(k => !d.metrics.slots.includes(k)).map(k => <button key={k} type="button" onClick={() => up(s => { s.display.metrics.slots.push(k); })}>Add {METRIC_LABEL[k].toLowerCase()}</button>)}
              </div>
            )}
            <Toggle label="Adapt to what the flight is doing" hint="Altitude and climb after takeoff; landing time and ground speed after touchdown" checked={d.metrics.adaptive} onChange={v => up(s => { s.display.metrics.adaptive = v; })} />
          </Section>

          <Section id="units" title="Units & time">
            <Seg label="Ground speed" value={d.units.speed} options={[['kt', 'Knots'], ['kmh', 'km/h'], ['mph', 'mph']]} onChange={v => up(s => { s.display.units.speed = v; })} />
            <Seg label="Altitude" value={d.units.altitude} options={[['ft', 'Feet'], ['m', 'Metres']]} onChange={v => up(s => { s.display.units.altitude = v; })} />
            <Seg label="Vertical speed" value={d.units.vspeed} options={[['fpm', 'ft/min'], ['ms', 'm/s']]} onChange={v => up(s => { s.display.units.vspeed = v; })} />
            <Seg label="Distance" value={d.units.distance} options={[['km', 'Kilometres'], ['nm', 'Nautical miles'], ['mi', 'Miles']]} onChange={v => up(s => { s.display.units.distance = v; })} />
            <Seg label="Direction" value={d.units.direction} options={[['cardinal', 'Compass (NE)'], ['degrees', 'Degrees (045°)']]} onChange={v => up(s => { s.display.units.direction = v; })} />
            <Toggle label="Flight times" hint="Took off, landed, estimated landing, delay" checked={d.timing.show} onChange={v => up(s => { s.display.timing.show = v; })} />
            <Toggle label="Progress bar" checked={d.timing.progress} onChange={v => up(s => { s.display.timing.progress = v; })} />
            <Seg label="Clock" value={d.timing.clock} options={[['24', '24-hour'], ['12', '12-hour']]} onChange={v => up(s => { s.display.timing.clock = v; })} />
            <Seg label="Time zone" value={d.timing.zone} options={[['device', 'This device'], ['airport', 'Airport local'], ['utc', 'UTC']]} onChange={v => up(s => { s.display.timing.zone = v; })} />
          </Section>

          <Section id="rotation" title="Rotation">
            <Seg label="Each aircraft stays for" value={[2, 3, 5, 8, 10, 15, 20, 30].includes(d.rotation.seconds) ? d.rotation.seconds : -1}
              options={[[2, '2 s'], [3, '3 s'], [5, '5 s'], [8, '8 s'], [10, '10 s'], [15, '15 s'], [20, '20 s'], [30, '30 s'], [-1, 'Custom']]}
              onChange={v => up(s => { s.display.rotation.seconds = v === -1 ? 45 : v; })} />
            {![2, 3, 5, 8, 10, 15, 20, 30].includes(d.rotation.seconds) && <Range label="Custom" value={d.rotation.seconds} min={2} max={120} step={1} onChange={v => up(s => { s.display.rotation.seconds = v; })} fmt={v => `${v} s`} />}
            <Seg label="Change" value={d.rotation.transition} options={[['fade', 'Fade'], ['slide', 'Slide'], ['instant', 'Instant']]} onChange={v => up(s => { s.display.rotation.transition = v; })} />
            <Range label="Aircraft per round" value={d.rotation.max} min={1} max={5} step={1} onChange={v => up(s => { s.display.rotation.max = v; })} fmt={v => String(v)} />
            <Seg label="When more aircraft qualify" value={d.rotation.overflow} options={[['count', 'Count'], ['indicator', 'Subtle mark'], ['message', 'Short message'], ['none', 'Nothing']]} onChange={v => up(s => { s.display.rotation.overflow = v; })} />
          </Section>

          <Section id="look" title="Appearance">
            <Seg label="Theme" value={d.appearance.theme} options={[['classic', 'Classic black'], ['airline', 'Airline colours'], ['midnight', 'Midnight'], ['amber', 'Amber'], ['custom', 'Custom']]} onChange={v => up(s => { s.display.appearance.theme = v; })} />
            {d.appearance.theme === 'custom' && <label className="field color"><span>Accent</span><input type="color" value={d.appearance.custom} onChange={e => up(s => { s.display.appearance.custom = e.target.value; })} /></label>}
            <Seg label="Typeface" value={d.appearance.font} options={[['hyperlegible', 'Atkinson Hyperlegible'], ['mono', 'Hyperlegible Mono']]} onChange={v => up(s => { s.display.appearance.font = v; })} />
            <Range label="Weight" value={d.appearance.weight} min={400} max={800} step={20} onChange={v => up(s => { s.display.appearance.weight = v; })} fmt={v => String(v)} />
            <Range label="Size" value={d.appearance.scale} min={0.7} max={1.3} step={0.05} onChange={v => up(s => { s.display.appearance.scale = v; })} fmt={v => `${Math.round(v * 100)}%`} />
            <Range label="Letter spacing" value={d.appearance.spacing} min={-0.03} max={0.08} step={0.01} onChange={v => up(s => { s.display.appearance.spacing = +v.toFixed(2); })} fmt={v => (v === 0 ? 'Normal' : `${v > 0 ? '+' : ''}${v.toFixed(2)} em`)} />
            <Seg label="Density" value={d.appearance.density} options={[['minimal', 'Minimal'], ['standard', 'Standard'], ['detailed', 'Detailed']]} onChange={v => up(s => { s.display.appearance.density = v; })} />
            <Seg label="Viewing distance" value={d.viewing.distance} options={[['desk', 'Desk'], ['room', 'Room'], ['lounge', 'Lounge']]} onChange={v => up(s => { s.display.viewing.distance = v; })} />
            <Toggle label="Reduce motion" hint="Changes happen instantly" checked={d.motion.reduced} onChange={v => up(s => { s.display.motion.reduced = v; })} />
            <Toggle label="Lightweight mode" hint="For older tablets: no photos, simpler rendering" checked={d.motion.lightweight} onChange={v => up(s => { s.display.motion.lightweight = v; })} />
          </Section>

          <Section id="screen" title="Screen care">
            <Range label="Brightness" value={d.screen.brightness} min={0.2} max={1} step={0.05} onChange={v => up(s => { s.display.screen.brightness = v; })} fmt={v => `${Math.round(v * 100)}%`} />
            <Toggle label="Dim at night" checked={d.screen.nightDim.on} onChange={v => up(s => { s.display.screen.nightDim.on = v; })} />
            {d.screen.nightDim.on && <>
              <TimeRange from={d.screen.nightDim.from} to={d.screen.nightDim.to} onChange={(f, to) => up(s => { s.display.screen.nightDim.from = f; s.display.screen.nightDim.to = to; })} />
              <Range label="Night brightness" value={d.screen.nightDim.level} min={0.2} max={0.9} step={0.05} onChange={v => up(s => { s.display.screen.nightDim.level = v; })} fmt={v => `${Math.round(v * 100)}%`} />
            </>}
            <Toggle label="Sleep on a schedule" hint="The screen goes dark; a tap wakes it for two minutes" checked={d.screen.sleep.on} onChange={v => up(s => { s.display.screen.sleep.on = v; })} />
            {d.screen.sleep.on && <TimeRange from={d.screen.sleep.from} to={d.screen.sleep.to} onChange={(f, to) => up(s => { s.display.screen.sleep.from = f; s.display.screen.sleep.to = to; })} />}
            <Toggle label="Pixel shifting" hint="Moves everything a few pixels every three minutes" checked={d.screen.pixelShift} onChange={v => up(s => { s.display.screen.pixelShift = v; })} />
            <Toggle label="Keep the screen awake" hint={'wakeLock' in navigator ? undefined : 'Not supported by this browser'} checked={d.screen.keepAwake} onChange={v => up(s => { s.display.screen.keepAwake = v; })} />
          </Section>

          <Section id="idle" title="Quiet screen">
            <p className="hint">Shown when no aircraft are in the circle, and when live data is unavailable.</p>
            <Seg label="Show" value={d.idle.content} options={[['clock', 'Clock'], ['weather', 'Clock & weather'], ['arrivals', 'Arrivals'], ['departures', 'Departures'], ['combined', 'All of these']]} onChange={v => up(s => { s.display.idle.content = v; })} />
            <Seg label="Flights listed" value={d.idle.count} options={[[2, 'Two'], [3, 'Three']]} onChange={v => up(s => { s.display.idle.count = v; })} />
            <Toggle label="Date" checked={d.idle.date} onChange={v => up(s => { s.display.idle.date = v; })} />
            <Toggle label="Alternate arrivals and departures" checked={d.idle.alternate} onChange={v => up(s => { s.display.idle.alternate = v; })} />
          </Section>

          <Section id="radio" title="Karachi ATC radio">
            <RadioSettings d={d} up={up} />
          </Section>

          <Section id="presets" title="Presets">
            <p className="hint">Saved on this device. Loading a preset previews it until you apply.</p>
            <div className="row">
              <input type="text" value={presetName} maxLength={40} placeholder="Preset name" onChange={e => setPresetName(e.target.value)} aria-label="Preset name" />
              <button type="button" className="btn" disabled={!presetName.trim()} onClick={() => { void savePresets([...presets.filter(p => p.name !== presetName.trim()), { name: presetName.trim(), settings: draft, savedAt: Date.now() }]); setPresetName(''); }}>Save current</button>
            </div>
            {presets.length > 0 && (
              <ul className="pins">
                {presets.map(p => (
                  <li key={p.name}><span>{p.name}</span>
                    <span><button type="button" className="btn quiet" onClick={() => set({ draft: structuredClone(p.settings) })}>Load</button>
                      <button type="button" className="btn quiet" onClick={() => void savePresets(presets.filter(x => x.name !== p.name))}>Delete</button></span>
                  </li>
                ))}
              </ul>
            )}
            <button type="button" className="btn quiet" onClick={() => set({ draft: structuredClone({ ...DEFAULT_SETTINGS, tracking: draft.tracking }) })}>Reset display settings to defaults</button>
          </Section>
        </div>
        <footer className="sheet-foot">
          <button type="button" className="btn quiet" onClick={close}>Cancel</button>
          <button type="button" className="btn primary" onClick={commit} disabled={!dirty}>Apply</button>
        </footer>
      </div>
    </div>
  );
}
