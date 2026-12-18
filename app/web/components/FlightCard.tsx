import { useContext, useLayoutEffect, useRef, useState } from 'react';
import type { Flight, Settings } from '../../shared/types';
import { AirlineLogo, hasLogo, logoKind, type LogoState } from './Logo';
import { TrendIcon, RouteArrow } from './Icons';
import { Fit, FitScopeCtx, useFitScope } from './Fit';
import {
  aircraftLine, airportCode, anchorPhrase, fmtDuration, fmtTime, flightIdent, metricSlots, placeLine, progress, statusInfo, trendOf, zoneFor,
} from '../format';

/** The big route line: one line, shrunk from its CSS size until it fits; also marks where the second code starts. */
function useRouteFit(deps: unknown[]) {
  const ref = useRef<HTMLDivElement>(null);
  const scope = useContext(FitScopeCtx);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const fit = () => {
      el.style.fontSize = '';
      const max = parseFloat(getComputedStyle(el).fontSize);
      const avail = el.parentElement!.clientWidth, need = el.scrollWidth;
      if (need > avail) el.style.fontSize = `${Math.max(12, Math.floor(max * (avail / need) * 0.97))}px`;
      const codes = el.querySelectorAll<HTMLElement>('.code');
      if (codes.length === 2) el.parentElement!.parentElement!.style.setProperty('--to-x', `${codes[1].getBoundingClientRect().left - el.getBoundingClientRect().left}px`);
    };
    fit();
    scope?.add(fit);
    return () => { scope?.delete(fit); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps);
  return ref;
}

function Route({ f, s }: { f: Flight; s: Settings }) {
  const d = s.display;
  const from = airportCode(f.origin, d), to = airportCode(f.destination, d);
  const anchor = d.appearance.density !== 'minimal' ? anchorPhrase(f, s) : null;
  const showPlaces = d.appearance.density !== 'minimal' && !anchor;
  const fromPlace = showPlaces ? placeLine(f.origin, d) : null, toPlace = showPlaces ? placeLine(f.destination, d) : null;
  const ref = useRouteFit([from, to, d.layout]);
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
      {anchor ? <div className="places"><Fit className="place">{anchor}</Fit></div>
        : fromPlace && toPlace && from && to ? <div className="places split"><Fit className="place">{fromPlace}</Fit><Fit className="place">{toPlace}</Fit></div>
          : fromPlace || toPlace ? <div className="places"><Fit className="place">{fromPlace ?? toPlace}</Fit></div> : null}
    </div>
  );
}

function Status({ f, s }: { f: Flight; s: Settings }) {
  const st = statusInfo(f, s);
  if (!st) return null;
  return <div className="status">{st.trend && st.trend !== 'ground' && <TrendIcon trend={st.trend} />}<Fit className="status-text">{st.text}</Fit></div>;
}

