import { describe, expect, it } from 'vitest';
import { backoffSec, tooFarBehind, dataStopped } from '../web/radio';
import { radioLabel } from '../web/radioLabel';

const base = { state: 'live', reason: null, muted: false, meter: true, level: 0, transmitting: false, quietFor: 0, retryIn: null, sleepAt: null, behind: 0, reconnects: 0 } as const;

describe('radio reconnect policy', () => {
  it('retries after 5, 15, 30 s, then every minute', () => {
    expect([0, 1, 2, 3, 9].map(backoffSec)).toEqual([5, 15, 30, 60, 60]);
  });
  it('catches up with live only when more than 45 s behind', () => {
    expect(tooFarBehind(null)).toBe(false);
    expect(tooFarBehind(30)).toBe(false);
    expect(tooFarBehind(46)).toBe(true);
  });
  it('treats the connection as dead only after 20 s without new data', () => {
    expect(dataStopped(0, 8000)).toBe(false); // a bursty feed pausing 8 s is fine
    expect(dataStopped(0, 21000)).toBe(true);
  });
});

describe('radio labels', () => {
  it('distinguishes quiet channel, buffering, feed down and verification', () => {
    expect(radioLabel({ ...base, transmitting: true })).toBe('Karachi ATC');
    expect(radioLabel({ ...base, quietFor: 200 })).toBe('Karachi ATC · quiet 3 min');
    expect(radioLabel({ ...base, state: 'buffering' })).toBe('Karachi ATC · buffering');
    expect(radioLabel({ ...base, state: 'unavailable', reason: 'down', retryIn: 30 })).toBe('Karachi ATC · feed down · retrying in 30 s');
    expect(radioLabel({ ...base, state: 'unavailable', reason: 'verify' })).toBe('Karachi ATC · LiveATC wants to verify this browser');
    expect(radioLabel({ ...base, muted: true, transmitting: true })).toBe('Karachi ATC · muted');
  });
});
