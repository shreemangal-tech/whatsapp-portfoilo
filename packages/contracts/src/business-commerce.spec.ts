import { describe, expect, it } from 'vitest';
import {
  businessPaymentCreateSchema,
  businessPlanCreateSchema,
  businessSubscriptionSaveSchema,
} from './business-commerce.js';

describe('business commerce input validation', () => {
  it('allows non-clinic, configurable business plans', () => {
    expect(
      businessPlanCreateSchema.parse({
        code: 'LAUNCH_1',
        name: 'Launch',
        currency: 'INR',
        priceMinor: 0,
        billingPeriod: 'MONTHLY',
      }).code,
    ).toBe('LAUNCH_1');
  });

  it('rejects doctor/receptionist fields and invalid plan prices', () => {
    const plan = {
      code: 'STARTER',
      name: 'Starter',
      currency: 'INR',
      priceMinor: 10000,
      billingPeriod: 'MONTHLY',
    };
    expect(
      businessPlanCreateSchema.safeParse({ ...plan, doctorLimit: 3 }).success,
    ).toBe(false);
    expect(
      businessPlanCreateSchema.safeParse({ ...plan, priceMinor: -1 }).success,
    ).toBe(false);
    for (const aiDailyReplyLimit of [0, 25, null]) {
      expect(
        businessPlanCreateSchema.parse({ ...plan, aiDailyReplyLimit })
          .aiDailyReplyLimit,
      ).toBe(aiDailyReplyLimit);
    }
    for (const aiDailyReplyLimit of [-1, 0.5, 10_001]) {
      expect(
        businessPlanCreateSchema.safeParse({ ...plan, aiDailyReplyLimit })
          .success,
      ).toBe(false);
    }
    for (const aiDailyCompletionTokenLimit of [0, 5000, null]) {
      expect(
        businessPlanCreateSchema.parse({ ...plan, aiDailyCompletionTokenLimit })
          .aiDailyCompletionTokenLimit,
      ).toBe(aiDailyCompletionTokenLimit);
    }
    for (const aiDailyCompletionTokenLimit of [-1, 0.5, 2_147_483_648]) {
      expect(
        businessPlanCreateSchema.safeParse({
          ...plan,
          aiDailyCompletionTokenLimit,
        }).success,
      ).toBe(false);
    }
  });

  it('refuses inverted subscription periods and extra business identifiers', () => {
    const subscription = {
      planId: 'b4673da9-a756-428d-b385-5bfa36b33a90',
      startsAt: '2026-11-11T00:00:00.000Z',
      endsAt: '2026-12-11T00:00:00.000Z',
      status: 'ACTIVE',
    };
    expect(businessSubscriptionSaveSchema.safeParse(subscription).success).toBe(
      true,
    );
    expect(
      businessSubscriptionSaveSchema.safeParse({
        ...subscription,
        endsAt: subscription.startsAt,
      }).success,
    ).toBe(false);
    expect(
      businessSubscriptionSaveSchema.safeParse({
        ...subscription,
        businessId: 'other',
      }).success,
    ).toBe(false);
  });

  it('requires idempotency for manual payments and prevents invalid date ranges', () => {
    const input = {
      idempotencyKey: '180d7a32-93dc-41f8-8d09-d3a9c2f22732',
      amountMinor: 10000,
      method: 'UPI',
      paidAt: '2026-11-11T09:00:00.000Z',
      periodFrom: '2026-11-11',
      periodTo: '2026-12-10',
    };
    expect(businessPaymentCreateSchema.safeParse(input).success).toBe(true);
    expect(
      businessPaymentCreateSchema.safeParse({
        ...input,
        idempotencyKey: undefined,
      }).success,
    ).toBe(false);
    expect(
      businessPaymentCreateSchema.safeParse({
        ...input,
        periodTo: '2026-10-11',
      }).success,
    ).toBe(false);
  });
});
