import { describe, expect, it, vi } from 'vitest';

import type { DatabaseService } from '../database/database.service.js';
import type { EntitlementService } from '../entitlements/entitlement.service.js';
import type { PlatformAuditService } from '../plans/platform-audit.service.js';
import { SubscriptionService } from './subscription.service.js';

describe('SubscriptionService staff-limit safety', () => {
  it('rejects a downgrade below active staff usage before writing', async () => {
    const update = vi.fn();
    const record = {
      agreedPriceMinor: 10_000,
      clinicId: '9b784d7f-29cd-49c7-9fd8-906011690a49',
      createdAt: new Date('2026-01-01T00:00:00.000Z'),
      currency: 'INR',
      doctorLimitOverride: null,
      endsAt: new Date('2027-01-01T00:00:00.000Z'),
      id: '8890096c-b313-4613-81a6-bd1ad1907a2c',
      planId: '757335c0-1bb7-467a-8c05-c4aa22315d03',
      receptionistLimitOverride: null,
      startsAt: new Date('2026-01-01T00:00:00.000Z'),
      status: 'ACTIVE',
      updatedAt: new Date('2026-01-01T00:00:00.000Z'),
      clinic: {
        _count: { doctors: 2, memberships: 1 },
        id: '9b784d7f-29cd-49c7-9fd8-906011690a49',
        name: 'Capacity Clinic',
        slug: 'capacity-clinic',
      },
      plan: {
        code: 'CURRENT',
        currency: 'INR',
        doctorLimit: 5,
        id: '757335c0-1bb7-467a-8c05-c4aa22315d03',
        isActive: true,
        name: 'Current',
        priceMinor: 10_000,
        receptionistLimit: 5,
      },
    };
    const transaction = {
      clinicSubscription: {
        findUnique: vi.fn().mockResolvedValue(record),
        update,
      },
    };
    const database = {
      client: {
        $transaction: vi.fn((operation: (tx: unknown) => unknown) =>
          Promise.resolve(operation(transaction)),
        ),
      },
    } as unknown as DatabaseService;
    const entitlements = {
      lockClinic: vi.fn().mockResolvedValue(undefined),
    } as unknown as EntitlementService;
    const audit = {} as PlatformAuditService;
    const service = new SubscriptionService(database, entitlements, audit);

    await expect(
      service.update(record.clinicId, crypto.randomUUID(), {
        doctorLimitOverride: 1,
      }),
    ).rejects.toMatchObject({
      response: {
        code: 'SUBSCRIPTION_STAFF_LIMIT_BELOW_ACTIVE_COUNT',
        details: {
          activeDoctorCount: 2,
          activeReceptionistCount: 1,
          doctorLimit: 1,
          receptionistLimit: 5,
        },
      },
    });
    expect(update).not.toHaveBeenCalled();
  });
});
