import { describe, expect, it } from 'vitest';

import type { Doctor, Service } from '@clinic/contracts';

import { activeAssignedServiceCount, doctorReadiness } from './doctor-helpers';

const doctor: Doctor = {
  bookingMode: 'TIME_SLOT',
  bookingReady: true,
  setupIssues: [],
  bookingHorizonDays: null,
  consultationFeeMinor: 50000,
  createdAt: '2026-08-01T00:00:00.000Z',
  currency: 'INR',
  defaultSlotDurationMinutes: 30,
  id: '11111111-1111-4111-8111-111111111111',
  isActive: true,
  leadTimeMinutes: null,
  name: 'Dr Sharma',
  services: [
    {
      durationOverrideMinutes: null,
      feeOverrideMinor: null,
      id: '22222222-2222-4222-8222-222222222222',
      name: 'Consultation',
    },
  ],
  specialization: 'General Medicine',
  specializationCustom: null,
  specializationId: 'general-medicine',
  scheduleMode: 'CUSTOM',
  updatedAt: '2026-08-01T00:00:00.000Z',
  weeklyScheduleCount: 1,
};

const activeService: Service = {
  bookingReady: true,
  createdAt: '2026-08-01T00:00:00.000Z',
  currency: 'INR',
  description: null,
  doctors: [],
  durationMinutes: 30,
  feeMinor: 50000,
  id: '22222222-2222-4222-8222-222222222222',
  isActive: true,
  name: 'Consultation',
  updatedAt: '2026-08-01T00:00:00.000Z',
};

describe('doctor readiness', () => {
  it('treats only active assigned services as bookable', () => {
    expect(activeAssignedServiceCount(doctor, [activeService])).toBe(1);
    expect(
      activeAssignedServiceCount(doctor, [
        { ...activeService, isActive: false },
      ]),
    ).toBe(0);
  });

  it('is ready only with an active doctor, active service, and working hours', () => {
    expect(doctorReadiness(doctor, [activeService]).ready).toBe(true);
    expect(
      doctorReadiness({ ...doctor, bookingReady: false }, [activeService])
        .ready,
    ).toBe(false);
    expect(
      doctorReadiness(doctor, [{ ...activeService, isActive: false }]).ready,
    ).toBe(false);
    expect(
      doctorReadiness({ ...doctor, isActive: false }, [activeService]).ready,
    ).toBe(false);
  });
});
