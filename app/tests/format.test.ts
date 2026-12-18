import { describe, expect, it } from 'vitest';
import { DEFAULT_SETTINGS, KHI, withDefaults } from '../shared/defaults';
import { aircraftLine, anchorPhrase, metricSlots, placeLine, statusLine, statusInfo, title } from '../web/format';
import { decodeWx } from '../core/weather';
import { cleanName, airlineForFlight } from '../core/logos';
import { elevationDeg } from '../shared/geo';
import type { Flight } from '../shared/types';

const base: Flight = {
  id: 'x', hex: null, reg: null, typeCode: null, model: null, callsign: null, flightNumber: null, airline: null, operatedBy: null,
  origin: null, destination: null,
  pos: { lat: 24.9, lon: 67.1, alt: 3000, altAmsl: null, aglFt: null, gs: 200, track: 70, vs: -700, onGround: false, ts: 0, source: 'ADS-B' },
  geom: { from: 'viewer', fromLabel: 'you', distKm: 5, bearing: 45, elevation: 10, approaching: false, closestKm: null, closestInSec: null },
  phase: null, times: null, photo: null, pinned: false, rank: 3, rankReason: 'airborne',
};
const S = structuredClone(DEFAULT_SETTINGS);
const allText = (...xs: unknown[]) => JSON.stringify(xs);

