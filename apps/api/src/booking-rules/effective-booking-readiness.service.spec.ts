import { describe, expect, it } from 'vitest';

import type { EffectiveBookingCandidate } from './effective-booking-policy.service.js';
import { EffectiveBookingReadinessService } from './effective-booking-readiness.service.js';

const now = new Date('2026-09-07T08:00:00.000Z');

function candidate(
  override: Partial<EffectiveBookingCandidate> = {},
): EffectiveBookingCandidate {
  return {
    bookingMode: 'TIME_SLOT',
    bookingHorizonDays: 7,
    breaks: [],
    doctorId: 'doctor-1',
    doctorName: 'Doctor One',
    exceptions: [],
    isBookable: true,
    leadTimeMinutes: 0,
    service: { id: 'service-1', isActive: true, name: 'Consultation' },
    terms: {
      currency: 'INR',
      durationMinutes: 30,
      durationSource: 'SERVICE',
      feeMinor: 50000,
      feeSource: 'SERVICE',
    },
    timezone: 'UTC',
    weeklySchedules: [
      {
        endLocalTime: '17:00',
        isActive: true,
        startLocalTime: '09:00',
        weekday: 1,
      },
    ],
    ...override,
  };
}

describe('EffectiveBookingReadinessService', () => {
  const readiness = new EffectiveBookingReadinessService();

  it('accepts weekly hours that can generate a slot', () => {
    expect(readiness.isReady(candidate(), now)).toBe(true);
  });

  it('accepts CUSTOM_HOURS-only availability', () => {
    expect(
      readiness.isReady(
        candidate({
          exceptions: [
            {
              customEndLocalTime: '14:00',
              customStartLocalTime: '10:00',
              localDate: '2026-09-08',
              type: 'CUSTOM_HOURS',
            },
          ],
          weeklySchedules: [],
        }),
        now,
      ),
    ).toBe(true);
  });

  it('rejects a horizon eliminated by CLOSED exceptions', () => {
    expect(
      readiness.isReady(
        candidate({
          bookingHorizonDays: 0,
          exceptions: [
            {
              customEndLocalTime: null,
              customStartLocalTime: null,
              localDate: '2026-09-07',
              type: 'CLOSED',
            },
          ],
        }),
        now,
      ),
    ).toBe(false);
  });

  it('rejects a schedule fully covered by a recurring break', () => {
    expect(
      readiness.isReady(
        candidate({
          bookingHorizonDays: 0,
          breaks: [
            { endLocalTime: '17:00', startLocalTime: '09:00', weekday: 1 },
          ],
        }),
        now,
      ),
    ).toBe(false);
  });

  it('rejects ranges shorter than the effective duration', () => {
    expect(
      readiness.isReady(
        candidate({
          bookingHorizonDays: 0,
          weeklySchedules: [
            {
              endLocalTime: '09:20',
              isActive: true,
              startLocalTime: '09:00',
              weekday: 1,
            },
          ],
        }),
        now,
      ),
    ).toBe(false);
  });

  it('scans past dates removed by lead time', () => {
    expect(
      readiness.isReady(
        candidate({
          bookingHorizonDays: 2,
          leadTimeMinutes: 1_440,
          weeklySchedules: [0, 1, 2, 3, 4, 5, 6].map((weekday) => ({
            endLocalTime: '17:00',
            isActive: true,
            startLocalTime: '09:00',
            weekday,
          })),
        }),
        now,
      ),
    ).toBe(true);
  });

  it('rejects inactive resources and accepts any-doctor when one is ready', () => {
    expect(readiness.isReady(candidate({ isBookable: false }), now)).toBe(
      false,
    );
    expect(
      readiness.filterReady(
        [candidate({ isBookable: false }), candidate({ doctorId: 'doctor-2' })],
        now,
      ),
    ).toHaveLength(1);
  });
});
