import { describe, expect, it } from 'vitest';

import {
  clinicSubscriptionSchema,
  createClinicSubscriptionSchema,
  createPlanSchema,
  planEntitlementSchema,
  planFeatureKeyValues,
  updateClinicSubscriptionSchema,
  updatePlanSchema,
} from './plans.js';

describe('plan contracts', () => {
  it('accepts a valid custom plan and the complete feature catalog', () => {
    const plan = createPlanSchema.parse({
      billingPeriod: 'MONTHLY',
      code: 'growth_plus',
      currency: 'INR',
      doctorLimit: 5,
      features: [...planFeatureKeyValues],
      name: 'Growth Plus',
      priceMinor: 250000,
      receptionistLimit: 3,
    });

    expect(plan.code).toBe('growth_plus');
    expect(plan.features).toHaveLength(planFeatureKeyValues.length);
  });

  it('rejects duplicate and unknown plan features', () => {
    const duplicate = createPlanSchema.safeParse({
      code: 'STARTER',
      currency: 'INR',
      doctorLimit: 1,
      features: ['appointments', 'appointments'],
      name: 'Starter',
      priceMinor: 99900,
      receptionistLimit: 1,
    });
    expect(duplicate.success).toBe(false);

    const unknown = createPlanSchema.safeParse({
      code: 'STARTER',
      currency: 'INR',
      doctorLimit: 1,
      features: ['made_up_feature'],
      name: 'Starter',
      priceMinor: 99900,
      receptionistLimit: 1,
    });
    expect(unknown.success).toBe(false);
  });

  it('rejects an empty plan update', () => {
    expect(updatePlanSchema.safeParse({}).success).toBe(false);
  });

  it('supports legacy full-access entitlements without artificial limits', () => {
    expect(
      planEntitlementSchema.parse({
        doctorLimit: null,
        features: [...planFeatureKeyValues],
        plan: null,
        receptionistLimit: null,
        source: 'LEGACY_FULL_ACCESS',
      }),
    ).toMatchObject({
      source: 'LEGACY_FULL_ACCESS',
      plan: null,
      subscriptionStatus: null,
    });
  });

  it('validates subscription periods and supports nullable limit overrides', () => {
    const input = createClinicSubscriptionSchema.parse({
      doctorLimitOverride: null,
      endsAt: '2026-11-01T00:00:00.000Z',
      planId: '00000000-0000-4000-8000-000000000001',
      receptionistLimitOverride: 4,
      startsAt: '2026-10-01T00:00:00.000Z',
    });
    expect(input.status).toBe('ACTIVE');
    expect(input.doctorLimitOverride).toBeNull();
    expect(input.receptionistLimitOverride).toBe(4);

    expect(
      createClinicSubscriptionSchema.safeParse({
        endsAt: '2026-10-01T00:00:00.000Z',
        planId: '00000000-0000-4000-8000-000000000001',
        startsAt: '2026-11-01T00:00:00.000Z',
      }).success,
    ).toBe(false);
    expect(updateClinicSubscriptionSchema.safeParse({}).success).toBe(false);
  });

  it('projects subscription usage and over-limit state', () => {
    const subscription = clinicSubscriptionSchema.parse({
      activeDoctorCount: 3,
      activeReceptionistCount: 1,
      agreedPriceMinor: 250000,
      clinic: {
        id: '00000000-0000-4000-8000-000000000010',
        name: 'Plan Clinic',
        slug: 'plan-clinic',
      },
      createdAt: '2026-09-14T00:00:00.000Z',
      currency: 'INR',
      doctorLimitOverride: 2,
      doctorOverLimit: true,
      effectiveDoctorLimit: 2,
      effectiveReceptionistLimit: 1,
      endsAt: '2026-11-01T00:00:00.000Z',
      id: '00000000-0000-4000-8000-000000000011',
      plan: {
        code: 'GROWTH',
        id: '00000000-0000-4000-8000-000000000012',
        isActive: true,
        name: 'Growth',
      },
      receptionistLimitOverride: null,
      receptionistOverLimit: false,
      startsAt: '2026-10-01T00:00:00.000Z',
      status: 'ACTIVE',
      updatedAt: '2026-09-14T00:00:00.000Z',
    });

    expect(subscription.doctorOverLimit).toBe(true);
    expect(subscription.receptionistOverLimit).toBe(false);
  });
});
