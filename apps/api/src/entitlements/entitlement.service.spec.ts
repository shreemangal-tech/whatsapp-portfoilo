import { ForbiddenException } from '@nestjs/common';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { planFeatureKeyValues } from '@clinic/contracts';

import type { DatabaseService } from '../database/database.service.js';
import { EntitlementService } from './entitlement.service.js';

const findClinic = vi.fn();
const database = {
  client: {
    clinic: { findUnique: findClinic },
  },
} as unknown as DatabaseService;

const startsAt = new Date('2026-09-01T00:00:00.000Z');
const endsAt = new Date('2026-10-01T00:00:00.000Z');

describe('EntitlementService', () => {
  const service = new EntitlementService(database);

  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-09-23T00:00:00.000Z'));
    findClinic.mockReset();
  });

  afterEach(() => vi.useRealTimers());

  it('preserves full access for clinics that predate subscription assignment', async () => {
    findClinic.mockResolvedValue({
      entitlementMode: 'LEGACY_FULL_ACCESS',
      subscriptions: [],
    });

    await expect(service.getEntitlement('clinic-id')).resolves.toEqual({
      doctorLimit: null,
      features: [...planFeatureKeyValues],
      plan: null,
      receptionistLimit: null,
      source: 'LEGACY_FULL_ACCESS',
      subscriptionEndsAt: null,
      subscriptionStartsAt: null,
      subscriptionStatus: null,
    });
  });

  it('allows Portfolio messaging without a clinic subscription', async () => {
    findClinic.mockResolvedValue({
      businessWorkspace: true,
      entitlementMode: 'RESTRICTED',
      subscriptions: [],
    });

    await expect(
      service.hasActiveFeatures('business-id', ['whatsapp', 'automation']),
    ).resolves.toBe(true);
    await expect(
      service.hasFeature('business-id', 'appointments'),
    ).resolves.toBe(false);
  });

  it('fails closed for a new restricted clinic without a subscription', async () => {
    findClinic.mockResolvedValue({
      entitlementMode: 'RESTRICTED',
      subscriptions: [],
    });

    await expect(service.getEntitlement('clinic-id')).resolves.toMatchObject({
      features: [],
      source: 'UNASSIGNED',
    });
    await expect(
      service.assertFeature('clinic-id', 'appointments'),
    ).rejects.toMatchObject({
      response: { code: 'CLINIC_SUBSCRIPTION_INACTIVE', status: 'UNASSIGNED' },
    });
  });

  it('uses plan features and clinic-specific limit overrides', async () => {
    findClinic.mockResolvedValue({
      entitlementMode: 'RESTRICTED',
      subscriptions: [
        {
          doctorLimitOverride: 5,
          endsAt,
          receptionistLimitOverride: null,
          startsAt,
          status: 'ACTIVE',
          plan: {
            code: 'GROWTH',
            doctorLimit: 3,
            features: [
              { enabled: true, featureKey: 'appointments' },
              { enabled: true, featureKey: 'doctor_availability' },
              { enabled: true, featureKey: 'services' },
              { enabled: true, featureKey: 'patients' },
              { enabled: false, featureKey: 'whatsapp' },
              { enabled: true, featureKey: 'unknown_future_feature' },
            ],
            id: '5e2f7d6d-8717-42f3-bc3a-f5a18c901991',
            isActive: true,
            name: 'Growth',
            receptionistLimit: 1,
          },
        },
      ],
    });

    await expect(service.getEntitlement('clinic-id')).resolves.toEqual({
      doctorLimit: 5,
      features: ['appointments', 'patients', 'doctor_availability', 'services'],
      plan: {
        code: 'GROWTH',
        id: '5e2f7d6d-8717-42f3-bc3a-f5a18c901991',
        isActive: true,
        name: 'Growth',
      },
      receptionistLimit: 1,
      source: 'SUBSCRIPTION',
      subscriptionEndsAt: endsAt.toISOString(),
      subscriptionStartsAt: startsAt.toISOString(),
      subscriptionStatus: 'ACTIVE',
    });
  });

  it('continues honoring an archived plan for an existing subscription', async () => {
    findClinic.mockResolvedValue({
      entitlementMode: 'RESTRICTED',
      subscriptions: [
        {
          doctorLimitOverride: null,
          endsAt,
          receptionistLimitOverride: null,
          startsAt,
          status: 'ACTIVE',
          plan: {
            code: 'LEGACY_PRO',
            doctorLimit: 10,
            features: [
              { enabled: true, featureKey: 'appointments' },
              { enabled: true, featureKey: 'doctor_availability' },
              { enabled: true, featureKey: 'services' },
              { enabled: true, featureKey: 'patients' },
            ],
            id: 'ce9e5e98-3b5a-41f9-b20d-8edbcfb9d218',
            isActive: false,
            name: 'Legacy Pro',
            receptionistLimit: 3,
          },
        },
      ],
    });

    const entitlement = await service.getEntitlement('clinic-id');
    expect(entitlement.plan?.isActive).toBe(false);
    expect(entitlement.features).toContain('appointments');
  });

  it('returns the stable forbidden error when a feature is not included', async () => {
    findClinic.mockResolvedValue({
      entitlementMode: 'RESTRICTED',
      subscriptions: [
        {
          doctorLimitOverride: null,
          endsAt,
          receptionistLimitOverride: null,
          startsAt,
          status: 'ACTIVE',
          plan: {
            code: 'STARTER',
            doctorLimit: 1,
            features: [{ enabled: true, featureKey: 'appointments' }],
            id: 'e15d97af-7ebf-4b96-8e7d-3c7b89cccb50',
            isActive: true,
            name: 'Starter',
            receptionistLimit: 1,
          },
        },
      ],
    });

    try {
      await service.assertFeature('clinic-id', 'whatsapp');
      throw new Error('Expected entitlement denial.');
    } catch (error: unknown) {
      expect(error).toBeInstanceOf(ForbiddenException);
      if (!(error instanceof ForbiddenException)) throw error;
      expect(error.getResponse()).toMatchObject({
        code: 'PLAN_FEATURE_NOT_AVAILABLE',
        feature: 'whatsapp',
      });
    }
  });

  it('removes configured capabilities whose transitive dependencies are missing', async () => {
    findClinic.mockResolvedValue({
      entitlementMode: 'RESTRICTED',
      subscriptions: [
        {
          doctorLimitOverride: null,
          endsAt,
          receptionistLimitOverride: null,
          startsAt,
          status: 'ACTIVE',
          plan: {
            code: 'BROKEN_LEGACY',
            doctorLimit: 5,
            features: [
              { enabled: true, featureKey: 'appointments' },
              { enabled: true, featureKey: 'token_queue' },
            ],
            id: 'd9d7856d-4586-44ed-8ce6-d1575a759880',
            isActive: false,
            name: 'Broken legacy plan',
            receptionistLimit: 5,
          },
        },
      ],
    });

    const entitlement = await service.getEntitlement('clinic-id');
    expect(entitlement.features).toEqual([]);
    await expect(
      service.assertFeature('clinic-id', 'appointments'),
    ).rejects.toMatchObject({
      response: {
        code: 'PLAN_FEATURE_NOT_AVAILABLE',
        feature: 'appointments',
      },
    });
  });

  it.each([
    [
      'NOT_STARTED',
      new Date('2026-10-01T00:00:00.000Z'),
      new Date('2026-11-01T00:00:00.000Z'),
    ],
    [
      'EXPIRED',
      new Date('2026-08-01T00:00:00.000Z'),
      new Date('2026-09-01T00:00:00.000Z'),
    ],
  ] as const)(
    'denies subscriptions outside their validity window with %s',
    async (expected, testStartsAt, testEndsAt) => {
      findClinic.mockResolvedValue({
        entitlementMode: 'RESTRICTED',
        subscriptions: [
          {
            doctorLimitOverride: null,
            endsAt: testEndsAt,
            receptionistLimitOverride: null,
            startsAt: testStartsAt,
            status: 'ACTIVE',
            plan: {
              code: 'STARTER',
              doctorLimit: 1,
              features: [{ enabled: true, featureKey: 'appointments' }],
              id: 'e15d97af-7ebf-4b96-8e7d-3c7b89cccb50',
              isActive: true,
              name: 'Starter',
              receptionistLimit: 1,
            },
          },
        ],
      });

      await expect(
        service.assertFeature('clinic-id', 'appointments'),
      ).rejects.toMatchObject({
        response: { code: 'CLINIC_SUBSCRIPTION_INACTIVE', status: expected },
      });
    },
  );
});
