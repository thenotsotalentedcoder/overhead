import { useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import type { Flight, Settings } from '../../shared/types';
import { Logo, useLogoPlan } from './Logo';
import {
  aircraftLine, airportCode, anchorPhrase, fmtDuration, fmtTime, metricSlots, placeLine, progress, statusLine, title, zoneFor,
} from '../format';

/** Fit a single line of text to its box: shrink from `max` until it fits. */
function useFit<T extends HTMLElement>(deps: unknown[], max: number) {
  const ref = useRef<T>(null);
  const [size, setSize] = useState(max);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const fit = () => {
      el.style.fontSize = `${max}px`;
      const avail = el.parentElement!.clientWidth;
      const need = el.scrollWidth;
      const s = need > avail ? Math.max(12, Math.floor(max * (avail / need) * 0.98)) : max;
      el.style.fontSize = `${s}px`;
      // Where the destination code starts, so its city can sit directly under it.
      const codes = el.querySelectorAll<HTMLElement>('.code');
      if (codes.length === 2) el.parentElement!.parentElement!.style.setProperty('--to-x', `${codes[1].getBoundingClientRect().left - el.getBoundingClientRect().left}px`);
      setSize(s);
    };
    fit();
    const ro = new ResizeObserver(fit);
    ro.observe(el.parentElement!);
    void document.fonts?.ready.then(fit);
    return () => ro.disconnect();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [...deps, max]);
  return { ref, size };
}

function Arrow() {
  // Drawn to match the route's stem weight; reads as "to".
  return (
    <svg className="route-arrow" viewBox="0 0 120 40" aria-hidden="true" preserveAspectRatio="xMidYMid meet">
      <path d="M4 20 H108 M92 6 L110 20 L92 34" fill="none" stroke="currentColor" strokeWidth="5.5" strokeLinecap="square" strokeLinejoin="miter" />
    </svg>
  );
}

function Route({ f, s, unitPx }: { f: Flight; s: Settings; unitPx: number }) {
  const d = s.display;
  const from = airportCode(f.origin, d), to = airportCode(f.destination, d);
  const anchor = anchorPhrase(f, s);
  const showPlaces = d.appearance.density !== 'minimal';
  const fromPlace = showPlaces && !anchor ? placeLine(f.origin, d) : null;
  const toPlace = showPlaces && !anchor ? placeLine(f.destination, d) : null;
  const roomy = !(f.airline?.logo?.kind === 'vector' && d.logo !== 'small' && d.logo !== 'hidden');
  const max = unitPx * (d.layout === 'strips' ? 16 : d.layout === 'technical' || d.layout === 'journey' ? 15 : roomy ? 22 : 19);
  const { ref } = useFit<HTMLDivElement>([from, to, d.layout, d.appearance.font, d.appearance.weight, d.appearance.spacing, d.viewing.orientation], max);
  if (!from && !to) return null;
  const flag = (cc: string | null) => (d.route.flags && cc ? <img className="flag" src={`/static/flags/${cc}.svg`} alt="" /> : null);
  return (
    <div className="route-block">
      <div className="route-fit">
        <div className="route" ref={ref} aria-label={`${from ?? ''} to ${to ?? ''}`}>
          {from && to ? (
            <>
              <span className="code">{from}</span>
              <Arrow />
              <span className="code">{to}</span>
            </>
          ) : from ? (
            <><span className="route-word">From</span><span className="code">{from}</span></>
          ) : (
            <><span className="route-word">To</span><span className="code">{to}</span></>
          )}
        </div>
      </div>
      {anchor ? (
        <div className="places"><span className="place">{anchor}</span></div>
      ) : (fromPlace || toPlace) && from && to ? (
        <div className="places split">
          <span className="place">{flag(f.origin?.cc ?? null)}{fromPlace}</span>
          <span className="place to">{flag(f.destination?.cc ?? null)}{toPlace}</span>
        </div>
      ) : fromPlace || toPlace ? (
        <div className="places"><span className="place">{fromPlace ?? toPlace}</span></div>
      ) : null}
    </div>
  );
}

function Title({ f, s, big }: { f: Flight; s: Settings; big: boolean }) {
  const t = title(f, s.display, big);
  if (!t.strong && !t.soft) return null;
  return (
    <div className="title">
      {t.strong && <span className="t-strong">{t.strong}</span>}
      {t.strong && t.soft && <span className="t-sep" aria-hidden="true"> · </span>}
      {t.soft && <span className="t-soft">{t.soft}</span>}
    </div>
  );
}

function Metrics({ f, s, now }: { f: Flight; s: Settings; now: number }) {
  const m = metricSlots(f, s, now);
  if (!m.length) return null;
  return (
    <dl className="metrics" style={{ ['--n' as string]: m.length }}>
      {m.map(x => (
        <div className="metric" key={x.label}>
          <dt>{x.label}</dt>
          <dd><span className="mv">{x.value}</span>{x.unit && <span className="mu">{x.unit}</span>}</dd>
        </div>
      ))}
    </dl>
  );
}

