import { describe, expect, it } from 'vitest';

import {
  appointmentDetailActionPolicy,
  appointmentOperationalStatusClass,
  appointmentOperationalStatusLabel,
  canCancelAppointmentFromDetails,
  canUseStandardAppointmentActions,
  doctorBookingModeLabel,
  getActiveDoctors,
  initialDoctorFocus,
  visibleDayDoctors,
} from './appointments-unified-runtime';

const activeTimeDoctor = {
  bookingMode: 'TIME_SLOT' as const,
  id: 'time-doctor',
  isActive: true,
  name: 'Dr Time',
};
const activeQueueDoctor = {
  bookingMode: 'TOKEN_QUEUE' as const,
  id: 'queue-doctor',
  isActive: true,
  name: 'Dr Queue',
};
const inactiveDoctor = {
  bookingMode: 'TIME_SLOT' as const,
  id: 'old-doctor',
  isActive: false,
  name: 'Dr Old',
};

function appointment(
  overrides: Partial<{
    bookingMode: 'TIME_SLOT' | 'TOKEN_QUEUE';
    status: 'HELD' | 'CONFIRMED' | 'COMPLETED' | 'CANCELLED' | 'NO_SHOW';
    tokenQueue: null | {
      queueSessionId: string;
      tokenNumber: number;
      status: 'WAITING' | 'CURRENT' | 'COMPLETED' | 'CANCELLED' | 'NO_SHOW';
      session: {
        startsAt: string;
        endsAt: string;
        timezone: string;
        status: 'OPEN' | 'CLOSED';
      };
    };
  }> = {},
) {
  return {
    bookingMode: overrides.bookingMode ?? ('TIME_SLOT' as const),
    status: overrides.status ?? ('CONFIRMED' as const),
    tokenQueue: overrides.tokenQueue ?? null,
  };
}

function queue(
  status: 'WAITING' | 'CURRENT' | 'COMPLETED' | 'CANCELLED' | 'NO_SHOW',
) {
  return {
    queueSessionId: 'session-id',
    tokenNumber: 7,
    status,
    session: {
      endsAt: '2026-09-10T06:00:00.000Z',
      startsAt: '2026-09-10T04:00:00.000Z',
      status: 'OPEN' as const,
      timezone: 'Asia/Kolkata',
    },
  };
}

describe('unified appointments runtime', () => {
  it('focuses the only active doctor even when historical inactive doctors remain', () => {
    expect(initialDoctorFocus([inactiveDoctor, activeQueueDoctor])).toBe(
      'queue-doctor',
    );
    expect(getActiveDoctors([inactiveDoctor, activeQueueDoctor])).toEqual([
      activeQueueDoctor,
    ]);
  });

  it('keeps the clinic-wide view when multiple doctors are active', () => {
    expect(initialDoctorFocus([activeTimeDoctor, activeQueueDoctor])).toBe('');
  });

  it('keeps an explicitly selected inactive doctor visible for history', () => {
    expect(
      visibleDayDoctors(
        [activeTimeDoctor, activeQueueDoctor, inactiveDoctor],
        inactiveDoctor.id,
      ),
    ).toEqual([inactiveDoctor]);
    expect(
      visibleDayDoctors(
        [activeTimeDoctor, activeQueueDoctor, inactiveDoctor],
        '',
      ),
    ).toEqual([activeTimeDoctor, activeQueueDoctor]);
  });

  it('labels each booking model in receptionist language', () => {
    expect(doctorBookingModeLabel('TIME_SLOT')).toBe('Time slots');
    expect(doctorBookingModeLabel('TOKEN_QUEUE')).toBe('Token queue');
  });

  it('keeps standard appointment actions for time-slot appointments', () => {
    const record = appointment();
    expect(canUseStandardAppointmentActions(record)).toBe(true);
    expect(canCancelAppointmentFromDetails(record)).toBe(true);
  });

  it.each([
    ['HELD', 'confirm', true, false, true],
    ['CONFIRMED', 'complete', true, true, true],
    ['COMPLETED', null, false, false, false],
    ['CANCELLED', null, false, false, false],
    ['NO_SHOW', null, false, false, false],
  ] as const)(
    'maps %s fixed-time state to only its permitted detail actions',
    (status, primaryAction, canReschedule, canNoShow, canCancel) => {
      expect(
        appointmentDetailActionPolicy({
          ...appointment({ status }),
          service: { id: 'service-id', name: 'Consultation' },
        }),
      ).toEqual({ canCancel, canNoShow, canReschedule, primaryAction });
    },
  );

  it('keeps token-queue actions on the live queue and only permits waiting cancellation', () => {
    expect(
      appointmentDetailActionPolicy({
        ...appointment({
          bookingMode: 'TOKEN_QUEUE',
          tokenQueue: queue('WAITING'),
        }),
        service: { id: 'service-id', name: 'Consultation' },
      }),
    ).toEqual({
      canCancel: true,
      canNoShow: false,
      canReschedule: false,
      primaryAction: null,
    });
    expect(
      appointmentDetailActionPolicy({
        ...appointment({
          bookingMode: 'TOKEN_QUEUE',
          tokenQueue: queue('CURRENT'),
        }),
        service: { id: 'service-id', name: 'Consultation' },
      }),
    ).toEqual({
      canCancel: false,
      canNoShow: false,
      canReschedule: false,
      primaryAction: null,
    });
  });

  it('blocks generic complete and no-show actions for live token appointments', () => {
    const waiting = appointment({
      bookingMode: 'TOKEN_QUEUE',
      tokenQueue: queue('WAITING'),
    });
    const current = appointment({
      bookingMode: 'TOKEN_QUEUE',
      tokenQueue: queue('CURRENT'),
    });

    expect(canUseStandardAppointmentActions(waiting)).toBe(false);
    expect(canUseStandardAppointmentActions(current)).toBe(false);
    expect(canCancelAppointmentFromDetails(waiting)).toBe(true);
    expect(canCancelAppointmentFromDetails(current)).toBe(false);
  });

  it('fails closed when token queue data is unavailable', () => {
    const inconsistent = appointment({
      bookingMode: 'TOKEN_QUEUE',
      tokenQueue: null,
    });

    expect(canUseStandardAppointmentActions(inconsistent)).toBe(false);
    expect(canCancelAppointmentFromDetails(inconsistent)).toBe(false);
  });

  it('blocks standard actions for finalized token appointments', () => {
    for (const status of ['COMPLETED', 'NO_SHOW'] as const) {
      const record = appointment({
        bookingMode: 'TOKEN_QUEUE',
        status,
        tokenQueue: queue(status),
      });
      expect(canUseStandardAppointmentActions(record)).toBe(false);
      expect(canCancelAppointmentFromDetails(record)).toBe(false);
    }
  });

  it('uses queue state as the visible operational status', () => {
    const current = appointment({
      bookingMode: 'TOKEN_QUEUE',
      tokenQueue: queue('CURRENT'),
    });
    expect(appointmentOperationalStatusLabel(current)).toBe('Now serving');
    expect(appointmentOperationalStatusClass(current)).toBe('status-current');
  });

  it('does not expose cancellation for already finished appointments', () => {
    expect(
      canCancelAppointmentFromDetails(appointment({ status: 'COMPLETED' })),
    ).toBe(false);
    expect(
      canCancelAppointmentFromDetails(
        appointment({
          bookingMode: 'TOKEN_QUEUE',
          status: 'CONFIRMED',
          tokenQueue: queue('COMPLETED'),
        }),
      ),
    ).toBe(false);
  });
});
