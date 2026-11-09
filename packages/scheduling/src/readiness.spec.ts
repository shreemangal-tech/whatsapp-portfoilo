import { describe, expect, it } from 'vitest';
import { bookingReady, type ReadinessInput } from './readiness.js';

describe('shared booking readiness', () => {
  const input: ReadinessInput = {
    isBookable: true,
    timezone: 'UTC',
    durationMinutes: 30,
    bookingHorizonDays: 1,
    leadTimeMinutes: 0,
    weeklySchedules: [],
    breaks: [],
    exceptions: [
      {
        localDate: '2026-10-20',
        type: 'CUSTOM_HOURS',
        customStartLocalTime: '09:00',
        customEndLocalTime: '10:00',
      },
    ],
  };
  const now = new Date('2026-10-19T08:00:00Z');
  it('can discover configured custom-date hours inside the actual horizon', () => {
    expect(bookingReady(input, now)).toBe(true);
    expect(bookingReady({ ...input, bookingHorizonDays: 0 }, now)).toBe(false);
  });
  it('requires a real slot after duration, breaks, lead time and active state', () => {
    expect(bookingReady({ ...input, isBookable: false }, now)).toBe(false);
    expect(bookingReady({ ...input, durationMinutes: 120 }, now)).toBe(false);
    expect(bookingReady({ ...input, leadTimeMinutes: 60 * 48 }, now)).toBe(
      false,
    );
    expect(
      bookingReady(
        {
          ...input,
          breaks: [
            { weekday: 2, startLocalTime: '09:00', endLocalTime: '10:00' },
          ],
        },
        now,
      ),
    ).toBe(false);
  });
});
