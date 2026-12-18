// A flight's phase over time. inferPhase() judges one moment; this decides what is shown, so the phase follows
// the order real flights follow and does not flicker on one noisy sample:
//  - a new phase must be seen in 2 consecutive positions at least 6 s apart before it replaces the shown one;
//    runway events (take-off, landing roll, wheels down) are accepted at once because they are unambiguous;
//  - impossible orders are refused: once landed, an aircraft is not "on final" again unless it climbs away first
//    (that is a go-around or a touch-and-go, shown as such);
//  - when the evidence goes thin (inferPhase returns nothing), an airborne phase is kept for up to 45 s rather
//    than blinking off, but never across an air/ground change.
import type { Phase, PhaseCode } from '../shared/types';

const GROUND: PhaseCode[] = ['parked', 'on-ground', 'taxi-out', 'taxi-in', 'just-landed'];
const RUNWAY_EVENT: PhaseCode[] = ['taking-off', 'landing'];
const ARRIVED: PhaseCode[] = ['landing', 'just-landed', 'taxi-in'];
const ARRIVING: PhaseCode[] = ['approach', 'final', 'descending'];

const isGround = (c: PhaseCode | undefined) => !!c && GROUND.includes(c);

type State = { shown: Phase | null; shownAt: number; cand: Phase | null; candFirst: number; candCount: number; lastTs: number; wasFinalAt: number | null };
const states = new Map<string, State>();

export const resetPhaseStates = () => states.clear();
export const forgetPhase = (id: string) => states.delete(id);

const same = (a: Phase | null, b: Phase | null) => (a?.code ?? null) === (b?.code ?? null) && (a?.runway ?? null) === (b?.runway ?? null);

/**
 * @param id      FR24 flight id
 * @param cand    inferPhase() for the latest position
 * @param ts      timestamp of that position (repeated timestamps are ignored)
 * @param ground  on the ground right now (cleaned, see groundedNow)
 * @param vs      cleaned vertical rate, ft/min
 */
export function stablePhase(id: string, cand: Phase | null, ts: number, ground: boolean, vs: number | null): Phase | null {
  let st = states.get(id);
  if (!st) {
    st = { shown: cand, shownAt: ts, cand: null, candFirst: ts, candCount: 0, lastTs: ts, wasFinalAt: cand?.code === 'final' ? ts : null };
    states.set(id, st);
    return st.shown;
  }
  if (ts <= st.lastTs) return st.shown; // same position again (several screens, or no new data)
  st.lastTs = ts;
  const cur = st.shown;
  if (cur?.code === 'final' || cur?.code === 'landing') st.wasFinalAt = ts;

  // Go-around: was on final (or landing, still airborne) within 2 minutes and now climbs away while airborne.
  if (!ground && st.wasFinalAt != null && ts - st.wasFinalAt < 120 && vs != null && vs > 500
      && (cur?.code === 'final' || cur?.code === 'landing' || cur?.code === 'approach' || cand?.code === 'climbing' || cand?.code === 'taking-off')) {
    const ga: Phase = { code: 'climbing', label: 'Going around', runway: cur?.runway ?? null };
    st.shown = ga; st.shownAt = ts; st.cand = null; st.candCount = 0; st.wasFinalAt = null;
    return ga;
  }
  if (cur?.label === 'Going around' && !ground && ts - st.shownAt < 90 && (cand == null || cand.code === 'climbing' || cand.code === 'taking-off')) return cur;

  // Nothing new to say: keep an airborne phase briefly, drop it across an air/ground change.
  if (!cand) {
    if (cur && !isGround(cur.code) && !ground && !RUNWAY_EVENT.includes(cur.code) && ts - st.shownAt < 45) return cur;
    if (cur && isGround(cur.code) && ground) return cur;
    st.shown = null; st.shownAt = ts; st.cand = null; st.candCount = 0;
    return null;
  }

  if (same(cand, cur)) { st.cand = null; st.candCount = 0; return cur; }

  // Refuse impossible orders.
  if (cur && ARRIVED.includes(cur.code) && ARRIVING.includes(cand.code)) return cur; // landed -> on final again: no
  if (cur?.code === 'taxi-in' && cand.code === 'taxi-out') return cur;

  // Unambiguous events take effect at once; everything else must persist.
  const immediate = !cur || RUNWAY_EVENT.includes(cand.code) || (ground !== isGround(cur.code) && !RUNWAY_EVENT.includes(cur.code))
    || (cand.code === 'just-landed' && cur.code === 'landing');
  if (!immediate) {
    if (!same(cand, st.cand)) { st.cand = cand; st.candFirst = ts; st.candCount = 1; return cur; }
    st.candCount++;
    if (st.candCount < 2 || ts - st.candFirst < 6) return cur;
  }
  st.shown = cand; st.shownAt = ts; st.cand = null; st.candCount = 0;
  if (cand.code === 'final') st.wasFinalAt = ts;
  return cand;
}
