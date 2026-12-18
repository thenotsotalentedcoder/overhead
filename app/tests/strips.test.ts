import { describe, expect, it } from 'vitest';
import { DEFAULT_SETTINGS, KHI } from '../shared/defaults';
import { bays, purposeOf, stripData } from '../web/strips';
import { wakeCat } from '../web/wake';
import type { AirportRef, Flight, Settings } from '../shared/types';

const DXB: AirportRef = { iata: 'DXB', icao: 'OMDB', name: 'Dubai', city: 'Dubai', country: 'UAE', cc: 'ae', lat: 25.25, lon: 55.36, tz: 'Asia/Dubai' };
const DOH: AirportRef = { ...DXB, iata: 'DOH', icao: 'OTHH', city: 'Doha' };
const base: Flight = {
  id: 'x', hex: null, reg: 'A6-EGO', typeCode: 'B77W', model: null, callsign: 'UAE600', flightNumber: 'EK600', airline: null, operatedBy: null,
  origin: DXB, destination: KHI,
  pos: { lat: 24.9, lon: 67.1, alt: 3400, altAmsl: null, aglFt: null, gs: 168, track: 250, vs: -700, onGround: false, ts: 0, source: 'ADS-B' },
  geom: { from: 'centre', fromLabel: 'KHI', distKm: 9, bearing: 45, elevation: 10, approaching: true, closestKm: null, closestInSec: null },
  phase: { code: 'approach', label: 'On approach', runway: null }, times: { scheduledDeparture: null, scheduledArrival: null, takeoff: 1000, touchdown: null, estimatedDeparture: null, eta: 5000 },
  photo: null, pinned: false, rank: 3, rankReason: 'airborne',
};
const S: Settings = structuredClone(DEFAULT_SETTINGS);
S.tracking.anchor = KHI;

describe('flight strips', () => {
  it('colours by what the flight is, relative to the watched airport', () => {
    expect(purposeOf(base, KHI)).toBe('arr');
    expect(purposeOf({ ...base, origin: KHI, destination: DXB }, KHI)).toBe('dep');
    expect(purposeOf({ ...base, origin: DXB, destination: DOH }, KHI)).toBe('transit');
    expect(purposeOf({ ...base, origin: null, destination: null }, KHI)).toBe('local');
  });
  it('without a watched airport, says only what it can know (climbing / descending)', () => {
    expect(purposeOf(base, null)).toBe('arr'); // descending
    expect(purposeOf({ ...base, phase: { code: 'climbing', label: '', runway: null } }, null)).toBe('dep');
  });
  it('puts strips in bays by what the aircraft is doing now', () => {
    const fin = stripData({ ...base, phase: { code: 'final', label: '', runway: '25L' } }, S, 0);
    expect(fin.bay).toBe('runway');
    expect(fin.runway).toBe('25L');
    expect(stripData(base, S, 0).bay).toBe('inbound');
    expect(stripData({ ...base, pos: { ...base.pos, onGround: true, gs: 12 }, phase: { code: 'taxi-in', label: '', runway: null } }, S, 0).bay).toBe('ground');
  });
  it('writes the level in hundreds of feet, with type/wake and the right time', () => {
    const x = stripData(base, S, 0);
    expect(x.level).toBe('034');
    expect(x.type).toBe('B77W/H');
    expect(x.time?.label).toBe('ETA');
    const dep = stripData({ ...base, origin: KHI, destination: DXB, phase: { code: 'climbing', label: '', runway: null } }, S, 0);
    expect(dep.time?.label).toBe('ATD');
  });
  it('drops the registration when it is the callsign (light aircraft)', () => {
    expect(stripData({ ...base, reg: 'AP-BJV', callsign: 'APBJV' }, S, 0).reg).toBeNull();
  });
  it('orders inbound strips by arrival time and leaves out empty bays', () => {
    const g = bays([{ ...base, id: 'b', times: { ...base.times!, eta: 9000 } }, { ...base, id: 'a' }], S, 0);
    expect(g.map(b => b.key)).toEqual(['inbound']);
    expect(g[0].strips.map(s => s.id)).toEqual(['a', 'b']);
  });
  it('gives a wake category only for types it is sure of', () => {
    expect(wakeCat('A388')).toBe('J');
    expect(wakeCat('A20N')).toBe('M');
    expect(wakeCat('C172')).toBe('L');
    expect(wakeCat('ZZZZ')).toBeNull();
  });
});

import { inferAirlineIcao, resolveAirline } from '../core/logos';
describe('airline code missing from FR24', () => {
  it('reads it from the ICAO callsign, then the flight number', () => {
    expect(inferAirlineIcao('THA342', 'TG342')).toBe('THA');
    expect(resolveAirline(inferAirlineIcao('THA342', 'TG342'), 'Thai Airways', null)?.logo).not.toBeNull();
    expect(inferAirlineIcao(null, 'TG342')).toBe('THA');
    expect(inferAirlineIcao('PIA303', null)).toBe('PIA');
  });
  it('never guesses from a registration-style callsign or an unknown code', () => {
    expect(inferAirlineIcao('APBJV', null)).toBeNull();
    expect(inferAirlineIcao('ZZZ123', null)).toBeNull();
  });
});
