import { BadRequestException, NotFoundException } from '@nestjs/common';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import type { DatabaseService } from '../database/database.service.js';
import type { EntitlementService } from '../entitlements/entitlement.service.js';
import type { PlatformAuditService } from '../plans/platform-audit.service.js';
import { PaymentService } from './payment.service.js';

const clinicId = '00000000-0000-4000-8000-000000000101';
const subscriptionId = '00000000-0000-4000-8000-000000000102';
const planId = '00000000-0000-4000-8000-000000000103';
const paymentId = '00000000-0000-4000-8000-000000000104';
const actorId = '00000000-0000-4000-8000-000000000105';
const now = new Date('2026-09-14T10:00:00.000Z');

const auditRecord = vi.fn();
const lockClinic = vi.fn();
const clinicFindUnique = vi.fn();
const subscriptionFindFirst = vi.fn();
interface PaymentCreateCall {
  data: {
    currency: string;
    reference: string | null;
    subscriptionId: string | null;
  };
}

const paymentCreate = vi.fn<(args: PaymentCreateCall) => Promise<unknown>>();
const paymentFindMany = vi.fn();
const paymentFindUnique = vi.fn();

const transaction = {
  clinic: { findUnique: clinicFindUnique },
  clinicSubscription: { findFirst: subscriptionFindFirst },
  payment: { create: paymentCreate, findUnique: paymentFindUnique },
};

const database = {
  client: {
    $transaction: vi.fn((callback: (tx: typeof transaction) => unknown) =>
      Promise.resolve(callback(transaction)),
    ),
    payment: {
      findMany: paymentFindMany,
      findUnique: paymentFindUnique,
    },
  },
} as unknown as DatabaseService;
const entitlements = { lockClinic } as unknown as EntitlementService;
const audit = { record: auditRecord } as unknown as PlatformAuditService;

function paymentRecord(overrides: Record<string, unknown> = {}) {
  return {
    amountMinor: 250_000,
    clinic: { id: clinicId, name: 'Clinic', slug: 'clinic' },
    clinicId,
    createdAt: now,
    currency: 'INR',
    id: paymentId,
    idempotencyKey: '00000000-0000-4000-8000-000000000106',
    method: 'UPI',
    notes: null,
    paidAt: now,
    periodFrom: new Date('2026-09-01T00:00:00.000Z'),
    periodTo: new Date('2026-09-30T00:00:00.000Z'),
    recordedBy: { id: actorId, name: 'Platform Owner' },
    recordedByUserId: actorId,
    reference: 'UTR-123',
    subscription: {
      endsAt: new Date('2026-09-30T23:59:59.000Z'),
      id: subscriptionId,
      plan: { code: 'GROWTH', id: planId, name: 'Growth' },
      startsAt: new Date('2026-09-01T00:00:00.000Z'),
      status: 'ACTIVE',
    },
    subscriptionId,
    ...overrides,
  };
}

describe('PaymentService', () => {
  const service = new PaymentService(database, entitlements, audit);

  beforeEach(() => {
    vi.clearAllMocks();
    clinicFindUnique.mockResolvedValue({ currency: 'INR', id: clinicId });
    subscriptionFindFirst.mockResolvedValue({
      currency: 'INR',
      id: subscriptionId,
    });
    paymentCreate.mockResolvedValue(paymentRecord());
    paymentFindUnique.mockResolvedValue(null);
  });

  it('records a linked payment using the subscription currency and audits it', async () => {
    const payment = await service.create(clinicId, actorId, {
      amountMinor: 250_000,
      method: 'UPI',
      paidAt: '2026-09-14T10:00:00.000Z',
      periodFrom: '2026-09-01',
      periodTo: '2026-09-30',
      reference: ' UTR-123 ',
      subscriptionId,
    });

    expect(lockClinic).toHaveBeenCalledWith(transaction, clinicId);
    const createArgs = paymentCreate.mock.calls.at(0)?.at(0);
    expect(createArgs?.data).toMatchObject({
      currency: 'INR',
      reference: 'UTR-123',
      subscriptionId,
    });
    expect(auditRecord).toHaveBeenCalledWith(
      transaction,
      expect.objectContaining({
        action: 'PLATFORM_PAYMENT_RECORDED',
        actorUserId: actorId,
        entityId: paymentId,
      }),
    );
    expect(payment.subscription?.id).toBe(subscriptionId);
  });

  it('rejects currency drift from a linked subscription', async () => {
    await expect(
      service.create(clinicId, actorId, {
        amountMinor: 250_000,
        currency: 'USD',
        method: 'BANK_TRANSFER',
        paidAt: '2026-09-14T10:00:00.000Z',
        periodFrom: '2026-09-01',
        periodTo: '2026-09-30',
        subscriptionId,
      }),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(paymentCreate).not.toHaveBeenCalled();
  });

  it('returns the original receipt for an identical retried request', async () => {
    const idempotencyKey = '00000000-0000-4000-8000-000000000106';
    paymentFindUnique.mockResolvedValue(paymentRecord({ idempotencyKey }));

    const payment = await service.create(clinicId, actorId, {
      amountMinor: 250_000,
      idempotencyKey,
      method: 'UPI',
      paidAt: '2026-09-14T10:00:00.000Z',
      periodFrom: '2026-09-01',
      periodTo: '2026-09-30',
      reference: 'UTR-123',
      subscriptionId,
    });

    expect(payment.id).toBe(paymentId);
    expect(paymentCreate).not.toHaveBeenCalled();
    expect(auditRecord).not.toHaveBeenCalled();
  });

  it('rejects a subscription from another clinic without leaking it', async () => {
    subscriptionFindFirst.mockResolvedValue(null);

    await expect(
      service.create(clinicId, actorId, {
        amountMinor: 250_000,
        method: 'UPI',
        paidAt: '2026-09-14T10:00:00.000Z',
        periodFrom: '2026-09-01',
        periodTo: '2026-09-30',
        subscriptionId,
      }),
    ).rejects.toBeInstanceOf(NotFoundException);
    expect(paymentCreate).not.toHaveBeenCalled();
  });

  it('caps list responses at 100 rows and reports truncation', async () => {
    paymentFindMany.mockResolvedValue(
      Array.from({ length: 101 }, (_, index) =>
        paymentRecord({
          id: `00000000-0000-4000-8000-${String(index + 1).padStart(12, '0')}`,
        }),
      ),
    );

    const result = await service.list({ clinicId });

    expect(result.items).toHaveLength(100);
    expect(result.truncated).toBe(true);
    expect(paymentFindMany).toHaveBeenCalledWith(
      expect.objectContaining({ take: 101, where: { clinicId } }),
    );
  });

  it('returns a stable not-found error for unknown payments', async () => {
    paymentFindUnique.mockResolvedValue(null);

    await expect(service.get(paymentId)).rejects.toBeInstanceOf(
      NotFoundException,
    );
  });
});
