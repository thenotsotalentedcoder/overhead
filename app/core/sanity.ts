// The last check before a flight is sent to a screen: no two facts may contradict each other, and nothing
// impossible is shown. When something does not hold, the less certain fact is dropped (never guessed).
import type { Flight, PhaseCode } from '../shared/types';

const GROUND: PhaseCode[] = ['parked', 'on-ground', 'taxi-out', 'taxi-in', 'just-landed'];
const AIR: PhaseCode[] = ['climbing', 'cruising', 'descending', 'approach', 'final'];
const TERMINAL: PhaseCode[] = ['taking-off', 'final', 'landing', 'just-landed'];

/** @param ground the cleaned on-ground state (FR24's flag can lag) */
export function sanitize(f: Flight, nowSec: number, ground: boolean): Flight {
  const out: Flight = { ...f, pos: { ...f.pos }, geom: { ...f.geom }, times: f.times ? { ...f.times } : null };
  const p = out.pos, g = out.geom;
  if (!(p.alt >= 0)) p.alt = 0;
  if (p.altAmsl != null && !Number.isFinite(p.altAmsl)) p.altAmsl = null;
  if (p.vs != null && !Number.isFinite(p.vs)) p.vs = null;

  // phase vs. what the aircraft is doing
  const ph = out.phase;
  if (ph) {
    const c = ph.code;
    const goAround = ph.label === 'Going around';
    if (ground && AIR.includes(c)) out.phase = null;
    else if (!ground && GROUND.includes(c)) out.phase = null;
    else if (!goAround && c === 'climbing' && p.vs != null && p.vs < -300) out.phase = null;
    else if ((c === 'descending' || c === 'approach' || c === 'final') && p.vs != null && p.vs > 500) out.phase = null;
    else if (c === 'cruising' && p.vs != null && Math.abs(p.vs) > 800) out.phase = null;
  }

  // times: none in the future that has to be in the past, none in the wrong order, no estimate left behind
  const t = out.times;
  if (t) {
    if (t.takeoff != null && t.takeoff > nowSec + 60) t.takeoff = null;
    if (t.touchdown != null && t.touchdown > nowSec + 60) t.touchdown = null;
    if (t.touchdown != null && t.takeoff != null && t.touchdown < t.takeoff) t.touchdown = null;
    if (t.eta != null && t.takeoff != null && t.eta < t.takeoff) t.eta = null;
    if (t.eta != null && !t.touchdown && !ground && t.eta < nowSec - 300) t.eta = null; // estimate went stale in the air
    if (t.touchdown != null && !ground && nowSec - t.touchdown < 600 && p.alt > 1500) t.touchdown = null; // flying again
  }

  // geometry: no predictions for the ground or the runway; nothing below the horizon called "up"
  const terminal = out.phase && TERMINAL.includes(out.phase.code);
  if (ground || terminal) { g.closestKm = null; g.closestInSec = null; g.approaching = false; }
  if (ground) g.elevation = -90;
  if (!Number.isFinite(g.distKm) || g.distKm < 0) g.distKm = 0;
  if (out.rankReason === 'overhead' && (ground || g.elevation < 30)) out.rankReason = ground ? (p.gs >= 4 ? 'taxiing' : 'stationary') : 'airborne';
  if ((out.rankReason === 'incoming' || out.rankReason === 'approaching you') && g.closestInSec == null) out.rankReason = ground ? 'taxiing' : 'airborne';
  return out;
}
