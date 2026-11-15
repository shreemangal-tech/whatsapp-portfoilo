import {
  BadRequestException,
  ConflictException,
  NotFoundException,
} from '@nestjs/common';
import { describe, expect, it, vi } from 'vitest';

import { BusinessCommerceService } from './business-commerce.service.js';

const businessId = 'a66c1172-46d1-42ba-a173-10407f9c44e3';
const planId = 'b4673da9-a756-428d-b385-5bfa36b33a90';
const subscriptionId = '506ba54a-90fb-476e-b53f-25a9be25f4cc';
const actorId = '6befdb75-f192-4927-81e5-e4ff61f9d75c';
const paymentId = '122d05c8-f124-425f-b35f-3956a248ecbe';
const idempotencyKey = '180d7a32-93dc-41f8-8d09-d3a9c2f22732';
const createdAt = new Date('2026-11-11T09:00:00.000Z');

function planRecord(overrides: Record<string, unknown> = {}) {
  return {
    id: planId,
    code: 'STARTER',
    name: 'Starter',
    description: null,
    priceMinor: 120000,
    currency: 'INR',
    billingPeriod: 'MONTHLY',
    isActive: true,
    createdAt,
    updatedAt: createdAt,
    ...overrides,
  };
}

function subscriptionRecord(overrides: Record<string, unknown> = {}) {
  return {
    id: subscriptionId,
    businessId,
    planId,
    agreedPriceMinor: 120000,
    currency: 'INR',
    startsAt: new Date('2026-11-11T00:00:00.000Z'),
    endsAt: new Date('2026-12-11T00:00:00.000Z'),
    status: 'ACTIVE',
    createdAt,
    updatedAt: createdAt,
    business: { id: businessId, name: 'Acme Studio' },
    plan: { id: planId, name: 'Starter', code: 'STARTER' },
    ...overrides,
  };
}

function paymentRecord(overrides: Record<string, unknown> = {}) {
  return {
    id: paymentId,
    businessId,
    subscriptionId,
    planId,
    idempotencyKey,
    amountMinor: 120000,
    currency: 'INR',
    method: 'UPI',
    paidAt: createdAt,
    periodFrom: new Date('2026-11-11T00:00:00.000Z'),
    periodTo: new Date('2026-12-10T00:00:00.000Z'),
    reference: 'TXN-1',
    notes: null,
    recordedByUserId: actorId,
    createdAt,
    ...overrides,
  };
}

const subscriptionInput = {
  planId,
  startsAt: '2026-11-11T00:00:00.000Z',
  endsAt: '2026-12-11T00:00:00.000Z',
  status: 'ACTIVE',
};
const paymentInput = {
  idempotencyKey,
  amountMinor: 120000,
  method: 'UPI',
  paidAt: createdAt.toISOString(),
  periodFrom: '2026-11-11',
  periodTo: '2026-12-10',
  reference: 'TXN-1',
  notes: null,
};

function setup() {
  const tx = {
    $queryRaw: vi.fn().mockResolvedValue([]),
    clinic: {
      findUnique: vi
        .fn()
        .mockResolvedValue({ businessWorkspace: true, deletedAt: null }),
    },
    businessPlan: {
      create: vi.fn().mockResolvedValue(planRecord()),
      findUnique: vi.fn().mockResolvedValue(planRecord()),
      update: vi.fn().mockResolvedValue(planRecord({ name: 'Updated' })),
    },
    businessSubscription: {
      findUnique: vi.fn().mockResolvedValue(null),
      upsert: vi.fn().mockResolvedValue(subscriptionRecord()),
    },
    businessPayment: {
      findUnique: vi.fn().mockResolvedValue(null),
      create: vi.fn().mockResolvedValue(paymentRecord()),
    },
  };
  const client = {
    $transaction: vi.fn(
      async (callback: (transaction: typeof tx) => Promise<unknown>) =>
        callback(tx),
    ),
    businessPlan: { findMany: vi.fn().mockResolvedValue([planRecord()]) },
    businessSubscription: {
      findMany: vi.fn().mockResolvedValue([subscriptionRecord()]),
    },
    businessPayment: { findMany: vi.fn().mockResolvedValue([paymentRecord()]) },
  };
  const audit = { record: vi.fn().mockResolvedValue(undefined) };
  return {
    service: new BusinessCommerceService({ client } as never, audit),
    tx,
    client,
    audit,
  };
}

