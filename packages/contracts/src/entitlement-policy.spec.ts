import { describe, it, expect } from 'vitest';
import { planEntitlementSchema } from './plans.js';
import {
  effectivePlanFeatures,
  entitlementDenial,
  featuresForPermissions,
} from './entitlement-policy.js';

describe('Shared operational entitlement policy', () => {
  it('never adds unpurchased dependencies and removes unusable configured features', () => {
    expect(effectivePlanFeatures(['future_unknown_feature'])).toEqual([]);
    expect(effectivePlanFeatures(['appointments', 'patients'])).toEqual([
      'patients',
    ]);
    expect(
      effectivePlanFeatures([
        'appointments',
        'patients',
        'doctor_availability',
        'services',
      ]),
    ).toContain('appointments');
    expect(
      effectivePlanFeatures([
        'token_queue',
        'appointments',
        'patients',
        'services',
      ]),
    ).not.toContain('token_queue');
    expect(
      featuresForPermissions([
        'CLINIC_READ',
        'APPOINTMENT_READ',
        'APPOINTMENT_WRITE',
      ]),
    ).toEqual(['appointments']);
  });
  it('allows valid payment-due/grace subscriptions only within the half-open period', () => {
    const starts = Date.parse('2026-10-01T00:00:00.000Z');
    const ends = starts + 1000;
    for (const status of ['ACTIVE', 'PAYMENT_DUE', 'GRACE_PERIOD'] as const) {
      const entitlement = planEntitlementSchema.parse({
        source: 'SUBSCRIPTION',
        plan: null,
        features: ['patients'],
        doctorLimit: 1,
        receptionistLimit: 1,
        subscriptionStatus: status,
        subscriptionStartsAt: new Date(starts).toISOString(),
        subscriptionEndsAt: new Date(ends).toISOString(),
      });
      expect(
        entitlementDenial(entitlement, ['patients'], starts - 1),
      ).toMatchObject({ status: 'NOT_STARTED' });
      expect(entitlementDenial(entitlement, ['patients'], starts)).toBeNull();
      expect(entitlementDenial(entitlement, ['patients'], ends)).toMatchObject({
        status: 'EXPIRED',
      });
      expect(
        entitlementDenial(
          { ...entitlement, subscriptionStatus: 'SUSPENDED' },
          ['patients'],
          starts,
        ),
      ).toMatchObject({ status: 'SUSPENDED' });
    }
  });
  it('requires explicit legacy mode and treats plan features independently of staff grants', () => {
    const entitlement = planEntitlementSchema.parse({
      source: 'UNASSIGNED',
      plan: null,
      features: [],
      doctorLimit: null,
      receptionistLimit: null,
    });
    expect(entitlementDenial(entitlement, [])).toMatchObject({
      status: 'UNASSIGNED',
    });
    expect(
      entitlementDenial(
        {
          ...entitlement,
          source: 'LEGACY_FULL_ACCESS',
          features: ['patients'],
        },
        ['patients'],
      ),
    ).toBeNull();
    expect(
      entitlementDenial({ ...entitlement, source: 'LEGACY_FULL_ACCESS' }, [
        'patients',
      ]),
    ).toMatchObject({ feature: 'patients' });
  });
});
