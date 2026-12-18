import { useEffect, useState } from 'react';
import type { IdleInfo, ScheduleItem, Settings, Weather } from '../../shared/types';
import { cardinal } from '../../shared/geo';
import { fmtTime, zoneFor } from '../format';
import { PlaneIcon } from './Icons';
import { AirlineLogo, hasLogo } from './Logo';

function Clock({ s, now }: { s: Settings; now: number }) {
  const d = s.display;
  const tz = d.timing.zone === 'utc' ? 'UTC' : undefined;
  const date = new Date(now * 1000);
  const parts = new Intl.DateTimeFormat(d.timing.clock === '12' ? 'en-US' : 'en-GB', { hour: d.timing.clock === '12' ? 'numeric' : '2-digit', minute: '2-digit', hour12: d.timing.clock === '12', timeZone: tz }).formatToParts(date);
  const h = parts.find(p => p.type === 'hour')?.value ?? '', m = parts.find(p => p.type === 'minute')?.value ?? '';
  const ampm = parts.find(p => p.type === 'dayPeriod')?.value;
  return (
    <div className="clock-block">
      <div className="clock" aria-label={`Time ${h}:${m}`}>
        <span>{h}</span><span className="colon">:</span><span>{m}</span>
        {ampm && <span className="ampm">{ampm.toLowerCase()}</span>}
      </div>
      {d.idle.date && <div className="date">{new Intl.DateTimeFormat('en-GB', { weekday: 'long', day: 'numeric', month: 'long', timeZone: tz }).format(date)}{tz === 'UTC' ? ' · UTC' : ''}</div>}
    </div>
  );
}

function weatherParts(w: Weather, s: Settings): string[] {
  const parts: string[] = [];
  if (w.tempC != null) parts.push(`${Math.round(w.tempC)}°C`);
  if (w.condition) parts.push(w.condition); else if (w.sky) parts.push(w.sky);
  if (w.windKt != null) {
    if (w.windKt < 2) parts.push('Calm');
    else {
      const sp = s.display.units.speed === 'kt' ? `${w.windKt} kt` : s.display.units.speed === 'mph' ? `${Math.round(w.windKt * 1.15078)} mph` : `${Math.round(w.windKt * 1.852)} km/h`;
      parts.push(`Wind ${w.windDir != null ? cardinal(w.windDir) + ' ' : ''}${sp}`);
    }
  }
  if (w.visibilityM != null && w.visibilityM < 5000) parts.push(`Visibility ${w.visibilityM >= 1000 ? `${+(w.visibilityM / 1000).toFixed(1)} km` : `${w.visibilityM} m`}`);
  return parts;
}

/** FR24 status → a short board word, only when it adds something. */
function boardStatus(it: ScheduleItem): string | null {
  const st = it.status ?? '';
  if (/cancel/i.test(st)) return 'Cancelled';
  if (/divert/i.test(st)) return 'Diverted';
  if (/delayed/i.test(st) || (it.estimated && it.scheduled && it.estimated - it.scheduled > 15 * 60)) return 'Delayed';
  if (/boarding/i.test(st)) return 'Boarding';
  return null;
}

function List({ kind, items, s, info, unitPx }: { kind: 'arrivals' | 'departures'; items: ScheduleItem[] | null; s: Settings; info: IdleInfo; unitPx: number }) {
  const d = s.display;
  const code = info.airport?.iata;
  return (
    <section className="sched" aria-label={kind}>
      <h2><PlaneIcon kind={kind === 'arrivals' ? 'arrival' : 'departure'} /><span>{kind === 'arrivals' ? 'Arrivals' : 'Departures'}</span>{code && <span className="sched-code">{code}</span>}</h2>
      {items === null ? <p className="sched-na">Schedule unavailable right now</p>
        : !items.length ? <p className="sched-na">No further {kind} listed</p>
          : (
            <ol>
              {items.slice(0, d.idle.count).map((it, i) => {
                const t = it.estimated ?? it.scheduled;
                const city = it.other?.city ?? it.other?.name ?? it.other?.iata;
                const st = boardStatus(it);
                return (
                  <li key={(it.flightNumber ?? '') + i}>
                    <span className="si-time">{t ? fmtTime(t, d, zoneFor(d, info.airport)) : ''}</span>
                    <span className="si-logo">{hasLogo(it.airline, true) && <AirlineLogo airline={it.airline} s={s} maxW={unitPx * 3.2} maxH={unitPx * 3.2} icon />}</span>
                    <span className="si-id">{it.flightNumber ?? it.airline?.name ?? ''}</span>
                    <span className="si-city">{city ?? ''}</span>
                    <span className={`si-st ${st ? 'on' : ''}`}>{st ?? ''}</span>
                  </li>
                );
              })}
            </ol>
          )}
    </section>
  );
}

export function IdleScreen({ s, info, notice, unitPx }: { s: Settings; info: IdleInfo | null; notice: string | null; unitPx: number }) {
  const [now, setNow] = useState(Date.now() / 1000);
  const [flip, setFlip] = useState(0);
  useEffect(() => { const t = setInterval(() => setNow(Date.now() / 1000), 1000); return () => clearInterval(t); }, []);
  useEffect(() => {
    if (!s.display.idle.alternate) return;
    const t = setInterval(() => setFlip(x => x + 1), 12000);
    return () => clearInterval(t);
  }, [s.display.idle.alternate]);

  const c = s.display.idle.content;
  const showWx = (c === 'weather' || c === 'combined') && !!info?.weather;
  let lists: ('arrivals' | 'departures')[] = [];
  if (c === 'arrivals') lists = ['arrivals'];
  else if (c === 'departures') lists = ['departures'];
  else if (c === 'combined') lists = s.display.idle.alternate ? [flip % 2 ? 'departures' : 'arrivals'] : ['arrivals', 'departures'];

  return (
    <div className={`idle ${lists.length && info ? 'with-lists' : ''}`}>
      <div className="idle-main">
        <Clock s={s} now={now} />
        {(showWx || info?.flow) && (
          <div className="conditions">
            {showWx && <div className="weather">{weatherParts(info!.weather!, s).map((p, i) => <span key={i}>{p}</span>)}</div>}
            {info?.flow && <div className="flow">Runway {info.flow.runway} in use</div>}
          </div>
        )}
      </div>
      {info && lists.length > 0 && (
        <div className="idle-lists" key={lists.join()}>
          {lists.map(k => <List key={k} kind={k} items={info[k]} s={s} info={info} unitPx={unitPx} />)}
        </div>
      )}
      {notice && <div className="idle-notice">{notice}</div>}
    </div>
  );
}
