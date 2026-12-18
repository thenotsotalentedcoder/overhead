// Settings: a device "service menu". One section at a time (no long scroll, nothing overlapping), sections on the
// left, the live LED panel previewing every change to the right until Apply.
import { isNative, locate, locateMessage, openLiveAtcCheck, searchFlights } from '../platform';
import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { useStore, savePresets } from '../state';
import { DEFAULT_SETTINGS } from '../../shared/defaults';
import type { AirportRef, FollowPin, MetricKey, Settings as S } from '../../shared/types';
import { MapPicker } from './MapPicker';
import { METRIC_LABEL } from '../format';
import { searchAirports } from '../airports';
import { useRadio, getRadio, FEED_LABEL, FEED_DETAIL, LIVEATC_PLAYER } from '../radio';
import { radioLabel } from '../radioLabel';

// ---------- primitives ----------

function Field({ label, hint, children }: { label: string; hint?: ReactNode; children: ReactNode }) {
  return (
    <div className="f">
      <div className="f-label">{label}</div>
      <div className="f-body">{children}</div>
      {hint && <p className="f-hint">{hint}</p>}
    </div>
  );
}

function Choice<T extends string | number>({ label, value, options, onChange, hint }: { label: string; value: T; options: [T, string][]; onChange: (v: T) => void; hint?: ReactNode }) {
  return (
    <Field label={label} hint={hint}>
      <div className="choices" role="radiogroup" aria-label={label}>
        {options.map(([v, l]) => (
          <button key={String(v)} type="button" role="radio" aria-checked={value === v} className={value === v ? 'on' : ''} onClick={() => onChange(v)}>{l}</button>
        ))}
      </div>
    </Field>
  );
}

function OnOff({ label, checked, onChange, hint, disabled }: { label: string; checked: boolean; onChange: (v: boolean) => void; hint?: ReactNode; disabled?: boolean }) {
  return (
    <Choice label={label} hint={hint} value={checked ? 1 : 0} options={disabled ? [[0, 'Off']] : [[1, 'On'], [0, 'Off']]} onChange={v => onChange(v === 1)} />
  );
}

function Range({ label, value, min, max, step, onChange, fmt, hint }: { label: string; value: number; min: number; max: number; step: number; onChange: (v: number) => void; fmt: (v: number) => string; hint?: ReactNode }) {
  const cells = 24, lit = Math.round(((value - min) / (max - min)) * cells);
  return (
    <Field label={label} hint={hint}>
      <div className="range">
        <div className="range-bar" aria-hidden="true">{Array.from({ length: cells }, (_, i) => <i key={i} className={i < lit ? 'on' : ''} />)}</div>
        <input type="range" min={min} max={max} step={step} value={value} onChange={e => onChange(Number(e.target.value))} aria-label={label} />
        <output>{fmt(value)}</output>
      </div>
    </Field>
  );
}

