import { describe, expect, it } from 'vitest';
import { reminderSchedule } from './reminder-policy.js';

describe('shared reminder schedule policy', () => {
  const input = {
    status: 'CONFIRMED',
    allowed: true,
    anchorMillis: Date.parse('2026-10-20T09:00:00Z'),
    nowMillis: Date.parse('2026-10-18T09:00:00Z'),
    reminder24HourEnabled: true,
    reminder2HourEnabled: true,
  };
  it('computes both enabled UTC schedules without changing the appointment anchor', () => {
    expect(reminderSchedule(input)).toEqual([
      { reminderType: '24_HOUR', scheduledFor: '2026-10-19T09:00:00.000Z' },
      { reminderType: '2_HOUR', scheduledFor: '2026-10-20T07:00:00.000Z' },
    ]);
  });
  it('excludes elapsed/equal times and applies current flags', () => {
    expect(
      reminderSchedule({ ...input, nowMillis: input.anchorMillis - 7200000 }),
    ).toEqual([]);
    expect(
      reminderSchedule({ ...input, reminder24HourEnabled: false }).map(
        (row) => row.reminderType,
      ),
    ).toEqual(['2_HOUR']);
  });
  it('requires both a confirmed appointment and a permitted plan', () => {
    expect(reminderSchedule({ ...input, status: 'HELD' })).toEqual([]);
    expect(reminderSchedule({ ...input, status: 'CANCELLED' })).toEqual([]);
    expect(reminderSchedule({ ...input, allowed: false })).toEqual([]);
  });
});
