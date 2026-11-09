import { describe, expect, it } from 'vitest';
import { subtractScheduleBreaks } from './local-ranges.js';

describe('published recurring schedule ranges', () => {
  it('splits a working range around breaks without changing the supplied data', () => {
    const range = Object.freeze({
      startLocalTime: '09:00',
      endLocalTime: '12:00',
    });
    const breaks = Object.freeze([
      Object.freeze({ startLocalTime: '10:00', endLocalTime: '10:30' }),
    ]);
    expect(subtractScheduleBreaks(range, breaks)).toEqual([
      { startLocalTime: '09:00', endLocalTime: '10:00' },
      { startLocalTime: '10:30', endLocalTime: '12:00' },
    ]);
    expect(range).toEqual({ startLocalTime: '09:00', endLocalTime: '12:00' });
  });
  it('clips overlapping/unsorted breaks to the range and removes fully covered hours', () => {
    const range = { startLocalTime: '09:00', endLocalTime: '12:00' };
    expect(
      subtractScheduleBreaks(range, [
        { startLocalTime: '11:00', endLocalTime: '13:00' },
        { startLocalTime: '08:00', endLocalTime: '10:00' },
        { startLocalTime: '09:30', endLocalTime: '10:30' },
      ]),
    ).toEqual([{ startLocalTime: '10:30', endLocalTime: '11:00' }]);
    expect(
      subtractScheduleBreaks(range, [
        { startLocalTime: '08:00', endLocalTime: '13:00' },
      ]),
    ).toEqual([]);
  });
  it('keeps adjacent and disjoint breaks from removing valid working hours', () => {
    expect(
      subtractScheduleBreaks(
        { startLocalTime: '09:00', endLocalTime: '12:00' },
        [
          { startLocalTime: '08:00', endLocalTime: '09:00' },
          { startLocalTime: '12:00', endLocalTime: '13:00' },
        ],
      ),
    ).toEqual([{ startLocalTime: '09:00', endLocalTime: '12:00' }]);
  });
});