function TimeRange({ from, to, onChange }: { from: string; to: string; onChange: (f: string, t: string) => void }) {
  return (
    <div className="timerange">
      <label>From <input type="time" value={from} onChange={e => onChange(e.target.value, to)} /></label>
      <label>to <input type="time" value={to} onChange={e => onChange(from, e.target.value)} /></label>
    </div>
  );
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
      <input type="search" value={q} placeholder={placeholder} onChange={e => setQ(e.target.value)} aria-label={placeholder} spellCheck={false} />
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
    searchFlights(dq.trim())
      .then(r => { if (live) setRes(r); }).catch(() => { if (live) { setErr(true); setRes(null); } });
    return () => { live = false; };
  }, [dq]);
  return (
    <div className="search">
      <input type="search" value={q} disabled={disabled} placeholder="Flight number, callsign or registration" onChange={e => setQ(e.target.value)} aria-label="Search flights" spellCheck={false} />
      {err && <p className="f-hint">Search is unavailable right now</p>}
      {res && res.length === 0 && <p className="f-hint">No matching flights or aircraft</p>}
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

function RadioSection({ d, up }: { d: S['display']; up: (fn: (s: S) => void) => void }) {
  const v = useRadio();
  const a = d.audio;
  const status = !a.on ? 'Off'
    : v.state === 'off' ? 'Paused: quiet screen, or the screen is asleep'
      : v.state === 'needs-tap' ? 'Tap anywhere on the screen to start the sound'
        : v.state === 'live' ? `Playing live${v.meter ? (v.transmitting ? ' · someone is talking' : v.quietFor != null && v.quietFor >= 60 ? ` · quiet for ${Math.floor(v.quietFor / 60)} min` : ' · quiet channel') : ''}${v.muted ? ' · muted' : ''}`
          : v.state === 'buffering' ? 'Connected · waiting for audio from Karachi'
            : v.state === 'connecting' || v.state === 'reconnecting' ? 'Connecting… this feed can take a few seconds'
              : radioLabel(v);
  return (
    <>
      <OnOff label="Karachi air traffic control" checked={a.on} onChange={on => up(s => { s.display.audio.on = on; })}
        hint={<>{FEED_LABEL} · {FEED_DETAIL}. Silence for minutes at a time is normal.</>} />
      <div className="status-line" aria-live="polite">{status}{a.on && v.sleepAt ? ` · stops at ${new Date(v.sleepAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}` : ''}</div>
      <Range label="Volume" value={a.volume} min={0} max={1} step={0.05} onChange={x => up(s => { s.display.audio.volume = x; })} fmt={x => `${Math.round(x * 100)}%`} />
      <Choice label="Sleep timer" value={a.sleepMin} options={[[0, 'Off'], [30, '30 min'], [60, '1 hour'], [120, '2 hours']]} onChange={x => up(s => { s.display.audio.sleepMin = x; })} />
      <OnOff label="Keep playing on the clock screen" hint="Off: the radio plays only while aircraft are shown" checked={a.keepOnIdle} onChange={x => up(s => { s.display.audio.keepOnIdle = x; })} />
      <OnOff label="Quieter at night" hint="Half volume while night dimming is on" checked={a.nightQuieter} onChange={x => up(s => { s.display.audio.nightQuieter = x; })} />
      <OnOff label="ATC mark on screen" hint="A small trace that moves only with real transmissions" checked={a.indicator} onChange={x => up(s => { s.display.audio.indicator = x; })} />
      <div className="row">
        <button type="button" className="key" onClick={() => getRadio().setMuted(!getRadio().isMuted())}>{v.muted ? 'Unmute' : 'Mute'}</button>
        {v.reason === 'verify' && (isNative
          ? <button type="button" className="key" onClick={() => void openLiveAtcCheck('https://d.liveatc.net/opkc').then(() => getRadio().retryNow())}>Verify with LiveATC</button>
          : <a className="key" href="https://d.liveatc.net/opkc" target="_blank" rel="noreferrer">Open the feed to verify</a>)}
        <a className="key quiet" href={LIVEATC_PLAYER} target="_blank" rel="noreferrer">LiveATC player</a>
      </div>
    </>
  );
}

// ---------- the menu ----------

const SECTIONS = [
  ['place', 'Location'], ['flights', 'Flights'], ['layout', 'Layout'], ['show', 'Show'], ['readouts', 'Readouts'],
  ['time', 'Time'], ['rotation', 'Rotation'], ['panel', 'Panel'], ['care', 'Screen care'], ['clock', 'Clock screen'],
  ['radio', 'ATC radio'], ['presets', 'Presets'],
] as const;
type SectionId = typeof SECTIONS[number][0];

export function SettingsSheet() {
  const draft = useStore(s => s.draft);
  const settings = useStore(s => s.settings);
  const presets = useStore(s => s.presets);
  const set = useStore(s => s.set);
  const apply = useStore(s => s.apply);
  const [tab, setTab] = useState<SectionId>('place');
  const [presetName, setPresetName] = useState('');
  const [geoMsg, setGeoMsg] = useState<string | null>(null);
  const dirty = useMemo(() => JSON.stringify(draft) !== JSON.stringify(settings), [draft, settings]);
  // phones in landscape: Settings covers the screen (no live preview beside it)
  const fullScreen = typeof matchMedia !== 'undefined' && matchMedia('(max-height: 559px) and (min-aspect-ratio: 1/1)').matches;

  // phones: once the keyboard has opened (the page shrinks above it), bring the field being typed into into view
  useEffect(() => {
    const onFocus = (e: FocusEvent) => {
      const el = e.target as HTMLElement;
      if (el?.matches?.('input[type="text"], input[type="search"]')) setTimeout(() => el.scrollIntoView({ block: 'start', behavior: 'smooth' }), 350);
    };
    document.addEventListener('focusin', onFocus);
    return () => document.removeEventListener('focusin', onFocus);
  }, []);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') set({ settingsOpen: false, draft: null }); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [set]);

  if (!draft) return null;
  const up = (fn: (s: S) => void) => { const c = structuredClone(draft); fn(c); set({ draft: c }); };
  const t = draft.tracking, d = draft.display;
  const close = () => set({ settingsOpen: false, draft: null });
  const commit = () => { apply(draft); set({ settingsOpen: false }); };

  const useDevice = () => {
    setGeoMsg(isNative ? 'Finding this phone…' : 'Finding this device…');
    locate({ ask: true }).then(p => {
      setGeoMsg(`Found, to within ${Math.round(p.accuracy)} m`);
      up(s => {
        const place = { lat: +p.lat.toFixed(5), lon: +p.lon.toFixed(5), label: isNative ? 'This phone' : 'This device', source: 'device' as const };
        s.tracking.viewer = place;
        if (s.tracking.mode === 'nearby') s.tracking.centre = { ...place };
      });
    }, e => setGeoMsg(locateMessage(e)));
  };
  const metricsAll: MetricKey[] = ['altitude', 'speed', 'vspeed', 'track', 'distance', 'direction', 'elevation', 'eta', 'remaining'];
  const SEC = [2, 3, 5, 8, 10, 15, 20, 30];

  const body: Record<SectionId, ReactNode> = {
    place: (
      <>
        <Choice label="Watch" value={t.mode} options={[['nearby', 'Around a point'], ['airport', 'An airport']]} onChange={v => up(s => {
          s.tracking.mode = v;
          if (v === 'nearby' && s.tracking.viewer) s.tracking.centre = { ...s.tracking.viewer };
          if (v === 'airport' && s.tracking.airport?.lat != null) s.tracking.centre = { lat: s.tracking.airport.lat, lon: s.tracking.airport.lon!, label: s.tracking.airport.name ?? 'Airport', source: 'airport' };
        })} />
        {t.mode === 'airport' && (
          <Field label="Airport" hint={t.airport ? <>Centred on {t.airport.name}{t.airport.iata ? ` (${t.airport.iata})` : ''}</> : 'Search by name, IATA or ICAO code'}>
            <AirportSearch placeholder="Karachi, KHI or OPKC" onPick={a => up(s => {
              s.tracking.airport = a;
              s.tracking.anchor = a; // "Arriving from…" / "Departing to…" now read from this airport
              if (a.lat != null && a.lon != null) s.tracking.centre = { lat: a.lat, lon: a.lon, label: a.name ?? a.iata ?? 'Airport', source: 'airport' };
            })} />
          </Field>
        )}
        <Field label="Map" hint={<>{t.mode === 'nearby' ? 'Tap the map or drag the pin to where you are.' : 'Tap the map to move the circle away from the airport.'} <span className="mono">{t.centre.lat.toFixed(4)}, {t.centre.lon.toFixed(4)}</span></>}>
          <MapPicker lat={t.centre.lat} lon={t.centre.lon} radiusKm={t.radiusKm} viewer={t.viewer}
            onPick={(lat, lon) => up(s => {
              s.tracking.centre = { lat: +lat.toFixed(5), lon: +lon.toFixed(5), label: 'Map pin', source: 'pin' };
              if (s.tracking.mode === 'nearby') s.tracking.viewer = { ...s.tracking.centre, label: 'You' };
              if (s.tracking.mode === 'airport') s.tracking.airport = null;
            })} />
          <div className="row">
            <button type="button" className="key" onClick={useDevice}>{isNative ? 'Use this phone’s location' : 'Use this device’s location'}</button>
            {geoMsg && <span className="f-hint inline">{geoMsg}</span>}
          </div>
        </Field>
        <Range label="Radius" value={t.radiusKm} min={1} max={80} step={1} onChange={v => up(s => { s.tracking.radiusKm = v; })} fmt={v => `${v} km`} />
        <OnOff label="Early warning" hint="Also show aircraft about to cross into the circle, up to two minutes ahead" checked={t.earlyWarning} onChange={v => up(s => { s.tracking.earlyWarning = v; })} />
        <OnOff label="Distances from where I am" hint={t.viewer ? 'Measured from your pin' : 'Off: measured from the centre of the circle'} checked={!!t.viewer}
          onChange={v => up(s => { s.tracking.viewer = v ? { ...s.tracking.centre, label: 'You' } : null; })} />
      </>
    ),
    flights: (
      <>
        <Field label="Anchor airport" hint={t.anchor ? <>Flights to and from {t.anchor.city ?? t.anchor.name} read “Arriving from…” and “Departing to…”</> : 'None'}>
          <div className="row">
            <AirportSearch placeholder="Set the anchor airport" onPick={a => up(s => { s.tracking.anchor = a; })} />
            {t.anchor && <button type="button" className="key quiet" onClick={() => up(s => { s.tracking.anchor = null; })}>Clear</button>}
          </div>
        </Field>
        <Field label="Follow a flight" hint="A followed flight comes first, even outside the circle. Up to five.">
          <FollowSearch disabled={t.pins.length >= 5} onAdd={p => up(s => { if (!s.tracking.pins.some(x => x.kind === p.kind && x.query === p.query)) s.tracking.pins.push(p); })} />
          {t.pins.length > 0 && (
            <ul className="list">
              {t.pins.map(p => (
                <li key={p.kind + p.query}><span>{p.label}</span><button type="button" className="key quiet" onClick={() => up(s => { s.tracking.pins = s.tracking.pins.filter(x => !(x.kind === p.kind && x.query === p.query)); })}>Remove</button></li>
              ))}
            </ul>
          )}
        </Field>
        <Choice label="After a followed flight lands" value={t.afterLanding.mode} options={[['return', 'Back to local traffic'], ['keep', 'Keep it pinned']]} onChange={v => up(s => { s.tracking.afterLanding.mode = v; })} />
        {t.afterLanding.mode === 'return' && <Range label="Back after" value={t.afterLanding.delayMin} min={0} max={60} step={5} onChange={v => up(s => { s.tracking.afterLanding.delayMin = v; })} fmt={v => (v ? `${v} min` : 'Right away')} />}
        <Choice label="Show first" value={t.preference} options={[['priority', 'Overhead & approaching'], ['nearest', 'Nearest'], ['airport-activity', 'Takeoffs & landings']]} onChange={v => up(s => { s.tracking.preference = v; })} />
      </>
    ),
    layout: (
      <>
        <Choice label="Layout" value={d.layout} options={[['classic', 'Classic'], ['technical', 'Technical'], ['journey', 'Journey'], ['board', 'Flight strips']]} onChange={v => up(s => { s.display.layout = v; })}
          hint={{ classic: 'Logo, route and aircraft. Nothing else.', technical: 'Classic plus live altitude, speed and other readouts.', journey: 'Progress bar, takeoff time, landing estimate and time remaining.', board: 'The featured flight, with the next aircraft on a rack of ATC flight progress strips.' }[d.layout]} />
        <Choice label="Orientation" value={d.viewing.orientation} options={[['auto', 'Follow the screen'], ['landscape', 'Landscape'], ['portrait', 'Portrait']]} onChange={v => up(s => { s.display.viewing.orientation = v; })} />
        <Choice label="Detail" value={d.appearance.density} options={[['minimal', 'Minimal'], ['standard', 'Standard'], ['detailed', 'Detailed']]} onChange={v => up(s => { s.display.appearance.density = v; })}
          hint={{ minimal: 'Flight and route only.', standard: 'Flight, route, places, aircraft and what it is doing.', detailed: 'Adds the registration.' }[d.appearance.density]} />
      </>
    ),
    show: (
      <>
        <Choice label="Title" value={d.title} options={[['airline', 'Airline'], ['flight', 'Flight number'], ['callsign', 'Callsign'], ['reg', 'Registration']]} onChange={v => up(s => { s.display.title = v; })} hint="With a logo on the panel, the airline name isn't printed again." />
        <Choice label="Flight number style" value={d.flightId} options={[['iata', 'IATA · FZ336'], ['icao', 'ICAO · FDB336']]} onChange={v => up(s => { s.display.flightId = v; })} />
        <Choice label="Logo" value={d.logo} options={[['large', 'Large'], ['medium', 'Medium'], ['small', 'Small'], ['hidden', 'Off']]} onChange={v => up(s => { s.display.logo = v; })} />
        <Choice label="Airport codes" value={d.route.codes} options={[['iata', 'IATA · KHI'], ['icao', 'ICAO · OPKC']]} onChange={v => up(s => { s.display.route.codes = v; })} />
        <Choice label="Under the codes" value={d.route.airportNames ? 'names' : d.route.cities ? 'cities' : 'none'} options={[['cities', 'Cities'], ['names', 'Airport names'], ['none', 'Nothing']]}
          onChange={v => up(s => { s.display.route.cities = v === 'cities'; s.display.route.airportNames = v === 'names'; })} />
        <OnOff label="Countries" checked={d.route.countries} onChange={v => up(s => { s.display.route.countries = v; })} />
        <OnOff label="Anchor wording" hint="“Arriving from Dubai” instead of city names" checked={d.route.anchorWording} onChange={v => up(s => { s.display.route.anchorWording = v; })} />
        <Choice label="Aircraft" value={d.aircraft} options={[['model', 'Full model'], ['code', 'Type code'], ['reg', 'Registration'], ['hidden', 'Off']]} onChange={v => up(s => { s.display.aircraft = v; })} />
        <OnOff label="What it's doing" hint="“Final approach, runway 25L”, “Climbing”. Shown only when the evidence is clear." checked={d.status} onChange={v => up(s => { s.display.status = v; })} />
      </>
    ),
    readouts: (
      <>
        <Field label="Technical readouts" hint="Up to four, in this order.">
          <ol className="list numbered">
            {d.metrics.slots.map((k, i) => (
              <li key={k}>
                <span>{METRIC_LABEL[k]}</span>
                <span className="row tight">
                  <button type="button" className="key quiet" disabled={i === 0} onClick={() => up(s => { const a = s.display.metrics.slots; [a[i - 1], a[i]] = [a[i], a[i - 1]]; })} aria-label={`Move ${METRIC_LABEL[k]} up`}>Up</button>
                  <button type="button" className="key quiet" onClick={() => up(s => { s.display.metrics.slots.splice(i, 1); })}>Remove</button>
                </span>
              </li>
            ))}
          </ol>
          {d.metrics.slots.length < 4 && (
            <div className="choices">
              {metricsAll.filter(k => !d.metrics.slots.includes(k)).map(k => <button key={k} type="button" onClick={() => up(s => { s.display.metrics.slots.push(k); })}>+ {METRIC_LABEL[k]}</button>)}
            </div>
          )}
        </Field>
        <OnOff label="Adapt to the flight" hint="Altitude and climb after takeoff; landing time and speed after touchdown" checked={d.metrics.adaptive} onChange={v => up(s => { s.display.metrics.adaptive = v; })} />
        <Choice label="Speed" value={d.units.speed} options={[['kt', 'Knots'], ['kmh', 'km/h'], ['mph', 'mph']]} onChange={v => up(s => { s.display.units.speed = v; })} />
        <Choice label="Altitude" value={d.units.altitude} options={[['ft', 'Feet'], ['m', 'Metres']]} onChange={v => up(s => { s.display.units.altitude = v; })} />
        <Choice label="Climb rate" value={d.units.vspeed} options={[['fpm', 'ft/min'], ['ms', 'm/s']]} onChange={v => up(s => { s.display.units.vspeed = v; })} />
        <Choice label="Distance" value={d.units.distance} options={[['km', 'km'], ['nm', 'Nautical miles'], ['mi', 'Miles']]} onChange={v => up(s => { s.display.units.distance = v; })} />
        <Choice label="Direction" value={d.units.direction} options={[['cardinal', 'Compass · NE'], ['degrees', 'Degrees · 045°']]} onChange={v => up(s => { s.display.units.direction = v; })} />
      </>
    ),
    time: (
      <>
        <OnOff label="Flight times" hint="Took off, landed and landing estimate (Journey layout)" checked={d.timing.show} onChange={v => up(s => { s.display.timing.show = v; })} />
        <OnOff label="Progress bar" checked={d.timing.progress} onChange={v => up(s => { s.display.timing.progress = v; })} />
        <Choice label="Clock" value={d.timing.clock} options={[['24', '24-hour'], ['12', '12-hour']]} onChange={v => up(s => { s.display.timing.clock = v; })} />
        <Choice label="Time zone" value={d.timing.zone} options={[['device', 'This device'], ['airport', 'Airport local'], ['utc', 'UTC']]} onChange={v => up(s => { s.display.timing.zone = v; })} />
      </>
    ),
    rotation: (
      <>
        <Choice label="Each aircraft stays" value={SEC.includes(d.rotation.seconds) ? d.rotation.seconds : -1}
          options={[...SEC.map(n => [n, `${n} s`] as [number, string]), [-1, 'Custom']]} onChange={v => up(s => { s.display.rotation.seconds = v === -1 ? 45 : v; })} />
        {!SEC.includes(d.rotation.seconds) && <Range label="Custom" value={d.rotation.seconds} min={2} max={120} step={1} onChange={v => up(s => { s.display.rotation.seconds = v; })} fmt={v => `${v} s`} />}
        <Choice label="Change" value={d.rotation.transition} options={[['fade', 'Dot dissolve'], ['slide', 'Column wipe'], ['instant', 'Instant']]} onChange={v => up(s => { s.display.rotation.transition = v; })} />
        <Range label="Aircraft per round" value={d.rotation.max} min={1} max={5} step={1} onChange={v => up(s => { s.display.rotation.max = v; })} fmt={v => String(v)} />
        <Choice label="When more qualify" value={d.rotation.overflow} options={[['count', 'Count'], ['indicator', 'A small mark'], ['message', 'Short message'], ['none', 'Nothing']]} onChange={v => up(s => { s.display.rotation.overflow = v; })} />
      </>
    ),
    panel: (
      <>
        <Choice label="Lettering colour" value={d.appearance.theme} options={[['amber', 'Amber'], ['white', 'Warm white'], ['green', 'Green'], ['red', 'Red'], ['colour', 'White + airline colour']]} onChange={v => up(s => { s.display.appearance.theme = v; })}
          hint="Amber is the classic airport-board look. Logos keep their own colours unless you choose otherwise below." />
        <Choice label="Logos" value={d.appearance.logoStyle} options={[['colour', 'Airline colours'], ['theme', 'Lettering colour']]} onChange={v => up(s => { s.display.appearance.logoStyle = v; })} />
        <OnOff label="Pixel-art logos" hint="Crisp retro pixels; off draws them smooth" checked={d.appearance.pixelLogos} onChange={v => up(s => { s.display.appearance.pixelLogos = v; })} />
        <Choice label="Viewing distance" value={d.viewing.distance} options={[['desk', 'Desk'], ['room', 'Room'], ['lounge', 'Across a lounge']]} onChange={v => up(s => { s.display.viewing.distance = v; })} />
        <OnOff label="Reduce motion" hint="Changes happen instantly; no moving trace" checked={d.motion.reduced} onChange={v => up(s => { s.display.motion.reduced = v; })} />
        <OnOff label="Lightweight mode" hint="For older tablets" checked={d.motion.lightweight} onChange={v => up(s => { s.display.motion.lightweight = v; })} />
      </>
    ),
    care: (
      <>
        <Range label="Brightness" value={d.screen.brightness} min={0.2} max={1} step={0.05} onChange={v => up(s => { s.display.screen.brightness = v; })} fmt={v => `${Math.round(v * 100)}%`} />
        <OnOff label="Dim at night" checked={d.screen.nightDim.on} onChange={v => up(s => { s.display.screen.nightDim.on = v; })} />
        {d.screen.nightDim.on && (
          <>
            <Field label="Night hours"><TimeRange from={d.screen.nightDim.from} to={d.screen.nightDim.to} onChange={(f, to) => up(s => { s.display.screen.nightDim.from = f; s.display.screen.nightDim.to = to; })} /></Field>
            <Range label="Night brightness" value={d.screen.nightDim.level} min={0.2} max={0.9} step={0.05} onChange={v => up(s => { s.display.screen.nightDim.level = v; })} fmt={v => `${Math.round(v * 100)}%`} />
          </>
        )}
        <OnOff label="Sleep on a schedule" hint="The panel goes dark; a tap wakes it for two minutes" checked={d.screen.sleep.on} onChange={v => up(s => { s.display.screen.sleep.on = v; })} />
        {d.screen.sleep.on && <Field label="Sleep hours"><TimeRange from={d.screen.sleep.from} to={d.screen.sleep.to} onChange={(f, to) => up(s => { s.display.screen.sleep.from = f; s.display.screen.sleep.to = to; })} /></Field>}
        <OnOff label="Pixel shift" hint="Everything moves a few pixels every three minutes, protecting OLED screens from burn-in" checked={d.screen.pixelShift} onChange={v => up(s => { s.display.screen.pixelShift = v; })} />
        <OnOff label="Keep the screen awake" hint={'wakeLock' in navigator ? undefined : 'Not supported by this browser'} checked={d.screen.keepAwake} onChange={v => up(s => { s.display.screen.keepAwake = v; })} />
      </>
    ),
    clock: (
      <>
        <Choice label="Show" value={d.idle.content} options={[['clock', 'Clock'], ['weather', 'Clock & weather'], ['arrivals', 'Arrivals'], ['departures', 'Departures'], ['combined', 'All of it']]} onChange={v => up(s => { s.display.idle.content = v; })}
          hint="Shown when no aircraft are in the circle, and when live data is unavailable." />
        <Choice label="Flights listed" value={d.idle.count} options={[[2, 'Two'], [3, 'Three']]} onChange={v => up(s => { s.display.idle.count = v; })} />
        <OnOff label="Date" checked={d.idle.date} onChange={v => up(s => { s.display.idle.date = v; })} />
        <OnOff label="Alternate arrivals and departures" checked={d.idle.alternate} onChange={v => up(s => { s.display.idle.alternate = v; })} />
      </>
    ),
    radio: <RadioSection d={d} up={up} />,
    presets: (
      <>
        <Field label="Save these settings" hint="Saved on this device. Loading a preset previews it until you apply.">
          <div className="row">
            <input type="text" value={presetName} maxLength={40} placeholder="Name" onChange={e => setPresetName(e.target.value)} aria-label="Preset name" spellCheck={false} />
            <button type="button" className="key" disabled={!presetName.trim()} onClick={() => { void savePresets([...presets.filter(p => p.name !== presetName.trim()), { name: presetName.trim(), settings: draft, savedAt: Date.now() }]); setPresetName(''); }}>Save</button>
          </div>
        </Field>
        {presets.length > 0 && (
          <ul className="list">
            {presets.map(p => (
              <li key={p.name}><span>{p.name}</span>
                <span className="row tight"><button type="button" className="key quiet" onClick={() => set({ draft: structuredClone(p.settings) })}>Load</button>
                  <button type="button" className="key quiet" onClick={() => void savePresets(presets.filter(x => x.name !== p.name))}>Delete</button></span>
              </li>
            ))}
          </ul>
        )}
        <Field label="Defaults"><button type="button" className="key quiet" onClick={() => set({ draft: structuredClone({ ...DEFAULT_SETTINGS, tracking: draft.tracking }) })}>Reset display settings</button></Field>
      </>
    ),
  };

  return (
    <div className="menu-wrap" role="dialog" aria-modal="true" aria-label="Settings">
      <div className="menu">
        <header className="menu-head">
          <h2>Settings</h2>
          <span className="menu-state">{dirty ? (fullScreen ? 'Not applied yet' : 'Previewing on the left') : 'No changes'}</span>
        </header>
        <nav className="menu-nav" aria-label="Sections">
          {SECTIONS.map(([id, label]) => (
            <button key={id} type="button" className={tab === id ? 'on' : ''} aria-current={tab === id ? 'page' : undefined} onClick={() => setTab(id)}>{label}</button>
          ))}
        </nav>
        <div className="menu-body" key={tab}>
          <h3>{SECTIONS.find(s => s[0] === tab)![1]}</h3>
          {body[tab]}
        </div>
        <footer className="menu-foot">
          <button type="button" className="key quiet" onClick={close}>Cancel</button>
          <button type="button" className="key primary" onClick={commit} disabled={!dirty}>Apply</button>
        </footer>
      </div>
    </div>
  );
}
