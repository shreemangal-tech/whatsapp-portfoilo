import { describe, expect, it } from 'vitest';

import {
  createDoctorSchema,
  replaceDoctorServicesSchema,
  replaceServiceDoctorsSchema,
} from './catalog.js';

describe('catalog contracts', () => {
  it('validates doctor fee, duration, and policy overrides', () => {
    const result = createDoctorSchema.safeParse({
      bookingHorizonDays: 30,
      consultationFeeMinor: 15_000,
      defaultSlotDurationMinutes: 30,
      leadTimeMinutes: 60,
      name: 'Dr Test',
    });
    expect(result.success).toBe(true);
  });

  it('rejects duplicate doctor assignments', () => {
    const doctorId = '0b11713d-c97e-4c40-858d-3282d93ff5c2';
    expect(
      replaceServiceDoctorsSchema.safeParse({
        doctors: [{ doctorId }, { doctorId }],
      }).success,
    ).toBe(false);
  });

  it('rejects duplicate service assignments', () => {
    const serviceId = 'bcfe9020-9d01-4d9c-8d42-fb570716ded8';
    expect(
      replaceDoctorServicesSchema.safeParse({
        services: [{ serviceId }, { serviceId }],
      }).success,
    ).toBe(false);
  });
});
