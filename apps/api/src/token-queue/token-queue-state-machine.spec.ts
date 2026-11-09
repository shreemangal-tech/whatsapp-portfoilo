import { describe, expect, it } from 'vitest';

import { canTransitionTokenQueueEntry } from './token-queue-state-machine.js';

describe('token queue state machine', () => {
  it('allows only queue lifecycle transitions', () => {
    expect(canTransitionTokenQueueEntry('WAITING', 'CURRENT')).toBe(true);
    expect(canTransitionTokenQueueEntry('WAITING', 'CANCELLED')).toBe(true);
    expect(canTransitionTokenQueueEntry('CURRENT', 'COMPLETED')).toBe(true);
    expect(canTransitionTokenQueueEntry('CURRENT', 'NO_SHOW')).toBe(true);
    expect(canTransitionTokenQueueEntry('CURRENT', 'CANCELLED')).toBe(true);
    expect(canTransitionTokenQueueEntry('WAITING', 'COMPLETED')).toBe(false);
    expect(canTransitionTokenQueueEntry('COMPLETED', 'CURRENT')).toBe(false);
    expect(canTransitionTokenQueueEntry('NO_SHOW', 'WAITING')).toBe(false);
  });
});
