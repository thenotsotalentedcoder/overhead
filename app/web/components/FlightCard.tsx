import { useLayoutEffect, useRef, useState } from 'react';
import type { Flight, Settings } from '../../shared/types';
import { AirlineLogo, hasLogo, logoKind, type LogoState } from './Logo';
import { TrendIcon, RouteArrow } from './Icons';
import {
  aircraftLine, airportCode, anchorPhrase, fmtAlt, fmtDuration, fmtTime, flightIdent, metricSlots, num, placeLine, progress, statusInfo, trendOf, zoneFor,
} from '../format';

/** Fit one line of display text to its box: shrink from `max` until it fits. */
function useFit<T extends HTMLElement>(deps: unknown[], max: number) {
  const ref = useRef<T>(null);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const fit = () => {
      el.style.fontSize = `${max}px`;
      const avail = el.parentElement!.clientWidth, need = el.scrollWidth;
      el.style.fontSize = `${need > avail ? Math.max(12, Math.floor(max * (avail / need) * 0.97)) : max}px`;
      const codes = el.querySelectorAll<HTMLElement>('.code');
      if (codes.length === 2) el.parentElement!.parentElement!.style.setProperty('--to-x', `${codes[1].getBoundingClientRect().left - el.getBoundingClientRect().left}px`);
    };
    fit();
    const ro = new ResizeObserver(fit);
    ro.observe(el.parentElement!);
    void document.fonts?.ready.then(fit);
    return () => ro.disconnect();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [...deps, max]);
  return ref;
}

function Route({ f, s, maxPx }: { f: Flight; s: Settings; maxPx: number }) {
  const d = s.display;
  const from = airportCode(f.origin, d), to = airportCode(f.destination, d);
  const anchor = d.appearance.density !== 'minimal' ? anchorPhrase(f, s) : null;
  const showPlaces = d.appearance.density !== 'minimal' && !anchor;
  const fromPlace = showPlaces ? placeLine(f.origin, d) : null, toPlace = showPlaces ? placeLine(f.destination, d) : null;
  const ref = useFit<HTMLDivElement>([from, to, d.layout], maxPx);
  if (!from && !to) return null;
  return (
    <div className="route-block">
      <div className="route-fit">
        <div className="route" ref={ref} aria-label={`${from ?? ''} to ${to ?? ''}`}>
          {from && to ? <><span className="code">{from}</span><RouteArrow /><span className="code">{to}</span></>
            : from ? <><span className="route-word">From</span><span className="code">{from}</span></>
              : <><span className="route-word">To</span><span className="code">{to}</span></>}
        </div>
      </div>
      {anchor ? <div className="places"><span className="place">{anchor}</span></div>
        : fromPlace && toPlace && from && to ? <div className="places split"><span className="place">{fromPlace}</span><span className="place">{toPlace}</span></div>
          : fromPlace || toPlace ? <div className="places"><span className="place">{fromPlace ?? toPlace}</span></div> : null}
    </div>
  );
}

function Status({ f, s }: { f: Flight; s: Settings }) {
  const st = statusInfo(f, s);
  if (!st) return null;
  return <div className="status">{st.trend && st.trend !== 'ground' && <TrendIcon trend={st.trend} />}<span>{st.text}</span></div>;
}

function Metrics({ f, s, now }: { f: Flight; s: Settings; now: number }) {
  const m = metricSlots(f, s, now);
  if (!m.length) return null;
  const trend = trendOf(f);
  return (
    <dl className="metrics" style={{ ['--n' as string]: m.length }}>
      {m.map(x => (
        <div className="metric" key={x.label}>
          <dt>{x.label}</dt>
          <dd>
            {x.key === 'altitude' && trend && trend !== 'ground' && <TrendIcon trend={trend} />}
            <span className="mv">{x.value}</span>{x.unit && <span className="mu">{x.unit}</span>}
          </dd>
        </div>
      ))}
    </dl>
  );
}