describe('BusinessCommerceService (portfolio, independent of clinic plans)', () => {
  it('returns business-only plan and subscription records with the public contract', async () => {
    const { service } = setup();
    expect((await service.plans())[0]?.code).toBe('STARTER');
    expect((await service.subscriptions())[0]).toMatchObject({
      business: { name: 'Acme Studio' },
      plan: { code: 'STARTER' },
    });
    expect((await service.payments(businessId))[0]).toMatchObject({
      periodFrom: '2026-11-11',
    });
  });

  it('creates an admin-configured plan with normalized code and audit', async () => {
    const { service, tx, audit } = setup();
    await service.createPlan(actorId, {
      code: 'starter',
      name: 'Starter',
      priceMinor: 120000,
      currency: 'INR',
      billingPeriod: 'MONTHLY',
    });
    expect(tx.businessPlan.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        code: 'STARTER',
        description: null,
      }) as unknown,
    });
    expect(audit.record).toHaveBeenCalledWith(
      tx,
      expect.objectContaining({
        action: 'BUSINESS_PLAN_CREATED',
        entityType: 'BusinessPlan',
        actorUserId: actorId,
      }),
    );
  });

  it('does not modify a plan that already has assigned subscriptions', async () => {
    const { service, tx } = setup();
    tx.businessPlan.findUnique.mockResolvedValue({
      ...planRecord(),
      _count: { subscriptions: 1 },
    });
    await expect(
      service.updatePlan(planId, actorId, { name: 'New Price' }),
    ).rejects.toBeInstanceOf(ConflictException);
    expect(tx.businessPlan.update).not.toHaveBeenCalled();
  });

  it('rejects non-business and deleted workspaces before changing subscriptions', async () => {
    const { service, tx } = setup();
    for (const business of [
      { businessWorkspace: false, deletedAt: null },
      { businessWorkspace: true, deletedAt: createdAt },
    ]) {
      tx.clinic.findUnique.mockResolvedValue(business);
      await expect(
        service.saveSubscription(businessId, actorId, subscriptionInput),
      ).rejects.toBeInstanceOf(NotFoundException);
    }
    expect(tx.businessSubscription.upsert).not.toHaveBeenCalled();
  });

  it('validates dates and enforces a separate active business plan catalog', async () => {
    const { service, tx } = setup();
    await expect(
      service.saveSubscription(businessId, actorId, {
        ...subscriptionInput,
        endsAt: subscriptionInput.startsAt,
      }),
    ).rejects.toThrow();
    expect(tx.businessSubscription.upsert).not.toHaveBeenCalled();
    tx.businessPlan.findUnique.mockResolvedValue(null);
    await expect(
      service.saveSubscription(businessId, actorId, subscriptionInput),
    ).rejects.toBeInstanceOf(NotFoundException);
    tx.businessPlan.findUnique.mockResolvedValue(
      planRecord({ isActive: false }),
    );
    await expect(
      service.saveSubscription(businessId, actorId, subscriptionInput),
    ).rejects.toBeInstanceOf(ConflictException);
  });

  it('writes a subscription and the audit record atomically', async () => {
    const { service, tx, audit } = setup();
    const saved = await service.saveSubscription(
      businessId,
      actorId,
      subscriptionInput,
    );
    expect(saved.business.name).toBe('Acme Studio');
    expect(tx.$queryRaw).toHaveBeenCalledTimes(2); // tenant and plan locks
    expect(tx.businessSubscription.upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        create: expect.objectContaining({
          businessId,
          planId,
          currency: 'INR',
        }) as unknown,
      }),
    );
    expect(audit.record).toHaveBeenCalledWith(
      tx,
      expect.objectContaining({
        action: 'BUSINESS_SUBSCRIPTION_CREATED',
        clinicId: businessId,
      }),
    );
  });

  it('refuses payment recording without an assigned subscription', async () => {
    const { service, tx } = setup();
    await expect(
      service.recordPayment(businessId, actorId, paymentInput),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(tx.businessPayment.create).not.toHaveBeenCalled();
  });

  it('records payments once without implicitly renewing or activating a subscription', async () => {
    const { service, tx, audit } = setup();
    tx.businessSubscription.findUnique.mockResolvedValue(subscriptionRecord());
    const payment = await service.recordPayment(
      businessId,
      actorId,
      paymentInput,
    );
    expect(payment.id).toBe(paymentId);
    expect(tx.businessPayment.create).toHaveBeenCalledTimes(1);
    expect(tx.businessSubscription.upsert).not.toHaveBeenCalled();
    expect(audit.record).toHaveBeenCalledWith(
      tx,
      expect.objectContaining({
        action: 'BUSINESS_PAYMENT_RECORDED',
        clinicId: businessId,
      }),
    );
  });

  it('returns an exact payment replay and rejects conflicting idempotency payloads', async () => {
    const { service, tx, audit } = setup();
    // The original subscription may have changed or been removed from the
    // current payment form; a byte-for-byte replay must still be safe.
    tx.businessSubscription.findUnique.mockResolvedValue(null);
    tx.businessPayment.findUnique.mockResolvedValue(paymentRecord());
    expect(
      (await service.recordPayment(businessId, actorId, paymentInput)).id,
    ).toBe(paymentId);
    await expect(
      service.recordPayment(businessId, actorId, {
        ...paymentInput,
        amountMinor: 230000,
      }),
    ).rejects.toBeInstanceOf(ConflictException);
    expect(tx.businessPayment.create).not.toHaveBeenCalled();
    expect(tx.businessSubscription.findUnique).not.toHaveBeenCalled();
    expect(audit.record).not.toHaveBeenCalled();
  });
});
