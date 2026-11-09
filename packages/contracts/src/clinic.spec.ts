import { describe, expect, it } from 'vitest';

import {
  currencySchema,
  timezoneSchema,
  updateClinicOpeningHoursSchema,
  updateClinicProfileSchema,
} from './clinic.js';

describe('clinic opening-hours contract', () => {
  it('rejects three-letter values that are not ISO 4217 currencies', () => {
    expect(currencySchema.safeParse('INR').success).toBe(true);
    expect(currencySchema.safeParse('IND').success).toBe(false);
  });

  it('accepts separate ranges on the same weekday', () => {
    expect(
      updateClinicOpeningHoursSchema.safeParse({
        openingHours: [
          { endLocalTime: '12:00', startLocalTime: '09:00', weekday: 1 },
          { endLocalTime: '17:00', startLocalTime: '13:00', weekday: 1 },
        ],
      }).success,
    ).toBe(true);
  });

  it('rejects reversed and overlapping ranges', () => {
    expect(
      updateClinicOpeningHoursSchema.safeParse({
        openingHours: [
          { endLocalTime: '10:00', startLocalTime: '11:00', weekday: 1 },
          { endLocalTime: '12:00', startLocalTime: '09:30', weekday: 1 },
        ],
      }).success,
    ).toBe(false);
  });

  it('accepts IANA timezones and rejects unknown timezone strings', () => {
    expect(timezoneSchema.safeParse('America/Los_Angeles').success).toBe(true);
    expect(timezoneSchema.safeParse('Mars/Olympus_Mons').success).toBe(false);
  });

  it('accepts explicit reminder settings', () => {
    expect(
      updateClinicProfileSchema.parse({
        reminder24HourEnabled: false,
        reminder2HourEnabled: true,
      }),
    ).toEqual({
      reminder24HourEnabled: false,
      reminder2HourEnabled: true,
    });
  });
});