describe('missing fields never print placeholders', () => {
  it('a flight with no identity, route or type produces no "null"/"undefined"', () => {
    const t = title(base, S.display, false);
    const out = allText(t, aircraftLine(base, S.display), placeLine(null, S.display), anchorPhrase(base, S), statusLine(base, S), metricSlots(base, S, 0));
    expect(out).not.toMatch(/null"|undefined|NaN|N\/A|Unknown/);
  });
  it('falls back to registration when there is no flight number or airline (cargo charters)', () => {
    const f = { ...base, reg: 'EX-47002', model: 'Boeing 747-412(BCF)' };
    expect(title(f, S.display, false).strong).toBe('EX-47002');
  });
});

describe('status', () => {
  it('overhead gives height and where to look', () => {
    const f = { ...base, rankReason: 'overhead', pos: { ...base.pos, alt: 4720, altAmsl: 4890 }, geom: { ...base.geom, bearing: 45, elevation: 40 } };
    expect(statusLine(f, S)).toBe('Overhead now · 4,900 ft · look northeast');
    // no local pressure known: the barometric value is approximate below 10,000 ft and says so
    expect(statusLine({ ...f, pos: { ...f.pos, altAmsl: null } }, S)).toBe('Overhead now · About 4,700 ft · look northeast');
    const airport = structuredClone(S); airport.tracking.mode = 'airport'; airport.tracking.viewer = null; airport.tracking.airport = KHI;
    expect(statusLine(f, airport)).toBe('Over KHI · 4,900 ft');
  });
  it('incoming says when and from where — and never "you" when watching an airport', () => {
    const f = { ...base, rankReason: 'incoming', geom: { ...base.geom, bearing: 270, closestInSec: 100, approaching: true } };
    expect(statusLine(f, S)).toBe('In from the west · nearest in 2 min');
    const airport = structuredClone(S); airport.tracking.mode = 'airport'; airport.tracking.viewer = null; airport.tracking.airport = KHI;
    expect(statusLine(f, airport)).toBe('Approaching KHI · 2 min');
    expect(statusLine({ ...f, phase: { code: 'final', label: 'Final approach, runway 25L', runway: '25L' } }, airport)).toBe('Final approach, runway 25L');
  });
  it('climb / descent trend follows the phase', () => {
    expect(statusInfo({ ...base, phase: { code: 'climbing', label: 'Climbing', runway: null } }, S)?.trend).toBe('up');
    expect(statusInfo({ ...base, phase: { code: 'final', label: 'Final approach', runway: null } }, S)?.trend).toBe('down');
    expect(statusInfo({ ...base, pos: { ...base.pos, onGround: true }, phase: { code: 'taxi-in', label: 'Taxiing in', runway: null } }, S)?.trend).toBe('ground');
  });
});

describe('anchor wording', () => {
  const dxb = { iata: 'DXB', icao: 'OMDB', name: 'Dubai International', city: 'Dubai', country: 'UAE', cc: 'ae', lat: 25.25, lon: 55.36, tz: 'Asia/Dubai' };
  it('arriving / departing relative to the anchor', () => {
    expect(anchorPhrase({ ...base, origin: dxb, destination: KHI }, S)).toBe('Arriving from Dubai');
    expect(anchorPhrase({ ...base, origin: KHI, destination: dxb }, S)).toBe('Departing to Dubai');
    expect(anchorPhrase({ ...base, origin: dxb, destination: { ...dxb, iata: 'DOH', icao: 'OTHH', city: 'Doha' } }, S)).toBeNull();
  });
});

describe('settings', () => {
  it('withDefaults keeps a cleared anchor and fills new fields', () => {
    const s = withDefaults({ tracking: { anchor: null }, display: { layout: 'journey' } });
    expect(s.tracking.anchor).toBeNull();
    expect(s.display.layout).toBe('journey');
    // retired layouts from earlier versions map to current ones
    expect(withDefaults({ display: { layout: 'retro' } }).display.layout).toBe('classic');
    expect(withDefaults({ display: { layout: 'strips' } }).display.layout).toBe('board');
    expect(s.display.units.speed).toBe('kt');
  });
});

describe('data hygiene', () => {
  it('strips livery notes from airline names', () => {
    expect(cleanName('Qatar Airways (25 Years of Excellence Sticker)')).toBe('Qatar Airways');
  });
  it('marketing airline comes from the flight number, operator is credited', () => {
    const r = airlineForFlight('EY296', { icao: 'GJT', name: 'GetJet Airlines', iata: 'GW' });
    expect(r.airline?.name).toBe('Etihad Airways');
    expect(r.operatedBy).toBe('GetJet Airlines');
    expect(airlineForFlight(null, { icao: null, name: 'Private owner', iata: null }).airline).toBeNull();
    const same = airlineForFlight('QR604', { icao: 'QTR', name: 'Qatar Airways', iata: 'QR' });
    expect(same.operatedBy).toBeNull();
  });
  it('decodes METAR weather groups', () => {
    expect(decodeWx('HZ')).toBe('Haze');
    expect(decodeWx('-RA')).toBe('Light rain');
    expect(decodeWx('TSRA')).toBe('Thunderstorm rain');
    expect(decodeWx('SHRA')).toBe('Rain showers');
    expect(decodeWx('VCFG')).toBe('Fog nearby');
  });
  it('elevation angle accounts for the curve of the Earth', () => {
    expect(elevationDeg(2, 4900)).toBeGreaterThan(36);
    expect(elevationDeg(300, 20000)).toBeLessThan(0); // 300 km away at FL200 is below the horizon
    expect(elevationDeg(300, 35000)).toBeLessThan(1); // and barely above it at FL350
  });
});

describe('landing aircraft', () => {
  const landing: Flight = { ...base, pos: { ...base.pos, alt: 0, gs: 112 }, rankReason: 'incoming', geom: { ...base.geom, closestInSec: 180 }, phase: { code: 'landing', label: 'Landing, runway 25L', runway: '25L' } };
  it('says it is landing, not "nearest in 3 min"', () => {
    const s = structuredClone(S); s.tracking.viewer = s.tracking.centre;
    expect(statusInfo(landing, s)?.text).toBe('Landing, runway 25L');
  });
  it('reads "Near the ground", not "0 ft", while FR24 still calls it airborne', () => {
    const s = structuredClone(S); s.display.metrics.slots = ['altitude']; s.display.metrics.adaptive = false;
    expect(metricSlots(landing, s, 0)[0].value).toBe('Near the ground');
  });
});
