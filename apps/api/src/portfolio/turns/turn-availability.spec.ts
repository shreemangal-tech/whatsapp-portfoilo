import { describe, expect, it } from 'vitest';
import { availabilityStillValid } from './turn-availability.js';

describe('Live calendar evidence', () => {
  it('keeps an offered choice valid when unrelated slots change', () => {
    expect(availabilityStillValid(['a', 'b'], ['a', 'c'], ['a'])).toBe(true);
  });
  it('rejects any lost or invented offered choice', () => {
    expect(availabilityStillValid(['a', 'b'], ['a'], ['a', 'b'])).toBe(false);
    expect(availabilityStillValid(['a'], ['b'], ['b'])).toBe(false);
  });
  it('retains the full snapshot check for claims without displayed offers', () => {
    expect(availabilityStillValid([], ['a'], [])).toBe(false);
    expect(availabilityStillValid(['a'], ['a'], [])).toBe(true);
  });
});