function Journey({ f, s, now }: { f: Flight; s: Settings; now: number }) {
  const d = s.display, t = f.times;
  if (!t || !d.timing.show) return null;
  const p = d.timing.progress ? progress(f, now) : null;
  const dep = t.takeoff ? { l: 'Took off', v: t.takeoff } : t.estimatedDeparture ? { l: 'Expected to leave', v: t.estimatedDeparture } : t.scheduledDeparture ? { l: 'Scheduled to leave', v: t.scheduledDeparture } : null;
  const arr = t.touchdown ? { l: 'Landed', v: t.touchdown } : t.eta ? { l: 'Lands', v: t.eta } : t.scheduledArrival ? { l: 'Scheduled arrival', v: t.scheduledArrival } : null;
  const remaining = !t.touchdown && t.eta && !f.pos.onGround ? t.eta - now : null;
  const sched = arr && arr.l !== 'Scheduled arrival' && t.scheduledArrival ? fmtTime(t.scheduledArrival, d, zoneFor(d, f.destination)) : null;
  if (!dep && !arr && p == null) return null;
  return (
    <div className="journey">
      {p != null && (
        <div className="jbar" role="img" aria-label={`${Math.round(p * 100)} percent of the flight complete`}>
          <div className="jfill" style={{ width: `${p * 100}%` }} />
          <div className="jdot" style={{ left: `${p * 100}%` }} />
        </div>
      )}
      <div className="jtimes">
        {dep && <div className="jt"><span className="jl">{dep.l}</span><span className="jv">{fmtTime(dep.v, d, zoneFor(d, f.origin))}</span></div>}
        {remaining != null && remaining > 0 && <div className="jt mid"><span className="jl">To landing</span><span className="jv">{fmtDuration(remaining)}</span></div>}
        {arr && <div className="jt end"><span className="jl">{arr.l}{sched ? ` · due ${sched}` : ''}</span><span className="jv">{fmtTime(arr.v, d, zoneFor(d, f.destination))}</span></div>}
      </div>
    </div>
  );
}

/** The featured flight. */
export function FlightCard({ f, s, unitPx, now }: { f: Flight; s: Settings; unitPx: number; now: number }) {
  const d = s.display;
  const minimal = d.appearance.density === 'minimal';
  const [logoState, setLogoState] = useState<LogoState>('none');
  const wantLogo = d.logo !== 'hidden' && hasLogo(f.airline);
  const logoShown = wantLogo && logoState !== 'failed' && logoState !== 'none';
  // Like TheFlightWall: the airline's symbol mark, big and square, when it has one; else its wordmark.
  const symbol = logoKind(f.airline) === 'symbol';
  const logoBox = symbol
    ? (d.logo === 'large' ? { w: unitPx * 24, h: unitPx * 24 } : d.logo === 'medium' ? { w: unitPx * 17, h: unitPx * 17 } : { w: unitPx * 10, h: unitPx * 10 })
    : (d.logo === 'large' ? { w: unitPx * 34, h: unitPx * 15 } : d.logo === 'medium' ? { w: unitPx * 26, h: unitPx * 11 } : { w: unitPx * 18, h: unitPx * 6 });

  // Title: a wordmark already says the airline's name, so it isn't printed again; a symbol doesn't, so it is.
  const nameInLogo = logoShown && !symbol;
  const ident = flightIdent(f, d) ?? f.reg ?? f.callsign;
  const name = f.airline?.name ?? null;
  const primary = d.title === 'reg' ? f.reg ?? ident : d.title === 'callsign' ? f.callsign ?? ident : d.title === 'flight' ? ident : (nameInLogo ? ident : name ?? ident);
  const secondary = d.title === 'airline' ? (!nameInLogo && name ? ident : null) : (!nameInLogo && name && !minimal ? name : null);
  let ac = minimal ? null : aircraftLine(f, d);
  if (ac && d.appearance.density === 'detailed' && f.reg && !ac.includes(f.reg)) ac = `${ac} · ${f.reg}`;
  const hasRoute = !!(f.origin || f.destination);
  const routePx = unitPx * (d.layout === 'technical' || d.layout === 'journey' ? 13 : d.layout === 'board' ? 12 : 16);

  return (
    <article className={`card layout-${d.layout} ${wantLogo && logoState !== 'failed' ? 'has-logo' : 'no-logo'} ${hasRoute ? '' : 'no-route'}`}>
      {wantLogo && logoState !== 'failed' && (
        <div className="logo-cell" style={{ width: logoBox.w }}>
          <AirlineLogo airline={f.airline} s={s} maxW={logoBox.w} maxH={logoBox.h} icon={symbol} onState={setLogoState} />
        </div>
      )}
      <div className="text-cell">
        <div className="title">
          {primary && <span className="ident">{primary}</span>}
          {secondary && <span className="name">{secondary}</span>}
        </div>
        {f.operatedBy && !minimal && <div className="operated">Operated by {f.operatedBy}</div>}
        <Route f={f} s={s} maxPx={routePx} />
        {(ac || (d.status && !minimal)) && (
          <div className="facts">
            {ac && <div className="aircraft">{ac}</div>}
            {d.status && !minimal && <Status f={f} s={s} />}
          </div>
        )}
        {d.layout === 'technical' && <Metrics f={f} s={s} now={now} />}
        {d.layout === 'journey' && <Journey f={f} s={s} now={now} />}
      </div>
    </article>
  );
}

