import { NotFoundException } from '@nestjs/common';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import type { DatabaseService } from '../database/database.service.js';
import type { PlatformAuditService } from './platform-audit.service.js';
import { PlanService } from './plan.service.js';

const now = new Date('2026-09-14T10:00:00.000Z');
const planId = '506ba54a-90fb-476e-b53f-25a9be25f4cc';

const record = vi.fn();
const findMany = vi.fn();
const planFindUnique = vi.fn();
const planFindUniqueOrThrow = vi.fn();
interface PlanCreateCall {
  data: { code: string };
}

const planCreate = vi.fn<(args: PlanCreateCall) => Promise<unknown>>();
const planUpdate = vi.fn();
const featureCreateMany = vi.fn();
const featureDeleteMany = vi.fn();

const transaction = {
  $queryRaw: vi.fn().mockResolvedValue([]),
  plan: {
    create: planCreate,
    findUnique: planFindUnique,
    findUniqueOrThrow: planFindUniqueOrThrow,
    update: planUpdate,
  },
  planFeature: {
    createMany: featureCreateMany,
    deleteMany: featureDeleteMany,
  },
};

const database = {
  client: {
    $transaction: vi.fn((callback: (tx: typeof transaction) => unknown) =>
      Promise.resolve(callback(transaction)),
    ),
    plan: { findMany },
  },
} as unknown as DatabaseService;
const audit = { record } as unknown as PlatformAuditService;

function planRecord(overrides: Record<string, unknown> = {}) {
  return {
    _count: { subscriptions: 0 },
    billingPeriod: 'MONTHLY',
    code: 'GROWTH',
    createdAt: now,
    currency: 'INR',
    description: null,
    doctorLimit: 3,
    features: [
      { enabled: true, featureKey: 'appointments' },
      { enabled: false, featureKey: 'whatsapp' },
      { enabled: true, featureKey: 'unknown_feature' },
    ],
    id: planId,
    isActive: true,
    name: 'Growth',
    priceMinor: 250000,
    receptionistLimit: 1,
    updatedAt: now,
    ...overrides,
  };
}

describe('PlanService', () => {
  const service = new PlanService(database, audit);

  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('lists only enabled known features', async () => {
    findMany.mockResolvedValue([planRecord()]);

    const [plan] = await service.list();
    expect(plan?.features).toEqual(['appointments']);
  });

  it('normalizes plan codes and audits plan creation in the same transaction', async () => {
    planCreate.mockResolvedValue({ id: planId });
    planFindUniqueOrThrow.mockResolvedValue(
      planRecord({ code: 'GROWTH_PLUS', features: [] }),
    );

    const created = await service.create('actor-id', {
      billingPeriod: 'MONTHLY',
      code: 'growth_plus',
      currency: 'INR',
      doctorLimit: 5,
      features: [],
      name: 'Growth Plus',
      priceMinor: 300000,
      receptionistLimit: 2,
    });

    const createArgs = planCreate.mock.calls.at(0)?.at(0);
    expect(createArgs?.data).toMatchObject({ code: 'GROWTH_PLUS' });
    expect(record).toHaveBeenCalledWith(
      transaction,
      expect.objectContaining({
        action: 'PLATFORM_PLAN_CREATED',
        actorUserId: 'actor-id',
        entityId: planId,
      }),
    );
    expect(created.code).toBe('GROWTH_PLUS');
  });

  it('replaces feature rows when the feature list changes', async () => {
    planFindUnique.mockResolvedValue(planRecord());
    planUpdate.mockResolvedValue(planRecord());
    planFindUniqueOrThrow.mockResolvedValue(
      planRecord({
        features: [
          { enabled: true, featureKey: 'appointments' },
          { enabled: true, featureKey: 'patients' },
        ],
      }),
    );

    const updated = await service.update(planId, 'actor-id', {
      features: ['appointments', 'patients', 'doctor_availability', 'services'],
      // Supporting features are explicit in all newly saved plans.
    });

    expect(featureDeleteMany).toHaveBeenCalledWith({ where: { planId } });
    expect(featureCreateMany).toHaveBeenCalledTimes(1);
    expect(updated.features).toEqual(['appointments', 'patients']);
  });

  it('returns the stable not-found error for unknown plans', async () => {
    planFindUnique.mockResolvedValue(null);

    await expect(
      service.update(planId, 'actor-id', { name: 'Missing' }),
    ).rejects.toBeInstanceOf(NotFoundException);
  });

  it('rejects incomplete appointment plans before any persistence', async () => {
    await expect(
      service.create('actor-id', {
        code: 'INCOMPLETE',
        name: 'Incomplete',
        currency: 'INR',
        priceMinor: 100,
        doctorLimit: 2,
        receptionistLimit: 2,
        features: ['appointments'],
      }),
    ).rejects.toMatchObject({
      response: {
        code: 'PLAN_FEATURE_DEPENDENCIES_MISSING',
        missingFeatures: ['patients', 'doctor_availability', 'services'],
      },
    });
    expect(planCreate).not.toHaveBeenCalled();
  });

  it('rejects removal of dependencies from an editable plan without deleting grants', async () => {
    planFindUnique.mockResolvedValue(planRecord());
    await expect(
      service.update(planId, 'actor-id', { features: ['token_queue'] }),
    ).rejects.toMatchObject({
      response: { code: 'PLAN_FEATURE_DEPENDENCIES_MISSING' },
    });
    expect(planUpdate).not.toHaveBeenCalled();
    expect(featureDeleteMany).not.toHaveBeenCalled();
  });

  it.each([
    ['ARCHIVED', { isActive: false }],
    ['ASSIGNED', { _count: { subscriptions: 1 } }],
  ] as const)(
    'requires a new plan version when the plan is %s',
    async (reason, overrides) => {
      planFindUnique.mockResolvedValue(planRecord(overrides));

      await expect(
        service.update(planId, 'actor-id', { name: 'Mutated' }),
      ).rejects.toMatchObject({
        response: { code: 'PLAN_IMMUTABLE', reason },
      });
      expect(planUpdate).not.toHaveBeenCalled();
    },
  );
});
