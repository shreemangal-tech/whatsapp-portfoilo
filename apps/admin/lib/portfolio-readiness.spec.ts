import { describe, expect, it } from 'vitest';
import { bookingReadiness, whatsappReady } from './portfolio-readiness';

const base = {
  mode: 'OWNER_APPROVAL',
  meetingTypes: [],
  weeklyHours: [],
  bufferBeforeMinutes: 0,
  bufferAfterMinutes: 0,
};

describe('portfolio setup readiness', () => {
  it('never treats an empty booking policy as configured', () => {
    expect(bookingReadiness(base as never).ready).toBe(false);
    expect(
      bookingReadiness({
        ...base,
        meetingTypes: [{ active: true, durationMinutes: 30 }],
      } as never).action,
    ).toBe('Set working hours');
  });

  it('requires active types and real working windows', () => {
    const type = { active: true, durationMinutes: 30 };
    const hours = [{ windows: [{ startMinute: 540, endMinute: 1020 }] }];
    expect(
      bookingReadiness({
        ...base,
        meetingTypes: [type],
        weeklyHours: hours,
      } as never).ready,
    ).toBe(true);
    expect(
      bookingReadiness({
        ...base,
        meetingTypes: [type],
        weeklyHours: [{ windows: [{ startMinute: 540, endMinute: 550 }] }],
      } as never).action,
    ).toBe('Extend working hours');
    expect(
      bookingReadiness({
        ...base,
        meetingTypes: [type],
        weeklyHours: [
          {
            windows: [{ startMinute: 540, endMinute: 580 }],
            breaks: [{ startMinute: 555, endMinute: 570 }],
          },
        ],
      } as never).action,
    ).toBe('Extend working hours');
    expect(
      bookingReadiness({
        ...base,
        minimumNoticeMinutes: 7 * 1440,
        maximumAdvanceDays: 7,
        meetingTypes: [type],
        weeklyHours: hours,
      } as never).action,
    ).toBe('Adjust notice rules');
  });

  it('makes inquiry-only explicit without promising bookings', () => {
    expect(
      bookingReadiness({ ...base, mode: 'REQUEST_ONLY' } as never).label,
    ).toBe('Inquiries only');
  });

  it('requires both connected Meta state and completed readiness gates', () => {
    expect(
      whatsappReady({ connectionStatus: 'CONNECTED', ready: false } as never),
    ).toBe(false);
    expect(
      whatsappReady({ connectionStatus: 'CONNECTED', ready: true } as never),
    ).toBe(true);
    expect(
      whatsappReady({ connectionStatus: 'PENDING', ready: true } as never),
    ).toBe(false);
  });
});
