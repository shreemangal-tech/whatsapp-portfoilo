import { createHash, randomUUID } from 'node:crypto';
import { describe, expect, it, vi } from 'vitest';
import {
  buildBookingActionResult,
  validateBookingActionResults,
  type BookingActionResult,
} from './turn-booking-actions.js';

describe('booking action evidence receipts', () => {
  const clinicId = randomUUID();
  const turnId = randomUUID();
  const meetingId = randomUUID();
  const startsAt = '2026-12-03T13:00:00.000Z';
  const endsAt = '2026-12-03T13:30:00.000Z';

  it.each(['PENDING', 'CONFIRMED'] as const)(
    'validates an existing %s booking regardless of property insertion order',
    async (existingStatus) => {
      const base = {
        turnId,
        segmentId: 'booking',
        capability: 'CONFIRM_BOOKING',
        status: 'ALREADY_BOOKED_BY_CUSTOMER',
        existingStatus,
        meetingId,
        startsAt,
        endsAt,
      } satisfies Omit<BookingActionResult, 'evidenceId'>;
      const result = buildBookingActionResult(clinicId, base);
      // Explicitly reverse the two fields that caused the integration failure.
      const { meetingId: id, existingStatus: status, ...rest } = base;
      expect(
        buildBookingActionResult(clinicId, {
          ...rest,
          meetingId: id,
          existingStatus: status,
        }).evidenceId,
      ).toBe(result.evidenceId);
      const findFirst = vi.fn().mockResolvedValue({
        status: existingStatus,
        startsAt: new Date(startsAt),
        endsAt: new Date(endsAt),
      });
      const tx = { portfolioMeeting: { findFirst } } as never;
      await expect(
        validateBookingActionResults(tx, clinicId, turnId, [result]),
      ).resolves.toBe(true);
      await expect(
        validateBookingActionResults(tx, clinicId, turnId, [
          {
            ...result,
            existingStatus:
              existingStatus === 'PENDING' ? 'CONFIRMED' : 'PENDING',
          },
        ]),
      ).resolves.toBe(false);
      findFirst.mockResolvedValueOnce({
        status: 'CANCELLED',
        startsAt: new Date(startsAt),
        endsAt: new Date(endsAt),
      });
      await expect(
        validateBookingActionResults(tx, clinicId, turnId, [result]),
      ).resolves.toBe(false);
    },
  );

  it('preserves the digest of a previously valid schema-ordered receipt', () => {
    const base = {
      turnId,
      segmentId: 'booking',
      capability: 'CONFIRM_BOOKING',
      status: 'PENDING_OWNER_APPROVAL',
      meetingId,
      startsAt,
      endsAt,
    } satisfies Omit<BookingActionResult, 'evidenceId'>;
    const legacy =
      'action:' +
      createHash('sha256')
        .update(JSON.stringify([clinicId, base]))
        .digest('hex');
    expect(buildBookingActionResult(clinicId, base).evidenceId).toBe(legacy);
  });
});