function Metrics({ f, s, now }: { f: Flight; s: Settings; now: number }) {
  const m = metricSlots(f, s, now);
  if (!m.length) return null;
  const trend = trendOf(f);
  return (
    <dl className="metrics" style={{ ['--n' as string]: m.length }}>
      {m.map(x => (
        <div className="metric" key={x.label}>
          <dt><Fit lines={2} shrink={0.86}>{x.label}</Fit></dt>
          <dd>
            {x.key === 'altitude' && trend && trend !== 'ground' && <TrendIcon trend={trend} />}
            <Fit lines={1} className="mv-fit"><span className="mv">{x.value}</span>{x.unit && <span className="mu">{x.unit}</span>}</Fit>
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
        {dep && <div className="jt"><Fit className="jl">{dep.l}</Fit><span className="jv">{fmtTime(dep.v, d, zoneFor(d, f.origin))}</span></div>}
        {remaining != null && remaining > 0 && <div className="jt mid"><Fit className="jl">To landing</Fit><Fit lines={1} className="jv">{fmtDuration(remaining)}</Fit></div>}
        {arr && <div className="jt end"><Fit className="jl">{`${arr.l}${sched ? ` · due ${sched}` : ''}`}</Fit><span className="jv">{fmtTime(arr.v, d, zoneFor(d, f.destination))}</span></div>}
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
  // On the strip board the card shares the screen, so the logo is drawn smaller.
  const symbol = logoKind(f.airline) === 'symbol';
  const lu = unitPx * (d.layout === 'board' ? 0.72 : 1);
  const logoBox = symbol
    ? (d.logo === 'large' ? { w: lu * 24, h: lu * 24 } : d.logo === 'medium' ? { w: lu * 17, h: lu * 17 } : { w: lu * 10, h: lu * 10 })
    : (d.logo === 'large' ? { w: lu * 34, h: lu * 15 } : d.logo === 'medium' ? { w: lu * 26, h: lu * 11 } : { w: lu * 18, h: lu * 6 });

  // Title: a wordmark already says the airline's name, so it isn't printed again; a symbol doesn't, so it is.
  const nameInLogo = logoShown && !symbol;
  const ident = flightIdent(f, d) ?? f.reg ?? f.callsign;
  const name = f.airline?.name ?? null;
  const primary = d.title === 'reg' ? f.reg ?? ident : d.title === 'callsign' ? f.callsign ?? ident : d.title === 'flight' ? ident : (nameInLogo ? ident : name ?? ident);
  const secondary = d.title === 'airline' ? (!nameInLogo && name ? ident : null) : (!nameInLogo && name && !minimal ? name : null);
  let ac = minimal ? null : aircraftLine(f, d);
  if (ac && d.appearance.density === 'detailed' && f.reg && !ac.includes(f.reg)) ac = `${ac} · ${f.reg}`;
  const hasRoute = !!(f.origin || f.destination);

  // Everything must fit on the screen at once. Each line fits its width (shrink, then wrap); if the whole card is
  // still taller than its space, the card's type scale (--k) comes down until it fits. Never cut, never scrolled.
  const scope = useFitScope();
  const cardRef = useRef<HTMLElement>(null);
  const textRef = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const card = cardRef.current, text = textRef.current;
    if (!card || !text) return;
    const fitAll = () => {
      let k = 1;
      card.style.setProperty('--k', '1');
      scope.refit();
      for (let i = 0; i < 5; i++) {
        const stacked = getComputedStyle(card).flexDirection === 'column';
        const logo = card.querySelector<HTMLElement>('.logo-cell');
        const gap = parseFloat(getComputedStyle(card).rowGap) || 0;
        const need = text.scrollHeight + (stacked && logo ? logo.offsetHeight + gap : 0);
        const avail = card.clientHeight;
        if (need <= avail + 1 || k <= 0.56) break;
        k = Math.max(0.56, k * (avail / need) * 0.98);
        card.style.setProperty('--k', String(k));
        scope.refit();
      }
      // Small screens (phones) are seen from arm's length, not across a room: when the card fills well under its
      // space, let the type grow (to about three quarters of the height), then make sure it still fits.
      if (k === 1 && card.clientHeight < 420) {
        const need = text.scrollHeight, avail = card.clientHeight;
        if (need < avail * 0.6) {
          k = Math.min(1.45, (avail * 0.75) / need);
          card.style.setProperty('--k', String(k));
          scope.refit();
          if (text.scrollHeight > avail) { card.style.setProperty('--k', '1'); scope.refit(); }
        }
      }
    };
    fitAll();
    let size = `${card.clientWidth}x${card.clientHeight}`;
    const ro = new ResizeObserver(() => { const n = `${card.clientWidth}x${card.clientHeight}`; if (n !== size) { size = n; fitAll(); } });
    ro.observe(card);
    void document.fonts?.ready.then(fitAll);
    const t = setTimeout(fitAll, 400); // logo size settles after it loads
    return () => { ro.disconnect(); clearTimeout(t); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [f.id, primary, secondary, ac, d.layout, d.appearance.density, logoState, statusInfo(f, s)?.text, now - (now % 60)]);

  return (
    <FitScopeCtx.Provider value={scope.set}>
      <article ref={cardRef} className={`card layout-${d.layout} ${wantLogo && logoState !== 'failed' ? 'has-logo' : 'no-logo'} ${hasRoute ? '' : 'no-route'}`}>
        {wantLogo && logoState !== 'failed' && (
          <div className="logo-cell" style={{ width: logoBox.w }}>
            <AirlineLogo airline={f.airline} s={s} maxW={logoBox.w} maxH={logoBox.h} icon={symbol} onState={setLogoState} />
          </div>
        )}
        <div className="text-cell" ref={textRef}>
          <div className="title">
            {primary && <Fit className="ident">{primary}</Fit>}
            {secondary && <Fit className="name">{secondary}</Fit>}
          </div>
          {f.operatedBy && !minimal && <Fit as="div" className="operated">{`Operated by ${f.operatedBy}`}</Fit>}
          <Route f={f} s={s} />
          {(ac || (d.status && !minimal)) && (
            <div className="facts">
              {ac && <Fit as="div" className="aircraft">{ac}</Fit>}
              {d.status && !minimal && <Status f={f} s={s} />}
            </div>
          )}
          {d.layout === 'technical' && <Metrics f={f} s={s} now={now} />}
          {d.layout === 'journey' && <Journey f={f} s={s} now={now} />}
        </div>
      </article>
    </FitScopeCtx.Provider>
  );
}
