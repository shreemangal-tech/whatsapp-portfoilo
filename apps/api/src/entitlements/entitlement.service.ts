import { Injectable } from '@nestjs/common';

import {
  planEntitlementSchema,
  planFeatureKeyValues,
  effectivePlanFeatures,
  entitlementDenial,
  type PlanEntitlement,
  type PlanFeatureKey,
} from '@clinic/contracts';
import type { Prisma } from '@clinic/database';

import { DatabaseService } from '../database/database.service.js';
import {
  clinicSubscriptionInactive,
  doctorLimitReached,
  planFeatureNotIncluded,
  receptionistLimitReached,
} from './entitlement.errors.js';

@Injectable()
export class EntitlementService {
  constructor(private readonly database: DatabaseService) {}

  async getEntitlement(
    clinicId: string,
    client: Prisma.TransactionClient = this.database.client,
  ): Promise<PlanEntitlement> {
    const clinic = await client.clinic.findUnique({
      select: {
        businessWorkspace: true,
        entitlementMode: true,
        subscriptions: {
          include: {
            plan: {
              include: {
                features: {
                  select: { enabled: true, featureKey: true },
                },
              },
            },
          },
          take: 1,
        },
      },
      where: { id: clinicId },
    });
    if (clinic?.businessWorkspace) {
      return planEntitlementSchema.parse({
        doctorLimit: null,
        features: ['whatsapp', 'automation'],
        plan: null,
        receptionistLimit: null,
        source: 'PORTFOLIO_WORKSPACE',
        subscriptionEndsAt: null,
        subscriptionStartsAt: null,
        subscriptionStatus: null,
      });
    }

    const subscription = clinic?.subscriptions.at(0) ?? null;

    // Existing clinics predate subscription assignment. Until a Platform Owner
    // explicitly assigns a plan, preserve their existing operational behavior.
    if (
      subscription === null &&
      clinic?.entitlementMode === 'LEGACY_FULL_ACCESS'
    ) {
      return planEntitlementSchema.parse({
        doctorLimit: null,
        features: [...planFeatureKeyValues],
        plan: null,
        receptionistLimit: null,
        source: 'LEGACY_FULL_ACCESS',
        subscriptionEndsAt: null,
        subscriptionStartsAt: null,
        subscriptionStatus: null,
      });
    }

    if (subscription === null) {
      return planEntitlementSchema.parse({
        doctorLimit: null,
        features: [],
        plan: null,
        receptionistLimit: null,
        source: 'UNASSIGNED',
        subscriptionEndsAt: null,
        subscriptionStartsAt: null,
        subscriptionStatus: null,
      });
    }

    const features = effectivePlanFeatures(
      subscription.plan.features.flatMap(({ enabled, featureKey }) =>
        enabled ? [featureKey] : [],
      ),
    );

    return planEntitlementSchema.parse({
      doctorLimit:
        subscription.doctorLimitOverride ?? subscription.plan.doctorLimit,
      features,
      plan: {
        code: subscription.plan.code,
        id: subscription.plan.id,
        isActive: subscription.plan.isActive,
        name: subscription.plan.name,
      },
      receptionistLimit:
        subscription.receptionistLimitOverride ??
        subscription.plan.receptionistLimit,
      source: 'SUBSCRIPTION',
      subscriptionEndsAt: subscription.endsAt.toISOString(),
      subscriptionStartsAt: subscription.startsAt.toISOString(),
      subscriptionStatus: subscription.status,
    });
  }

  async getEffectivePlan(clinicId: string): Promise<PlanEntitlement['plan']> {
    return (await this.getEntitlement(clinicId)).plan;
  }

  async getEffectiveDoctorLimit(clinicId: string): Promise<number | null> {
    return (await this.getEntitlement(clinicId)).doctorLimit;
  }

  async getEffectiveReceptionistLimit(
    clinicId: string,
  ): Promise<number | null> {
    return (await this.getEntitlement(clinicId)).receptionistLimit;
  }

  async hasFeature(
    clinicId: string,
    feature: PlanFeatureKey,
  ): Promise<boolean> {
    return this.hasActiveFeatures(clinicId, [feature]);
  }

  async hasActiveFeatures(
    clinicId: string,
    features: readonly PlanFeatureKey[],
    client?: Prisma.TransactionClient,
  ): Promise<boolean> {
    const entitlement = await this.getEntitlement(clinicId, client);
    return entitlementDenial(entitlement, features) === null;
  }

  async assertFeature(
    clinicId: string,
    feature: PlanFeatureKey,
  ): Promise<void> {
    await this.assertFeatures(clinicId, [feature]);
  }

  async assertFeatures(
    clinicId: string,
    features: readonly PlanFeatureKey[],
  ): Promise<void> {
    if (features.length === 0) return;
    const entitlement = await this.getEntitlement(clinicId);
    const denial = entitlementDenial(entitlement, features);
    if (denial?.code === 'CLINIC_SUBSCRIPTION_INACTIVE')
      throw clinicSubscriptionInactive(denial.status);
    if (denial?.code === 'PLAN_FEATURE_NOT_AVAILABLE')
      throw planFeatureNotIncluded(denial.feature);
  }

  async assertDoctorCapacity(
    transaction: Prisma.TransactionClient,
    clinicId: string,
  ): Promise<void> {
    await this.lockClinic(transaction, clinicId);
    const subscription = await transaction.clinicSubscription.findUnique({
      include: { plan: { select: { doctorLimit: true } } },
      where: { clinicId },
    });
    if (subscription === null) return;
    const limit =
      subscription.doctorLimitOverride ?? subscription.plan.doctorLimit;
    const activeDoctorCount = await transaction.doctor.count({
      where: { clinicId, isActive: true },
    });
    if (activeDoctorCount >= limit) throw doctorLimitReached(limit);
  }

  async assertReceptionistCapacity(
    transaction: Prisma.TransactionClient,
    clinicId: string,
  ): Promise<void> {
    await this.lockClinic(transaction, clinicId);
    const subscription = await transaction.clinicSubscription.findUnique({
      include: { plan: { select: { receptionistLimit: true } } },
      where: { clinicId },
    });
    if (subscription === null) return;
    const limit =
      subscription.receptionistLimitOverride ??
      subscription.plan.receptionistLimit;
    const activeReceptionistCount = await transaction.clinicUser.count({
      where: { clinicId, role: 'RECEPTIONIST', status: 'ACTIVE' },
    });
    if (activeReceptionistCount >= limit) throw receptionistLimitReached(limit);
  }

  async lockClinic(
    transaction: Prisma.TransactionClient,
    clinicId: string,
  ): Promise<void> {
    await transaction.$queryRaw`
      SELECT id FROM clinics WHERE id = ${clinicId}::uuid FOR UPDATE
    `;
  }
}
