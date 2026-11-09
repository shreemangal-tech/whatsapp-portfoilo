import { describe, expect, it } from 'vitest';

import type { Doctor, Service } from '@clinic/contracts';

import {
  activeAssignedDoctorCount,
  bookingReadyAssignedDoctorCount,
  serviceDetailsError,
  serviceDoctorDraftError,
  serviceDoctorDrafts,
  serviceDoctorPayload,
  serviceReadiness,
  sortServices,
} from './service-runtime';

const activeDoctor: Doctor = {
  bookingMode: 'TIME_SLOT',
  bookingReady: true,
  setupIssues: [],
  id: '11111111-1111-4111-8111-111111111111',
  name: 'Dr Active',
  specialization: null,
  specializationCustom: null,
  specializationId: null,
  scheduleMode: 'CUSTOM',
  consultationFeeMinor: 50000,
  currency: 'INR',
  defaultSlotDurationMinutes: 30,
  bookingHorizonDays: null,
  leadTimeMinutes: null,
  isActive: true,
  services: [],
  weeklyScheduleCount: 1,
  createdAt: '2026-08-12T08:00:00.000Z',
  updatedAt: '2026-08-12T08:00:00.000Z',
};

const inactiveDoctor: Doctor = {
  bookingMode: 'TIME_SLOT',
  bookingReady: false,
  setupIssues: [],
  id: '22222222-2222-4222-8222-222222222222',
  name: 'Dr Inactive',
  specialization: null,
  specializationCustom: null,
  specializationId: null,
  scheduleMode: 'CUSTOM',
  consultationFeeMinor: 50000,
  currency: 'INR',
  defaultSlotDurationMinutes: 30,
  bookingHorizonDays: null,
  leadTimeMinutes: null,
  isActive: false,
  services: [],
  weeklyScheduleCount: 1,
  createdAt: '2026-08-12T08:00:00.000Z',
  updatedAt: '2026-08-12T08:00:00.000Z',
};

const doctors: Doctor[] = [activeDoctor, inactiveDoctor];
const activeAssignment: Service['doctors'][number] = {
  id: activeDoctor.id,
  name: activeDoctor.name,
  specialization: null,
  isActive: true,
  feeOverrideMinor: 75000,
  durationOverrideMinutes: 45,
};
const inactiveAssignment: Service['doctors'][number] = {
  id: inactiveDoctor.id,
  name: inactiveDoctor.name,
  specialization: null,
  isActive: false,
  feeOverrideMinor: null,
  durationOverrideMinutes: null,
};

const service: Service = {
  bookingReady: true,
  id: '33333333-3333-4333-8333-333333333333',
  name: 'Consultation',
  description: null,
  durationMinutes: 30,
  feeMinor: 100000,
  currency: 'INR',
  isActive: true,
  doctors: [activeAssignment, inactiveAssignment],
  createdAt: '2026-08-12T08:00:00.000Z',
  updatedAt: '2026-08-12T08:00:00.000Z',
};

describe('service runtime', () => {
  it('counts only active assigned doctors for readiness', () => {
    expect(activeAssignedDoctorCount(service)).toBe(1);
    expect(bookingReadyAssignedDoctorCount(service, doctors)).toBe(1);
    expect(serviceReadiness(service, doctors).label).toBe('Ready');
  });

  it('preserves doctor-specific overrides while showing normal money amounts', () => {
    const drafts = serviceDoctorDrafts(service, doctors);
    expect(drafts[0]).toMatchObject({
      assigned: true,
      feeOverride: '750',
      durationOverrideMinutes: '45',
    });
    expect(serviceDoctorPayload(drafts)[0]).toEqual({
      doctorId: activeDoctor.id,
      feeOverrideMinor: 75000,
      durationOverrideMinutes: 45,
    });
  });

  it('does not treat inactive-only assignments as booking-ready', () => {
    const inactiveOnly: Service = {
      ...service,
      doctors: [inactiveAssignment],
    };
    expect(serviceReadiness(inactiveOnly, doctors).label).toBe('Needs setup');
  });

  it('uses server readiness instead of inferring readiness from working-hour counts', () => {
    const doctorsWithoutHours: Doctor[] = [
      { ...activeDoctor, bookingReady: false, weeklyScheduleCount: 0 },
      inactiveDoctor,
    ];
    expect(
      serviceReadiness(
        { ...service, bookingReady: false },
        doctorsWithoutHours,
      ),
    ).toMatchObject({
      label: 'Needs setup',
      ready: false,
    });
  });

  it('keeps active services first and re-sorts names after local updates', () => {
    const inactive = {
      ...service,
      id: '44444444-4444-4444-8444-444444444444',
      isActive: false,
      name: 'Alpha',
    };
    const renamed = {
      ...service,
      id: '55555555-5555-4555-8555-555555555555',
      name: 'Zeta',
    };
    expect(
      sortServices([inactive, renamed, service]).map(({ id }) => id),
    ).toEqual([service.id, renamed.id, inactive.id]);
  });

  it('rejects money values that would need silent rounding', () => {
    expect(
      serviceDetailsError({
        durationMinutes: '30',
        fee: '499.999',
        name: 'Consultation',
      }),
    ).not.toBeNull();

    const drafts = serviceDoctorDrafts(service, doctors);
    const activeDraft = drafts.find(
      ({ doctorId }) => doctorId === activeDoctor.id,
    );
    if (activeDraft === undefined)
      throw new Error('Active doctor draft missing.');
    activeDraft.feeOverride = '750.001';
    expect(serviceDoctorDraftError(drafts)).not.toBeNull();
  });
});
