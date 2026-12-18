export const R_EARTH_KM = 6371.0088;
const toRad = (d: number) => (d * Math.PI) / 180;
const toDeg = (r: number) => (r * 180) / Math.PI;

export function distanceKm(aLat: number, aLon: number, bLat: number, bLon: number): number {
  const dLat = toRad(bLat - aLat), dLon = toRad(bLon - aLon);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(aLat)) * Math.cos(toRad(bLat)) * Math.sin(dLon / 2) ** 2;
  return 2 * R_EARTH_KM * Math.asin(Math.min(1, Math.sqrt(h)));
}

export function bearingDeg(aLat: number, aLon: number, bLat: number, bLon: number): number {
  const y = Math.sin(toRad(bLon - aLon)) * Math.cos(toRad(bLat));
  const x = Math.cos(toRad(aLat)) * Math.sin(toRad(bLat)) - Math.sin(toRad(aLat)) * Math.cos(toRad(bLat)) * Math.cos(toRad(bLon - aLon));
  return (toDeg(Math.atan2(y, x)) + 360) % 360;
}

/** Elevation angle of an aircraft above the observer's horizon, with Earth-curvature drop. */
export function elevationDeg(groundKm: number, heightAboveObserverFt: number): number {
  const h = heightAboveObserverFt * 0.0003048; // km
  const drop = (groundKm * groundKm) / (2 * R_EARTH_KM);
  return toDeg(Math.atan2(h - drop, Math.max(groundKm, 0.001)));
}

/** Point reached from (lat, lon) after travelling distKm on initial bearing. */
export function destination(lat: number, lon: number, bearing: number, distKm: number): { lat: number; lon: number } {
  const d = distKm / R_EARTH_KM, b = toRad(bearing), p1 = toRad(lat), l1 = toRad(lon);
  const p2 = Math.asin(Math.sin(p1) * Math.cos(d) + Math.cos(p1) * Math.sin(d) * Math.cos(b));
  const l2 = l1 + Math.atan2(Math.sin(b) * Math.sin(d) * Math.cos(p1), Math.cos(d) - Math.sin(p1) * Math.sin(p2));
  return { lat: toDeg(p2), lon: ((toDeg(l2) + 540) % 360) - 180 };
}

/** Local east/north (km) of b relative to a — accurate enough within ~100 km. */
export function enu(aLat: number, aLon: number, bLat: number, bLon: number): { e: number; n: number } {
  const n = toRad(bLat - aLat) * R_EARTH_KM;
  const e = toRad(bLon - aLon) * R_EARTH_KM * Math.cos(toRad((aLat + bLat) / 2));
  return { e, n };
}

/**
 * Straight-line closest approach of a moving point to the origin.
 * `inSec` is the true time of closest approach (0 when moving away); `withinWindow` says whether that moment is
 * inside the window. Beyond the window the aircraft is still approaching at the window's end: the nearest point
 * and its time are unknown to the window, so they must not be reported (an earlier version clamped the time to
 * the window and reported "nearest in 4 min" for aircraft 5-6 min away).
 * `kmAtWindow` is the distance at the end of the window (used to ask "will it be inside the circle by then").
 */
export function closestApproach(pos: { e: number; n: number }, trackDeg: number, speedKt: number, windowSec: number): { km: number; inSec: number; withinWindow: boolean; kmAtWindow: number } {
  const v = (speedKt * 1.852) / 3600; // km/s
  const ve = v * Math.sin(toRad(trackDeg)), vn = v * Math.cos(toRad(trackDeg));
  const vv = ve * ve + vn * vn;
  const t = Math.max(0, vv > 0 ? -(pos.e * ve + pos.n * vn) / vv : 0);
  const at = (s: number) => Math.hypot(pos.e + ve * s, pos.n + vn * s);
  return { km: at(t), inSec: t, withinWindow: t <= windowSec, kmAtWindow: at(Math.min(t, windowSec)) };
}

export function angleDiff(a: number, b: number): number {
  return Math.abs(((a - b + 540) % 360) - 180);
}

const CARDINALS = ['N', 'NNE', 'NE', 'ENE', 'E', 'ESE', 'SE', 'SSE', 'S', 'SSW', 'SW', 'WSW', 'W', 'WNW', 'NW', 'NNW'];
const CARDINAL_WORDS = ['north', 'north-northeast', 'northeast', 'east-northeast', 'east', 'east-southeast', 'southeast', 'south-southeast', 'south', 'south-southwest', 'southwest', 'west-southwest', 'west', 'west-northwest', 'northwest', 'north-northwest'];
export const cardinal = (deg: number) => CARDINALS[Math.round(((deg % 360) + 360) % 360 / 22.5) % 16];
export const cardinalWord = (deg: number) => CARDINAL_WORDS[Math.round(((deg % 360) + 360) % 360 / 22.5) % 16];
