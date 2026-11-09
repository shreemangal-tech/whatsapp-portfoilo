import { describe, expect, it } from 'vitest';
import { deriveTokenSessions } from './token-sessions.js';
const base = {
  doctorId: 'configured-doctor',
  timezone: 'UTC',
  localDate: '2026-10-22',
  weeklySchedules: [
    { weekday: 4, startLocalTime: '13:00', endLocalTime: '15:00' },
    { weekday: 4, startLocalTime: '09:00', endLocalTime: '12:00' },
    { weekday: 3, startLocalTime: '09:00', endLocalTime: '12:00' },
  ],
  exceptions: [],
};
describe('shared token sessions', () => {
  it('derives ordered working ranges and ignores inactive/wrong-day ranges', () => {
    const rows = deriveTokenSessions({
      ...base,
      weeklySchedules: [
        ...base.weeklySchedules,
        {
          weekday: 4,
          startLocalTime: '16:00',
          endLocalTime: '17:00',
          isActive: false,
        },
      ],
    });
    expect(
      rows.map((row) => [row.startsAt.toISOString(), row.endsAt.toISOString()]),
    ).toEqual([
      ['2026-10-22T09:00:00.000Z', '2026-10-22T12:00:00.000Z'],
      ['2026-10-22T13:00:00.000Z', '2026-10-22T15:00:00.000Z'],
    ]);
  });
  it('applies CLOSED/custom exceptions and never falls back from incomplete custom hours', () => {
    const exception = {
      localDate: base.localDate,
      type: 'CLOSED' as const,
      customStartLocalTime: null,
      customEndLocalTime: null,
    };
    expect(deriveTokenSessions({ ...base, exceptions: [exception] })).toEqual(
      [],
    );
    expect(
      deriveTokenSessions({
        ...base,
        exceptions: [{ ...exception, type: 'CUSTOM_HOURS' }],
      }),
    ).toEqual([]);
    expect(
      deriveTokenSessions({
        ...base,
        exceptions: [
          {
            ...exception,
            type: 'CUSTOM_HOURS',
            customStartLocalTime: '10:00',
            customEndLocalTime: '11:00',
          },
        ],
      })[0]?.startsAt.toISOString(),
    ).toBe('2026-10-22T10:00:00.000Z');
  });
  it('keeps clinic-local dates across DST and fractional-hour zones', () => {
    const weeklySchedules = [
      { weekday: 0, startLocalTime: '09:00', endLocalTime: '12:00' },
    ];
    expect(
      deriveTokenSessions({
        ...base,
        localDate: '2026-11-01',
        timezone: 'America/New_York',
        weeklySchedules,
      })[0]?.startsAt.toISOString(),
    ).toBe('2026-11-01T14:00:00.000Z');
    expect(
      deriveTokenSessions({
        ...base,
        timezone: 'Asia/Kolkata',
      })[0]?.startsAt.toISOString(),
    ).toBe('2026-10-22T03:30:00.000Z');
  });
  it('rejects malformed dates/zones and keeps a date with no configured hours empty', () => {
    expect(() =>
      deriveTokenSessions({ ...base, localDate: '2026-02-30' }),
    ).toThrow('INVALID_TOKEN_QUEUE_INPUT');
    expect(() =>
      deriveTokenSessions({ ...base, timezone: 'Invalid/Zone' }),
    ).toThrow('INVALID_TOKEN_QUEUE_INPUT');
    expect(deriveTokenSessions({ ...base, weeklySchedules: [] })).toEqual([]);
  });
});
