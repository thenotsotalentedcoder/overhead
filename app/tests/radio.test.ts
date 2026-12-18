import { describe, expect, it } from 'vitest';
import { backoffSec, tooFarBehind } from '../web/radio';

describe('radio reconnect policy', () => {
  it('retries after 5, 15, 30 s, then every minute', () => {
    expect([0, 1, 2, 3, 9].map(backoffSec)).toEqual([5, 15, 30, 60, 60]);
  });
  it('catches up with the live edge once more than 20 s behind', () => {
    expect(tooFarBehind(null)).toBe(false);
    expect(tooFarBehind(8)).toBe(false);
    expect(tooFarBehind(21)).toBe(true);
  });
});
