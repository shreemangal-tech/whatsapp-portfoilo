import { describe, expect, it } from 'vitest';

import {
  createScheduleExceptionSchema,
  replaceDoctorScheduleSchema,
  replaceDoctorScheduleRequestSchema,
  replaceDoctorOwnScheduleSchema,
  inheritedScheduleBreakIssues,
} from './schedule.js';

describe('schedule contracts', () => {
  it('requires inherited breaks to fit effective clinic hours on the same weekday', () => {
    const hours = [
      { weekday: 1, startLocalTime: '09:00', endLocalTime: '11:00' },
    ];
    expect(
      inheritedScheduleBreakIssues(
        [{ weekday: 1, startLocalTime: '10:00', endLocalTime: '10:30' }],
        hours,
      ),
    ).toEqual([]);
    expect(
      inheritedScheduleBreakIssues(
        [{ weekday: 2, startLocalTime: '10:00', endLocalTime: '10:30' }],
        hours,
      ),
    ).toMatchObject([
      { code: 'BREAK_OUTSIDE_EFFECTIVE_HOURS', path: ['breaks', '0'] },
    ]);
  });
  it('leaves an omitted HTTP mode unset for server-side preservation', () => {
    const value = replaceDoctorScheduleRequestSchema.parse({
      weeklySchedules: [],
      breaks: [],
    });
    expect(value.scheduleMode).toBeUndefined();
    expect(
      replaceDoctorScheduleSchema.parse({
        ...value,
        scheduleMode: 'INHERIT_CLINIC',
      }).scheduleMode,
    ).toBe('INHERIT_CLINIC');
  });
  it('rejects mode and identity selectors from Doctor own-schedule input', () => {
    expect(
      replaceDoctorOwnScheduleSchema.safeParse({
        weeklySchedules: [],
        breaks: [],
        scheduleMode: 'CUSTOM',
      }).success,
    ).toBe(false);
    expect(
      replaceDoctorOwnScheduleSchema.safeParse({
        weeklySchedules: [],
        breaks: [],
        doctorId: 'client-selected',
      }).success,
    ).toBe(false);
  });
  it('accepts explicit staff mode selection and rejects unknown fields', () => {
    expect(
      replaceDoctorScheduleRequestSchema.parse({
        scheduleMode: 'CUSTOM',
        weeklySchedules: [],
        breaks: [],
      }).scheduleMode,
    ).toBe('CUSTOM');
    expect(
      replaceDoctorScheduleRequestSchema.safeParse({
        weeklySchedules: [],
        breaks: [],
        clinicId: 'client-selected',
      }).success,
    ).toBe(false);
  });
  it('accepts multiple daily ranges with contained breaks', () => {
    expect(
      replaceDoctorScheduleSchema.safeParse({
        scheduleMode: 'CUSTOM',
        weeklySchedules: [
          { weekday: 1, startLocalTime: '09:00', endLocalTime: '12:00' },
          { weekday: 1, startLocalTime: '13:00', endLocalTime: '17:00' },
        ],
        breaks: [
          { weekday: 1, startLocalTime: '10:30', endLocalTime: '10:45' },
        ],
      }).success,
    ).toBe(true);
  });

  it('rejects overlapping hours and breaks outside availability', () => {
    expect(
      replaceDoctorScheduleSchema.safeParse({
        scheduleMode: 'CUSTOM',
        weeklySchedules: [
          { weekday: 1, startLocalTime: '09:00', endLocalTime: '12:00' },
          { weekday: 1, startLocalTime: '11:00', endLocalTime: '13:00' },
        ],
        breaks: [
          { weekday: 1, startLocalTime: '15:00', endLocalTime: '15:30' },
        ],
      }).success,
    ).toBe(false);
  });

  it('enforces exception-specific custom hour fields', () => {
    expect(
      createScheduleExceptionSchema.safeParse({
        localDate: '2026-08-10',
        type: 'CUSTOM_HOURS',
      }).success,
    ).toBe(false);
    expect(
      createScheduleExceptionSchema.safeParse({
        localDate: '2026-08-10',
        type: 'CLOSED',
        customStartLocalTime: '09:00',
      }).success,
    ).toBe(false);
  });
});
