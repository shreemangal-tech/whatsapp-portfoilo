import { describe, expect, it } from 'vitest';

import { SlotEngine, type SlotEngineInput } from './slot-engine.js';

const engine = new SlotEngine();

function input(overrides: Partial<SlotEngineInput> = {}): SlotEngineInput {
  return {
    appointments: [],
    bookingHorizonDays: 30,
    breaks: [],
    durationMinutes: 30,
    leadTimeMinutes: 0,
    localDate: '2026-08-10',
    now: new Date('2026-08-09T12:00:00.000Z'),
    timezone: 'UTC',
    weeklySchedules: [
      {
        endLocalTime: '11:00',
        startLocalTime: '09:00',
        weekday: 1,
      },
    ],
    ...overrides,
  };
}

describe('SlotEngine', () => {
  it('generates duration-aligned slots from weekly ranges', () => {
    expect(engine.generate(input()).map((slot) => slot.startLocalTime)).toEqual(
      ['09:00', '09:30', '10:00', '10:30'],
    );
  });

  it('removes slots that overlap breaks', () => {
    const slots = engine.generate(
      input({
        breaks: [
          { endLocalTime: '10:15', startLocalTime: '09:45', weekday: 1 },
        ],
      }),
    );
    expect(slots.map((slot) => slot.startLocalTime)).toEqual([
      '09:00',
      '10:30',
    ]);
  });

  it('returns no slots for doctor leave and replaces hours for a custom day', () => {
    expect(
      engine.generate(
        input({
          exception: {
            customEndLocalTime: null,
            customStartLocalTime: null,
            localDate: '2026-08-10',
            type: 'CLOSED',
          },
        }),
      ),
    ).toEqual([]);
    expect(
      engine
        .generate(
          input({
            exception: {
              customEndLocalTime: '15:00',
              customStartLocalTime: '14:00',
              localDate: '2026-08-10',
              type: 'CUSTOM_HOURS',
            },
          }),
        )
        .map((slot) => slot.startLocalTime),
    ).toEqual(['14:00', '14:30']);
  });

  it('enforces lead time and booking horizon in clinic time', () => {
    expect(
      engine
        .generate(
          input({
            leadTimeMinutes: 90,
            localDate: '2026-08-09',
            now: new Date('2026-08-09T08:00:00.000Z'),
            weeklySchedules: [
              {
                endLocalTime: '11:00',
                startLocalTime: '09:00',
                weekday: 0,
              },
            ],
          }),
        )
        .map((slot) => slot.startLocalTime),
    ).toEqual(['09:30', '10:00', '10:30']);
    expect(
      engine.generate(
        input({ bookingHorizonDays: 0, localDate: '2026-08-10' }),
      ),
    ).toEqual([]);
  });

  it('blocks HELD and CONFIRMED overlaps but releases cancelled slots', () => {
    const baseAppointment = {
      endAt: new Date('2026-08-10T10:00:00.000Z'),
      startAt: new Date('2026-08-10T09:30:00.000Z'),
    };
    expect(
      engine
        .generate(
          input({
            appointments: [
              { ...baseAppointment, status: 'HELD' },
              {
                endAt: new Date('2026-08-10T10:30:00.000Z'),
                startAt: new Date('2026-08-10T10:00:00.000Z'),
                status: 'CONFIRMED',
              },
            ],
          }),
        )
        .map((slot) => slot.startLocalTime),
    ).toEqual(['09:00', '10:30']);
    expect(
      engine
        .generate(
          input({
            appointments: [{ ...baseAppointment, status: 'CANCELLED' }],
          }),
        )
        .map((slot) => slot.startLocalTime),
    ).toContain('09:30');
  });

  it('converts clinic-local slots to UTC across offsets', () => {
    const [slot] = engine.generate(
      input({
        localDate: '2026-08-10',
        timezone: 'Asia/Kolkata',
        weeklySchedules: [
          {
            endLocalTime: '09:30',
            startLocalTime: '09:00',
            weekday: 1,
          },
        ],
      }),
    );
    expect(slot?.startAt.toISOString()).toBe('2026-08-10T03:30:00.000Z');
  });

  it('skips nonexistent DST wall times and keeps real appointment duration', () => {
    const slots = engine.generate(
      input({
        localDate: '2026-03-08',
        now: new Date('2026-03-01T00:00:00.000Z'),
        timezone: 'America/Los_Angeles',
        weeklySchedules: [
          {
            endLocalTime: '04:00',
            startLocalTime: '01:30',
            weekday: 0,
          },
        ],
      }),
    );
    expect(slots.map((slot) => slot.startLocalTime)).toEqual([
      '01:30',
      '03:00',
      '03:30',
    ]);
    expect(
      slots.every(
        (slot) => slot.endAt.getTime() - slot.startAt.getTime() === 1_800_000,
      ),
    ).toBe(true);
  });

  it('does not let local-day slots leak across midnight', () => {
    const slots = engine.generate(
      input({
        durationMinutes: 30,
        weeklySchedules: [
          {
            endLocalTime: '23:59',
            startLocalTime: '23:30',
            weekday: 1,
          },
        ],
      }),
    );
    expect(slots).toEqual([]);
  });
});
