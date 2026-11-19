import { describe, expect, it } from 'vitest';
import {
  filterPreferredSlots,
  parseBookingPreference,
  formatBookingPreference,
  isFutureBookingPreference,
} from './portfolio-booking-preference.js';

describe('Portfolio booking preferences', () => {
  const now = new Date('2026-11-17T20:00:00.000Z');

  it('retains broad time windows and rejects elapsed same-day requests', () => {
    expect(
      formatBookingPreference({ date: '2026-11-18', from: 720, until: 1020 }),
    ).toBe('2026-11-18 12:00–17:00');
    expect(
      formatBookingPreference({ date: '2026-11-18', from: 900, until: 901 }),
    ).toBe('2026-11-18 15:00');
    expect(
      isFutureBookingPreference(
        { date: '2026-11-17', from: 900, until: 901 },
        now,
        'UTC',
      ),
    ).toBe(false);
    expect(
      isFutureBookingPreference(
        { date: '2026-11-17', from: 1260, until: 1261 },
        now,
        'UTC',
      ),
    ).toBe(true);
    expect(
      isFutureBookingPreference(
        { date: '2026-11-17', from: 1020, until: 1440 },
        now,
        'UTC',
      ),
    ).toBe(true);
  });

  it('interprets tomorrow relative to the business timezone', () => {
    expect(
      parseBookingPreference('tomorrow evening', now, 'Asia/Kolkata'),
    ).toEqual({ date: '2026-11-19', from: 1020, until: 1440 });
    expect(
      parseBookingPreference('tomorrow evening', now, 'America/New_York'),
    ).toEqual({ date: '2026-11-18', from: 1020, until: 1440 });
  });

  it('asks for clarification when kal or the meridiem is ambiguous', () => {
    expect(
      parseBookingPreference('kal 3 baje meeting chahiye', now, 'Asia/Kolkata'),
    ).toBe('AMBIGUOUS');
    expect(parseBookingPreference('आज ३ बजे', now, 'Asia/Kolkata')).toBe(
      'AMBIGUOUS',
    );
    expect(
      parseBookingPreference('आज सुबह ३ बजे', now, 'Asia/Kolkata'),
    ).toEqual({ date: '2026-11-18', from: 180, until: 181 });
  });

  it('preserves both verified slots in a repeated DST hour', () => {
    const timezone = 'America/New_York';
    const date = new Date('2026-10-31T23:00:00.000Z');
    const preference = parseBookingPreference(
      'tomorrow at 1:30 am',
      date,
      timezone,
    );
    if (!preference || preference === 'AMBIGUOUS')
      throw new Error('Expected a preference.');
    expect(
      filterPreferredSlots(
        [
          '2026-11-01T05:30:00.000Z',
          '2026-11-01T06:30:00.000Z',
          '2026-11-01T07:30:00.000Z',
        ],
        timezone,
        preference,
      ),
    ).toEqual(['2026-11-01T05:30:00.000Z', '2026-11-01T06:30:00.000Z']);
    expect(parseBookingPreference('2026-10-30', date, timezone)).toBeNull();
  });
});
