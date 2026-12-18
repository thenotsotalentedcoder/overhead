// Quiet-screen data: airport schedule (FR24) + METAR. Cached per airport.
import { fetchSchedule, type RawScheduleItem, type DetailAirport } from './fr24';
import { fetchWeather } from './weather';
import { airlineForFlight } from './logos';
import { airportByCode, toRef } from './geodata';
import { observeFlow, currentFlow } from './flow';
import type { IdleInfo, ScheduleItem, AirportRef } from '../shared/types';

const SCHEDULE_TTL = 4 * 60e3;
const WEATHER_TTL = 10 * 60e3;
const cache = new Map<string, { sched?: { at: number; arrivals: ScheduleItem[] | null; departures: ScheduleItem[] | null; airport: AirportRef | null }; wx?: { at: number; data: IdleInfo['weather'] } }>();
const inflight = new Map<string, Promise<void>>();

const ref = (a: DetailAirport | null): AirportRef | null => (a ? { ...a } : null);

function mapItem(r: RawScheduleItem): ScheduleItem {
  return {
    flightNumber: r.flightNumber,
    airline: airlineForFlight(r.flightNumber, r.airline).airline,
    other: ref(r.other),
    scheduled: r.scheduled, estimated: r.estimated, actual: r.actual, status: r.status,
  };
}

/** Upcoming = not yet landed / not yet departed, ordered by best-known time. */
function upcoming(items: RawScheduleItem[]): ScheduleItem[] {
  const now = Date.now() / 1000;
  return items
    .filter(r => !r.actual && !/^(landed|departed|canceled|cancelled|diverted)/i.test(r.status ?? ''))
    .map(mapItem)
    .filter(i => (i.estimated ?? i.scheduled ?? 0) > now - 30 * 60)
    .sort((a, b) => (a.estimated ?? a.scheduled ?? 0) - (b.estimated ?? b.scheduled ?? 0));
}

async function refresh(code: string, icao: string | null) {
  const c = cache.get(code) ?? {};
  cache.set(code, c);
  const jobs: Promise<void>[] = [];
  if (!c.sched || Date.now() - c.sched.at > SCHEDULE_TTL) {
    jobs.push(fetchSchedule(code, 40).then(s => {
      c.sched = { at: Date.now(), arrivals: upcoming(s.arrivals), departures: upcoming(s.departures), airport: ref(s.airport) };
    }).catch(() => {
      // Keep the last good schedule for up to 30 min; after that report unavailable (null), never "empty".
      if (c.sched && Date.now() - c.sched.at > 30 * 60e3) c.sched = { at: c.sched.at, arrivals: null, departures: null, airport: c.sched.airport };
    }));
  }
  if (icao && (!c.wx || Date.now() - c.wx.at > WEATHER_TTL)) {
    jobs.push(fetchWeather(icao).then(w => { c.wx = { at: Date.now(), data: w }; }).catch(() => {
      if (c.wx && Date.now() - c.wx.at > 90 * 60e3) c.wx = { at: c.wx.at, data: null };
    }));
  }
  await Promise.all(jobs);
}

export async function getIdle(code: string): Promise<IdleInfo> {
  const ap = airportByCode(code.toUpperCase());
  const icao = ap?.icao ?? (code.length === 4 ? code.toUpperCase() : null);
  const key = (ap?.iata ?? code).toUpperCase();
  if (!inflight.has(key)) inflight.set(key, refresh(key, icao).finally(() => inflight.delete(key)));
  await inflight.get(key);
  if (icao) void observeFlow(icao); // throttled to once a minute per airport
  const c = cache.get(key) ?? {};
  // Weather older than 3 h is not presented as current.
  const wx = c.wx?.data && c.wx.data.observed && Date.now() / 1000 - c.wx.data.observed < 3 * 3600 ? c.wx.data : null;
  return {
    type: 'idle',
    airport: c.sched?.airport ?? (ap ? toRef(ap) : null),
    flow: icao ? currentFlow(icao) : null,
    arrivals: c.sched?.arrivals ?? null,
    departures: c.sched?.departures ?? null,
    weather: wx,
    fetchedAt: Date.now(),
  };
}
