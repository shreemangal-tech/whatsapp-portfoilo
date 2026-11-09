import { describe, expect, it } from 'vitest';
import {
  patientDirectoryPrevious,
  patientDirectoryUpcoming,
  patientHistory,
  patientPresentationStart,
} from './patient-history.js';
import {
  patientListQuerySchema,
  type PatientAppointmentSummary,
} from './patient.js';

const now = Date.parse('2026-10-19T10:00:00.000Z');
const record = (
  overrides: Partial<PatientAppointmentSummary> = {},
): PatientAppointmentSummary => ({
  id: '00000000-0000-4000-8000-000000000001',
  bookingMode: 'TIME_SLOT',
  bookingReference: 'SYNTHETIC',
  doctor: {
    id: '00000000-0000-4000-8000-000000000002',
    name: 'Configured doctor',
  },
  service: null,
  startAt: '2026-10-19T09:30:00.000Z',
  endAt: '2026-10-19T10:00:00.000Z',
  status: 'CONFIRMED',
  tokenQueue: null,
  ...overrides,
});
const token: PatientAppointmentSummary['tokenQueue'] = {
  queueSessionId: '00000000-0000-4000-8000-000000000003',
  tokenNumber: 3,
  status: 'WAITING',
  session: {
    startsAt: '2026-10-19T08:00:00.000Z',
    endsAt: '2026-10-19T12:00:00.000Z',
    timezone: 'UTC',
    status: 'OPEN',
  },
};
describe('shared patient operational history', () => {
  it('uses queue session presentation only for queue bookings and preserves missing-link fallback', () => {
    expect(
      patientPresentationStart(
        record({ bookingMode: 'TOKEN_QUEUE', tokenQueue: token }),
      ),
    ).toBe('2026-10-19T08:00:00.000Z');
    expect(patientPresentationStart(record({ tokenQueue: token }))).toBe(
      '2026-10-19T09:30:00.000Z',
    );
    expect(
      patientPresentationStart(record({ bookingMode: 'TOKEN_QUEUE' })),
    ).toBe('2026-10-19T09:30:00.000Z');
  });
  it('preserves directory start-time versus bounded-detail end-time boundaries', () => {
    const row = record();
    expect(patientDirectoryUpcoming(row, now)).toBe(false);
    expect(patientDirectoryPrevious(row, now)).toBe(true);
    expect(patientHistory([row], now).upcomingAppointments).toEqual([row]);
    expect(patientHistory([row], now).lastAppointment).toBeUndefined();
    expect(
      patientDirectoryUpcoming(
        record({ startAt: '2026-10-19T10:00:00.000Z' }),
        now,
      ),
    ).toBe(true);
    expect(
      patientDirectoryUpcoming(
        record({ bookingMode: 'TOKEN_QUEUE', tokenQueue: token }),
        now,
      ),
    ).toBe(true);
    expect(
      patientDirectoryUpcoming(
        record({ status: 'CANCELLED', startAt: '2026-10-19T11:00:00.000Z' }),
        now,
      ),
    ).toBe(false);
  });
  it('classifies cancelled future records separately and preserves distinct catalog references', () => {
    const cancelled = record({
      id: '00000000-0000-4000-8000-000000000004',
      startAt: '2026-10-19T11:00:00.000Z',
      endAt: '2026-10-19T11:30:00.000Z',
      status: 'CANCELLED',
    });
    const past = record({
      endAt: '2026-10-19T09:59:59.999Z',
      status: 'COMPLETED',
    });
    const history = patientHistory([cancelled, past], now);
    expect(history.upcomingAppointments).toEqual([]);
    expect(history.previousAppointments).toEqual([cancelled, past]);
    expect(history.lastAppointment?.id).toBe(past.id);
    expect(history.doctorsSeen).toEqual([past.doctor]);
    expect(history.servicesUsed).toEqual([]);
  });
  it('validates bounded optional search without accepting other resource selectors', () => {
    expect(patientListQuerySchema.parse({ search: '' })).toEqual({
      search: '',
    });
    expect(
      patientListQuerySchema.safeParse({ search: 'a'.repeat(101) }).success,
    ).toBe(false);
    expect(
      patientListQuerySchema.safeParse({ clinicId: 'client' }).success,
    ).toBe(false);
  });
});
