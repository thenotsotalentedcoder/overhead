// Cleaning FR24 / ADS-B data before anything is concluded from it.
//
// What the raw numbers really are (see FR24's own explanation of altitude, and DO-260 ADS-B):
//  - altitude is BAROMETRIC, referenced to standard pressure 1013.25 hPa, not to local pressure (QNH). Near the
//    ground that is off by ~27 ft per hPa of difference (Karachi at 1019 hPa: +160 ft), and FR24 floors it at 0
//    in steps of 25 ft. "0" therefore means "on the ground, or below the floor", never a real height;
//  - the "on ground" flag changes a few seconds after touchdown / lift-off;
//  - positions arrive 5-15 s late, single samples are noisy, and a feed vertical rate may be missing or 0.
// So: altitudes are corrected with the airport's QNH below the transition, rates are fitted over a window of
// samples instead of taken from one, and an aircraft's path only counts as predictable when it has been steady.
import { angleDiff, distanceKm } from '../shared/geo';
import type { Sample } from './phase';

export const STD_HPA = 1013.25;
/** Below this pressure altitude, altitudes are shown corrected to local pressure (like ATC's "altitude" vs "flight level"). */
export const CORRECT_BELOW_FT = 10000;

/** Pressure altitude (ft) of a given pressure, ICAO standard atmosphere (troposphere). */
export const pressureAltitudeOf = (hPa: number) => 145366.45 * (1 - Math.pow(hPa / STD_HPA, 0.190284));

/**
 * Altitude above mean sea level from a barometric (1013.25) altitude and the local QNH. Exact for the standard
 * atmosphere's pressure law; temperature effects (a few % of height above the station) are not corrected.
 */
export const qnhAltitude = (pressureAltFt: number, qnhHpa: number) => pressureAltFt - pressureAltitudeOf(qnhHpa);

export type Kin = {
  /** vertical rate, ft/min: least-squares fit over the last ~30 s of airborne samples; else the feed's value */
  vs: number | null;
  /** turn rate, deg/s (fit over the last ~30 s) */
  turnRate: number | null;
  /** largest difference between the current track and any track in the last ~30 s, deg */
  trackSpread: number;
  /** ground-speed change, kt/s */
  accel: number | null;
  /** seconds of airborne history behind the current sample */
  spanSec: number;
  samples: number;
  /** the latest position is inconsistent with the previous one (a jump or a mixed-up target) */
  jump: boolean;
  /**
   * the speed readings disagree: with each other (a spread of more than 20% around their median), or with the
   * speed the positions themselves show over the window (more than 20% apart). Seen on noisy MLAT targets:
   * 50 to 990 kt within seconds at cruise.
   */
  speedNoisy: boolean;
};

function fit(xs: number[], ys: number[]): number | null {
  const n = xs.length;
  if (n < 3) return null;
  const mx = xs.reduce((a, b) => a + b, 0) / n, my = ys.reduce((a, b) => a + b, 0) / n;
  let sxx = 0, sxy = 0;
  for (let i = 0; i < n; i++) { sxx += (xs[i] - mx) ** 2; sxy += (xs[i] - mx) * (ys[i] - my); }
  return sxx > 0 ? sxy / sxx : null;
}

export function kinematics(cur: Sample, hist: Sample[], windowSec = 30): Kin {
  const win = [...hist.filter(h => h.ts < cur.ts && cur.ts - h.ts <= windowSec && !h.onGround), cur].filter(s => !s.onGround);
  const prev = hist.filter(h => h.ts < cur.ts).at(-1);
  // A position that would need far more than the reported speed to reach: not the same smooth path.
  let jump = false;
  if (prev) {
    const dt = cur.ts - prev.ts;
    if (dt > 0 && dt <= 120) {
      const kt = (distanceKm(prev.lat, prev.lon, cur.lat, cur.lon) / dt) * 3600 / 1.852;
      jump = kt > Math.max(cur.gs, prev.gs) * 1.8 + 60;
    }
  }
  if (cur.onGround) return { vs: 0, turnRate: null, trackSpread: 0, accel: null, spanSec: 0, samples: 0, jump, speedNoisy: false };

  const t = win.map(s => s.ts);
  const span = t.length ? t[t.length - 1] - t[0] : 0;
  const ok = win.length >= 3 && span >= 12;
  const vsFit = ok ? fit(t, win.map(s => s.alt)) : null;
  // unwrap tracks so 359° -> 001° is a 2° turn, not -358°
  const tracks: number[] = [];
  for (const s of win) {
    const last = tracks.at(-1);
    if (last == null) { tracks.push(s.track); continue; }
    let d = s.track - (((last % 360) + 360) % 360);
    if (d > 180) d -= 360; else if (d < -180) d += 360;
    tracks.push(last + d);
  }
  const turn = ok ? fit(t, tracks) : null;
  const acc = ok ? fit(t, win.map(s => s.gs)) : null;
  const spread = win.reduce((m, s) => Math.max(m, angleDiff(s.track, cur.track)), 0);
  const feedVs = cur.vs != null && cur.vs !== 0 ? cur.vs : null;
  const gss = win.map(s => s.gs).sort((a, b) => a - b);
  const med = gss.length ? gss[Math.floor(gss.length / 2)] : cur.gs;
  let speedNoisy = gss.some(g => Math.abs(g - med) > 0.2 * med + 10);
  if (ok && med > 0) {
    const first = win[0], last = win[win.length - 1];
    const measured = (distanceKm(first.lat, first.lon, last.lat, last.lon) / span) * 3600 / 1.852;
    if (Math.abs(measured - med) > 0.2 * med + 15) speedNoisy = true;
  }
  return {
    vs: vsFit != null ? vsFit * 60 : feedVs ?? (cur.vs === 0 && ok ? 0 : null),
    turnRate: turn,
    trackSpread: spread,
    accel: acc,
    spanSec: span,
    samples: win.length,
    jump,
    speedNoisy,
  };
}

/**
 * Whether straight-line projection of this aircraft is trustworthy enough to say when it will be nearest.
 * Needs: airborne at a real cruising/approach speed, a fresh position, at least ~12 s of steady history, no turn,
 * no strong speed change, no position jump. Landing, taking off and turning aircraft are never projected.
 */
export function predictable(cur: Sample, k: Kin, ageSec: number): boolean {
  return !cur.onGround && cur.gs >= 80 && ageSec <= 20 && k.samples >= 3 && k.spanSec >= 12
    && k.turnRate != null && Math.abs(k.turnRate) <= 0.6 && k.trackSpread <= 12
    && (k.accel == null || Math.abs(k.accel) <= 0.8) && !k.jump && !k.speedNoisy;
}