function Journey({ f, s, now }: { f: Flight; s: Settings; now: number }) {
  const d = s.display;
  const t = f.times;
  if (!t) return null;
  const p = d.timing.progress ? progress(f, now) : null;
  const dep = t.takeoff ? { label: 'Took off', v: t.takeoff } : t.estimatedDeparture && !t.takeoff ? { label: 'Expected departure', v: t.estimatedDeparture } : t.scheduledDeparture ? { label: 'Scheduled departure', v: t.scheduledDeparture } : null;
  const arr = t.touchdown ? { label: 'Landed', v: t.touchdown } : t.eta ? { label: 'Estimated landing', v: t.eta } : t.scheduledArrival ? { label: 'Scheduled arrival', v: t.scheduledArrival } : null;
  const remaining = !t.touchdown && t.eta && !f.pos.onGround ? t.eta - now : null;
  // State the schedule rather than computing a "delay": schedules are gate times, these are runway times.
  const sched = arr && arr.label !== 'Scheduled arrival' && t.scheduledArrival ? fmtTime(t.scheduledArrival, d, zoneFor(d, f.destination)) : null;
  if (!dep && !arr && p == null) return null;
  return (
    <div className="journey">
      {p != null && (
        <div className="jbar" role="img" aria-label={`${Math.round(p * 100)} percent of the flight complete`}>
          <div className="jfill" style={{ transform: `scaleX(${p})` }} />
          <div className="jplane" style={{ left: `${p * 100}%` }} />
        </div>
      )}
      <div className="jtimes">
        {dep && <div className="jt"><span className="jl">{dep.label}{dep.label !== 'Scheduled departure' && t.scheduledDeparture ? ` · scheduled ${fmtTime(t.scheduledDeparture, d, zoneFor(d, f.origin))}` : ''}</span><span className="jv">{fmtTime(dep.v, d, zoneFor(d, f.origin))}</span></div>}
        {remaining != null && remaining > 0 && <div className="jt mid"><span className="jl">Remaining</span><span className="jv">{fmtDuration(remaining)}</span></div>}
        {arr && (
          <div className="jt end">
            <span className="jl">{arr.label}{sched ? ` · scheduled ${sched}` : ''}</span>
            <span className="jv">{fmtTime(arr.v, d, zoneFor(d, f.destination))}</span>
          </div>
        )}
      </div>
    </div>
  );
}

export function FlightCard({ f, s, unitPx, now }: { f: Flight; s: Settings; unitPx: number; now: number }) {
  const d = s.display;
  const retro = d.layout === 'retro';
  const logoSize = d.appearance.density === 'minimal' && d.logo === 'small' ? 'small' : d.logo;
  const plan = useLogoPlan(f.airline, logoSize);
  const bigLogo = plan.kind === 'vector' && logoSize !== 'small';
  const ac = d.appearance.density === 'minimal' ? null : aircraftLine(f, d);
  const st = d.status && d.appearance.density !== 'minimal' ? statusLine(f, d) : null;
  const hasRoute = !!(f.origin || f.destination);
  const showJourney = d.layout === 'journey' && d.timing.show;
  const showMetrics = d.layout === 'technical';
  const photo = (d.photo || d.layout === 'journey') && !d.motion.lightweight && f.photo ? f.photo : null;

  let logoEl: ReactNode = null;
  if (bigLogo) logoEl = <Logo airline={f.airline} plan={plan} className={`logo logo-${logoSize}`} pixel={retro} />;

  const left = !!(logoEl || photo);
  return (
    <article
      className={`card ${left ? 'has-left' : 'no-left'} ${bigLogo ? 'has-logo' : 'no-logo'} ${hasRoute ? '' : 'no-route'} logo-${logoSize}`}
    >
      {left && (
        <div className="left-cell">
          {logoEl && <div className="logo-cell">{logoEl}</div>}
          {photo && (
            <figure className="photo">
              <img src={photo.url} alt="" decoding="async" />
              {photo.by && <figcaption>Photo: {photo.by} / JetPhotos</figcaption>}
            </figure>
          )}
        </div>
      )}
      <div className="text-cell">
        <div className="title-row">
          {!bigLogo && plan.kind !== 'none' && <Logo airline={f.airline} plan={plan} className="logo-inline" pixel={retro} />}
          <Title f={f} s={s} big={bigLogo} />
        </div>
        {f.operatedBy && d.appearance.density !== 'minimal' && <div className="operated">Operated by {f.operatedBy}</div>}
        <Route f={f} s={s} unitPx={unitPx} />
        {ac && <div className="aircraft">{ac}</div>}
        {st && <div className="status">{st}</div>}
        {showMetrics && <Metrics f={f} s={s} now={now} />}
        {showJourney && <Journey f={f} s={s} now={now} />}
      </div>
    </article>
  );
}

/** A slim strip for the TV tray. */
export function Strip({ f, s }: { f: Flight; s: Settings }) {
  const d = s.display;
  const plan = useLogoPlan(f.airline, 'small');
  const from = airportCode(f.origin, d), to = airportCode(f.destination, d);
  const ident = title(f, d, false);
  const act = d.status ? statusLine(f, d) : null;
  const kind = f.pos.onGround ? 'ground' : f.destination && s.tracking.anchor && (f.destination.icao === s.tracking.anchor.icao) ? 'arr' : f.origin && s.tracking.anchor && f.origin.icao === s.tracking.anchor.icao ? 'dep' : 'ovf';
  return (
    <li className={`strip strip-${kind}`} data-id={f.id}>
      <div className="s-mark">{plan.kind !== 'none' && <Logo airline={f.airline} plan={plan.kind === 'vector' && plan.iconUrl ? { ...plan, url: plan.iconUrl, shape: 'icon' } : plan} className="s-logo" />}</div>
      <div className="s-main">
        <div className="s-id">{f.flightNumber ?? f.callsign ?? f.reg ?? ident.strong}</div>
        {(from || to) && <div className="s-route">{from ?? ''}{from && to ? ' → ' : ''}{to ?? ''}</div>}
        {act && <div className="s-act">{act}</div>}
      </div>
    </li>
  );
}
