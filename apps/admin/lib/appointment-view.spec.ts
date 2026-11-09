import { describe, expect, it } from 'vitest';

import {
  appointmentDateTimeLabel,
  appointmentDisplayStart,
  appointmentQuery,
  clinicLocalDateTime,
  clinicLocalToIso,
  dateInTimezone,
} from './appointment-view';

describe('appointment view helpers', () => {
  it('uses the public session and token for queue appointments', () => {
    const appointment = {
      bookingMode: 'TOKEN_QUEUE' as const,
      endAt: '2026-08-10T09:30:00.000Z',
      startAt: '2026-08-10T09:00:00.000Z',
      tokenQueue: {
        tokenNumber: 7,
        session: {
          endsAt: '2026-08-10T12:00:00.000Z',
          startsAt: '2026-08-10T10:00:00.000Z',
          timezone: 'UTC',
        },
      },
    };

    expect(appointmentDisplayStart(appointment)).toBe(
      '2026-08-10T10:00:00.000Z',
    );
    expect(appointmentDateTimeLabel(appointment, 'America/New_York')).toBe(
      '10 Aug 2026, 10:00 am–12:00 pm · Token 7',
    );
  });

  it('builds tenant-neutral appointment filters', () => {
    expect(
      appointmentQuery({
        dateFrom: '2026-08-07',
        dateTo: '2026-08-07',
        doctorId: 'doctor-id',
        status: 'CONFIRMED',
      }),
    ).toBe(
      'dateFrom=2026-08-07&dateTo=2026-08-07&doctorId=doctor-id&status=CONFIRMED',
    );
  });

  it('does not hide future appointments from the upcoming list', () => {
    expect(
      appointmentQuery({
        dateFrom: '2026-08-16',
        doctorId: '',
        status: '',
      }),
    ).toBe('dateFrom=2026-08-16');
  });

  it('uses the clinic timezone for date selection and rescheduling', () => {
    const instant = new Date('2026-08-08T01:30:00.000Z');
    expect(dateInTimezone(instant, 'America/Los_Angeles')).toBe('2026-08-07');
    expect(
      clinicLocalDateTime(instant.toISOString(), 'America/Los_Angeles'),
    ).toBe('2026-08-07T18:30');
    expect(clinicLocalToIso('2026-08-07T18:30', 'America/Los_Angeles')).toBe(
      instant.toISOString(),
    );
  });

  it('rejects nonexistent daylight-saving wall times', () => {
    expect(() =>
      clinicLocalToIso('2026-03-08T02:30', 'America/Los_Angeles'),
    ).toThrow('does not exist');
  });
});
