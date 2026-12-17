import { useEffect, useState } from 'react';
import type { IdleInfo, ScheduleItem, Settings, Weather } from '../../shared/types';
import { cardinal } from '../../shared/geo';
import { fmtTime, zoneFor } from '../format';

function Clock({ s, now }: { s: Settings; now: number }) {
  const d = s.display;
  const tz = d.timing.zone === 'utc' ? 'UTC' : undefined;
  const date = new Date(now * 1000);
  const parts = new Intl.DateTimeFormat(d.timing.clock === '12' ? 'en-US' : 'en-GB', { hour: d.timing.clock === '12' ? 'numeric' : '2-digit', minute: '2-digit', hour12: d.timing.clock === '12', timeZone: tz }).formatToParts(date);
  const hm = parts.filter(p => p.type === 'hour' || p.type === 'minute' || p.type === 'literal').map(p => p.value).join('').replace(/\s+$/, '');
  const ampm = parts.find(p => p.type === 'dayPeriod')?.value;
  return (
    <div className="clock-block">
      <div className="clock" aria-label={`Time ${hm}`}>
        {hm.split(':').map((x, i) => (i ? [<span key={'c' + i} className="colon">:</span>, <span key={i}>{x}</span>] : <span key={i}>{x}</span>))}
        {ampm && <span className="ampm">{ampm.toLowerCase()}</span>}
      </div>
      {d.idle.date && (
        <div className="date">
          {new Intl.DateTimeFormat('en-GB', { weekday: 'long', day: 'numeric', month: 'long', timeZone: tz }).format(date)}
          {tz === 'UTC' ? ' · UTC' : ''}
        </div>
      )}
    </div>
  );
}

function WeatherLine({ w, s }: { w: Weather; s: Settings }) {
  const parts: string[] = [];
  if (w.tempC != null) parts.push(`${Math.round(w.tempC)}°`);
  if (w.condition) parts.push(w.condition);
  else if (w.sky) parts.push(w.sky);
  if (w.windKt != null) {
    if (w.windKt < 2) parts.push('Calm');
    else {
      const sp = s.display.units.speed === 'kt' ? `${w.windKt} kt` : s.display.units.speed === 'mph' ? `${Math.round(w.windKt * 1.15078)} mph` : `${Math.round(w.windKt * 1.852)} km/h`;
      parts.push(`Wind ${w.windDir != null ? cardinal(w.windDir) + ' ' : 'variable '}${sp}${w.gustKt ? `, gusts ${w.gustKt}` : ''}`);
    }
  }
  if (w.visibilityM != null && w.visibilityM < 8000) parts.push(`Visibility ${w.visibilityM >= 1000 ? `${+(w.visibilityM / 1000).toFixed(1)} km` : `${w.visibilityM} m`}`);
  if (!parts.length) return null;
  return <div className="weather">{parts.join(' · ')}</div>;
}

function List({ kind, items, s, info }: { kind: 'arrivals' | 'departures'; items: ScheduleItem[] | null; s: Settings; info: IdleInfo }) {
  const d = s.display;
  const ap = info.airport;
  const label = kind === 'arrivals' ? `Next arrivals${ap?.iata ? ` · ${ap.iata}` : ''}` : `Next departures${ap?.iata ? ` · ${ap.iata}` : ''}`;
  if (items === null) return <section className="sched"><h2>{label}</h2><p className="sched-na">Schedule unavailable right now</p></section>;
  if (!items.length) return <section className="sched"><h2>{label}</h2><p className="sched-na">No further {kind} listed in the published schedule</p></section>;
  return (
    <section className="sched">
      <h2>{label}</h2>
      <ol>
        {items.slice(0, d.idle.count).map((it, i) => {
          const t = it.estimated ?? it.scheduled;
          const city = it.other?.city ?? it.other?.name ?? it.other?.iata;
          const word = it.estimated ? 'Expected' : 'Scheduled';
          return (
            <li key={(it.flightNumber ?? '') + i}>
              <span className="si-id">{it.flightNumber ?? it.airline?.name ?? ''}</span>
              <span className="si-city">{city ? (kind === 'arrivals' ? `from ${city}` : `to ${city}`) : ''}</span>
              {t && <span className="si-time"><span className="si-word">{word}</span> {fmtTime(t, d, zoneFor(d, ap))}</span>}
            </li>
          );
        })}
      </ol>
    </section>
  );
}

export function IdleScreen({ s, info, notice }: { s: Settings; info: IdleInfo | null; notice: string | null }) {
  const [now, setNow] = useState(Date.now() / 1000);
  const [flip, setFlip] = useState(0);
  useEffect(() => { const t = setInterval(() => setNow(Date.now() / 1000), 1000); return () => clearInterval(t); }, []);
  useEffect(() => {
    if (!s.display.idle.alternate) return;
    const t = setInterval(() => setFlip(x => x + 1), 12000);
    return () => clearInterval(t);
  }, [s.display.idle.alternate]);

  const c = s.display.idle.content;
  const showWx = c === 'weather' || c === 'combined';
  let lists: ('arrivals' | 'departures')[] = [];
  if (c === 'arrivals') lists = ['arrivals'];
  else if (c === 'departures') lists = ['departures'];
  else if (c === 'combined') lists = s.display.idle.alternate ? [flip % 2 ? 'departures' : 'arrivals'] : ['arrivals', 'departures'];

  return (
    <div className="idle">
      <div className="idle-main">
        <Clock s={s} now={now} />
        {showWx && info?.weather && <WeatherLine w={info.weather} s={s} />}
        {info?.flow && (
          <div className="flow">
            {info.airport?.iata ?? 'The airport'} is using runway {info.flow.runway} · take-offs and landings towards the {info.flow.towards}
          </div>
        )}
      </div>
      {info && lists.length > 0 && (
        <div className={`idle-lists n${lists.length}`} key={lists.join()}>
          {lists.map(k => <List key={k} kind={k} items={info[k]} s={s} info={info} />)}
        </div>
      )}
      {notice && <div className="idle-notice">{notice}</div>}
    </div>
  );
}