/**
 * An ATC flight progress strip: a paper strip split into boxes, coloured by purpose
 * (arrivals and departures on different strip colours, as in a tower's strip board).
 */
export function Strip({ f, s }: { f: Flight; s: Settings }) {
  const d = s.display;
  const anchor = s.tracking.anchor;
  const kind = f.pos.onGround ? 'gnd'
    : anchor && (f.destination?.icao === anchor.icao || (f.destination?.iata && f.destination.iata === anchor.iata)) ? 'arr'
      : anchor && (f.origin?.icao === anchor.icao || (f.origin?.iata && f.origin.iata === anchor.iata)) ? 'dep' : 'ovf';
  const ident = flightIdent(f, d) ?? f.reg ?? f.callsign ?? '';
  const from = airportCode(f.origin, d), to = airportCode(f.destination, d);
  const trend = trendOf(f);
  // Level in hundreds of feet, as written on a strip (e.g. 119 = 11,900 ft).
  const level = f.pos.onGround ? 'GND' : String(Math.round(f.pos.alt / 100)).padStart(3, '0');
  const t = f.times;
  const time = t?.touchdown ? { v: t.touchdown, l: 'LDG', a: f.destination } : t?.eta && !f.pos.onGround ? { v: t.eta, l: 'ETA', a: f.destination } : t?.takeoff ? { v: t.takeoff, l: 'DEP', a: f.origin } : null;
  const alt = fmtAlt(f.pos.alt, d);
  return (
    <li className={`strip strip-${kind}`} data-id={f.id}>
      <div className="s-band" aria-hidden="true" />
      <div className="s-box s-call">
        <b>{ident}</b>
        <small>{[f.typeCode, f.reg].filter(Boolean).join(' · ')}</small>
      </div>
      <div className="s-box s-route">
        <b>{from ?? to ?? ''}</b>
        <small>{from && to ? `→ ${to}` : ''}</small>
      </div>
      <div className="s-box s-level">
        <b>{trend && trend !== 'ground' && <TrendIcon trend={trend} />}{level}</b>
        <small>{f.pos.onGround ? (f.pos.gs >= 4 ? 'TAXI' : 'STAND') : `${num(alt.v)} ${alt.u}`}</small>
      </div>
      <div className="s-box s-time">
        <b>{time ? fmtTime(time.v, d, zoneFor(d, time.a)) : ''}</b>
        <small>{time?.l ?? ''}</small>
      </div>
    </li>
  );
}
