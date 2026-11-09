import { describe, expect, it } from 'vitest';
import { canTransitionTokenQueueEntry } from './token-queue-state-machine.js';

import {
  tokenQueueSessionListQuerySchema,
  tokenQueueSessionSchema,
} from './token-queue.js';

const doctorId = '11111111-1111-4111-8111-111111111111';

describe('token queue contracts', () => {
  it('enforces every queue transition including terminal immutability', () => {
    const statuses = [
      'WAITING',
      'CURRENT',
      'COMPLETED',
      'NO_SHOW',
      'CANCELLED',
    ] as const;
    const allowed = new Set([
      'WAITING:CURRENT',
      'WAITING:CANCELLED',
      'CURRENT:COMPLETED',
      'CURRENT:NO_SHOW',
      'CURRENT:CANCELLED',
    ]);
    for (const from of statuses)
      for (const to of statuses)
        expect(canTransitionTokenQueueEntry(from, to)).toBe(
          allowed.has(`${from}:${to}`),
        );
  });
  it('requires a doctor and local date when staff list sessions', () => {
    expect(
      tokenQueueSessionListQuerySchema.parse({
        doctorId,
        localDate: '2026-09-10',
      }),
    ).toEqual({ doctorId, localDate: '2026-09-10' });
    expect(
      tokenQueueSessionListQuerySchema.safeParse({ localDate: '2026-09-10' })
        .success,
    ).toBe(false);
  });

  it('rejects a queue session whose end does not follow its start', () => {
    expect(
      tokenQueueSessionSchema.safeParse({
        closedAt: null,
        doctorId,
        endsAt: '2026-09-10T09:00:00.000Z',
        id: '22222222-2222-4222-8222-222222222222',
        localDate: '2026-09-10',
        nextTokenNumber: 1,
        startsAt: '2026-09-10T09:00:00.000Z',
        status: 'OPEN',
        timezone: 'UTC',
      }).success,
    ).toBe(false);
  });
});
