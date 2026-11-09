import { describe, expect, it } from 'vitest';

import type { DoctorSchedule } from '@clinic/contracts';

import {
  doctorScheduleValidationIssues,
  serializeDoctorSchedule,
} from './doctor-schedule-utils';

function schedule(overrides: Partial<DoctorSchedule> = {}): DoctorSchedule {
  return {
    breaks: [],
    clinicOpeningHours: [],
    doctorId: '11111111-1111-4111-8111-111111111111',
    exceptions: [],
    scheduleMode: 'CUSTOM',
    timezone: 'Asia/Kolkata',
    weeklySchedules: [
      {
        endLocalTime: '17:00',
        id: '22222222-2222-4222-8222-222222222222',
        isActive: true,
        startLocalTime: '09:00',
        weekday: 1,
      },
    ],
    ...overrides,
  };
}

describe('doctor schedule validation', () => {
  it('accepts a valid working period and contained break', () => {
    const value = schedule({
      breaks: [
        {
          endLocalTime: '14:00',
          id: '33333333-3333-4333-8333-333333333333',
          startLocalTime: '13:00',
          weekday: 1,
        },
      ],
    });
    expect(doctorScheduleValidationIssues(value)).toEqual([]);
  });

  it('rejects overlapping working periods', () => {
    const value = schedule({
      weeklySchedules: [
        {
          endLocalTime: '13:00',
          id: '22222222-2222-4222-8222-222222222222',
          isActive: true,
          startLocalTime: '09:00',
          weekday: 1,
        },
        {
          endLocalTime: '17:00',
          id: '44444444-4444-4444-8444-444444444444',
          isActive: true,
          startLocalTime: '12:30',
          weekday: 1,
        },
      ],
    });
    expect(doctorScheduleValidationIssues(value)).toContain(
      'Monday: working periods cannot overlap.',
    );
  });

  it('rejects a break outside working hours', () => {
    const value = schedule({
      breaks: [
        {
          endLocalTime: '19:00',
          id: '33333333-3333-4333-8333-333333333333',
          startLocalTime: '18:00',
          weekday: 1,
        },
      ],
    });
    expect(doctorScheduleValidationIssues(value)).toContain(
      'Monday: each break must sit inside working hours.',
    );
  });

  it('serializes schedule state independently of range order', () => {
    const first = schedule({
      weeklySchedules: [
        {
          endLocalTime: '17:00',
          id: '44444444-4444-4444-8444-444444444444',
          isActive: true,
          startLocalTime: '13:00',
          weekday: 1,
        },
        {
          endLocalTime: '12:00',
          id: '22222222-2222-4222-8222-222222222222',
          isActive: true,
          startLocalTime: '09:00',
          weekday: 1,
        },
      ],
    });
    const second = schedule({
      weeklySchedules: first.weeklySchedules.toReversed(),
    });
    expect(serializeDoctorSchedule(first)).toBe(
      serializeDoctorSchedule(second),
    );
  });
});
