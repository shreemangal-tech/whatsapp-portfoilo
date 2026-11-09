import { describe, expect, it } from 'vitest';

import { isFinalAttempt } from './outbound-message.worker.js';

describe('outbound message retry attempt boundary', () => {
  it('only reports the configured final attempt as exhausted', () => {
    expect(isFinalAttempt(0, 8)).toBe(false);
    expect(isFinalAttempt(6, 8)).toBe(false);
    expect(isFinalAttempt(7, 8)).toBe(true);
  });

  it('treats a job without an attempts option as a one-attempt job', () => {
    expect(isFinalAttempt(0, undefined)).toBe(true);
  });
});
