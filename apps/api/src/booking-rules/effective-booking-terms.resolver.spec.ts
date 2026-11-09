import { describe, expect, it } from 'vitest';

import { EffectiveBookingTermsResolver } from './effective-booking-terms.resolver.js';

describe('EffectiveBookingTermsResolver', () => {
  const resolver = new EffectiveBookingTermsResolver();
  const defaults = {
    clinicCurrency: 'INR',
    doctorDefaultDurationMinutes: 20,
    doctorDefaultFeeMinor: 50_000,
  };

  it('uses doctor defaults when no service is selected', () => {
    expect(resolver.resolve(defaults)).toEqual({
      currency: 'INR',
      durationMinutes: 20,
      durationSource: 'DOCTOR_DEFAULT',
      feeMinor: 50_000,
      feeSource: 'DOCTOR_DEFAULT',
    });
  });

  it('uses service terms before doctor defaults', () => {
    expect(
      resolver.resolve({
        ...defaults,
        assignment: {
          durationOverrideMinutes: null,
          feeOverrideMinor: null,
          service: { durationMinutes: 30, feeMinor: 75_000 },
        },
      }),
    ).toEqual({
      currency: 'INR',
      durationMinutes: 30,
      durationSource: 'SERVICE',
      feeMinor: 75_000,
      feeSource: 'SERVICE',
    });
  });

  it('falls back independently when a service has no fee', () => {
    expect(
      resolver.resolve({
        ...defaults,
        assignment: {
          durationOverrideMinutes: null,
          feeOverrideMinor: null,
          service: { durationMinutes: 30, feeMinor: null },
        },
      }),
    ).toEqual({
      currency: 'INR',
      durationMinutes: 30,
      durationSource: 'SERVICE',
      feeMinor: 50_000,
      feeSource: 'DOCTOR_DEFAULT',
    });
  });

  it('uses doctor-service overrides before service terms', () => {
    expect(
      resolver.resolve({
        ...defaults,
        assignment: {
          durationOverrideMinutes: 45,
          feeOverrideMinor: 90_000,
          service: { durationMinutes: 30, feeMinor: 75_000 },
        },
      }),
    ).toEqual({
      currency: 'INR',
      durationMinutes: 45,
      durationSource: 'DOCTOR_SERVICE_OVERRIDE',
      feeMinor: 90_000,
      feeSource: 'DOCTOR_SERVICE_OVERRIDE',
    });
  });
});
