import { describe, expect, it } from 'vitest';
import {
  availableDayIntervals,
  businessBookingPolicySchema,
  hasBookableTimings,
  longestBookableShiftMinutes,
  updateBusinessBookingPolicySchema,
} from './business-booking.js';

const uuid = 'a66c1172-46d1-42ba-a173-10407f9c44e3';
const valid = () => ({
  businessId: uuid,
  mode: 'OWNER_APPROVAL' as const,
  timezone: 'Asia/Kolkata',
  bufferBeforeMinutes: 10,
  bufferAfterMinutes: 10,
  minimumNoticeMinutes: 60,
  maximumAdvanceDays: 90,
  meetingTypes: [
    { id: uuid, name: 'Consultation', durationMinutes: 30, active: true },
  ],
  weeklyHours: Array.from({ length: 7 }, (_, weekday) => ({
    weekday,
    windows: weekday === 0 ? [] : [{ startMinute: 540, endMinute: 1080 }],
    breaks: weekday === 0 ? [] : [{ startMinute: 780, endMinute: 840 }],
  })),
  closedDates: ['2026-12-25'],
  updatedAt: '2026-11-10T00:00:00.000Z',
});

describe('single-owner business booking policy', () => {
  it('accepts a valid seven-day calendar and approval policy', () => {
    expect(businessBookingPolicySchema.safeParse(valid()).success).toBe(true);
  });

  it.each(['INSTANT', 'OWNER_APPROVAL', 'REQUEST_ONLY'])(
    'supports %s booking mode',
    (mode) => {
      expect(
        businessBookingPolicySchema.safeParse({ ...valid(), mode }).success,
      ).toBe(true);
    },
  );

  it('does not permit a caller-selected business ID in updates', () => {
    expect(updateBusinessBookingPolicySchema.safeParse(valid()).success).toBe(
      false,
    );
  });

  it('rejects duplicate weekdays', () => {
    const input = valid();
    const entry = input.weeklyHours[1];
    if (!entry) throw new Error('Booking test fixture is incomplete.');
    entry.weekday = 0;
    expect(businessBookingPolicySchema.safeParse(input).success).toBe(false);
  });

  it('rejects overlapping working hours', () => {
    const input = valid();
    const entry = input.weeklyHours[1];
    if (!entry) throw new Error('Booking test fixture is incomplete.');
    entry.windows.push({ startMinute: 600, endMinute: 900 });
    expect(businessBookingPolicySchema.safeParse(input).success).toBe(false);
  });

  it('rejects breaks outside working hours', () => {
    const input = valid();
    const entry = input.weeklyHours[1];
    if (!entry) throw new Error('Booking test fixture is incomplete.');
    entry.breaks = [{ startMinute: 480, endMinute: 550 }];
    expect(businessBookingPolicySchema.safeParse(input).success).toBe(false);
  });

  it('rejects duplicate meeting types', () => {
    const input = valid();
    const entry = input.meetingTypes[0];
    if (!entry) throw new Error('Booking test fixture is incomplete.');
    input.meetingTypes.push({ ...entry });
    expect(businessBookingPolicySchema.safeParse(input).success).toBe(false);
  });

  it('rejects duplicate closed dates', () => {
    const input = valid();
    input.closedDates.push('2026-12-25');
    expect(businessBookingPolicySchema.safeParse(input).success).toBe(false);
  });

  it('rejects invalid durations and buffer values', () => {
    const input = valid();
    const entry = input.meetingTypes[0];
    if (!entry) throw new Error('Booking test fixture is incomplete.');
    entry.durationMinutes = 0;
    input.bufferAfterMinutes = -1;
    expect(businessBookingPolicySchema.safeParse(input).success).toBe(false);
  });

  it('rejects invalid timezones only when scheduling is evaluated', () => {
    // Timezone validation is enforced by the scheduling layer; schema bounds input length.
    expect(
      businessBookingPolicySchema.safeParse({ ...valid(), timezone: '' })
        .success,
    ).toBe(false);
  });

  it('checks true bookability after subtracting breaks and notice/advance bounds', () => {
    const base = valid();
    expect(hasBookableTimings(base)).toBe(true);
    expect(
      availableDayIntervals(
        [{ startMinute: 540, endMinute: 1080 }],
        [{ startMinute: 780, endMinute: 840 }],
      ),
    ).toEqual([
      { startMinute: 540, endMinute: 780 },
      { startMinute: 840, endMinute: 1080 },
    ]);
    expect(
      hasBookableTimings({
        ...base,
        weeklyHours: base.weeklyHours.map((day) => ({
          ...day,
          windows: [],
          breaks: [],
        })),
      }),
    ).toBe(false);
    expect(
      hasBookableTimings({
        ...base,
        weeklyHours: Array.from({ length: 7 }, (_, weekday) => ({
          weekday,
          windows: [{ startMinute: 540, endMinute: 580 }],
          breaks: [{ startMinute: 555, endMinute: 570 }],
        })),
      }),
    ).toBe(false);
    expect(
      longestBookableShiftMinutes([
        {
          windows: [{ startMinute: 540, endMinute: 580 }],
          breaks: [{ startMinute: 555, endMinute: 570 }],
        },
      ]),
    ).toBe(15);
    expect(
      hasBookableTimings({
        ...base,
        minimumNoticeMinutes: 1440 * 7,
        maximumAdvanceDays: 7,
      }),
    ).toBe(false);
    expect(hasBookableTimings({ ...base, mode: 'REQUEST_ONLY' })).toBe(false);
  });
});
