import { Injectable } from '@nestjs/common';

import {
  clinicSubscriptionSchema,
  createClinicSubscriptionSchema,
  updateClinicSubscriptionSchema,
  type ClinicSubscription,
} from '@clinic/contracts';
import type { Prisma } from '@clinic/database';

import { currentRequestId } from '../common/request-context.js';
import { DatabaseService } from '../database/database.service.js';
import { EntitlementService } from '../entitlements/entitlement.service.js';
import { PlatformAuditService } from '../plans/platform-audit.service.js';
import {
  clinicSubscriptionAlreadyExists,
  clinicSubscriptionNotFound,
  subscriptionPeriodInvalid,
  subscriptionPlanNotActive,
  subscriptionPlanNotFound,
  subscriptionStaffLimitBelowActiveCount,
} from './subscription.errors.js';

const subscriptionInclude = {
  clinic: {
    select: {
      _count: {
        select: {
          doctors: { where: { isActive: true } },
          memberships: {
            where: { role: 'RECEPTIONIST', status: 'ACTIVE' },
          },
        },
      },
      id: true,
      name: true,
      slug: true,
    },
  },
  plan: {
    select: {
      code: true,
      doctorLimit: true,
      id: true,
      isActive: true,
      name: true,
      priceMinor: true,
      currency: true,
      receptionistLimit: true,
    },
  },
} as const satisfies Prisma.ClinicSubscriptionInclude;

type SubscriptionRecord = Prisma.ClinicSubscriptionGetPayload<{
  include: typeof subscriptionInclude;
}>;

@Injectable()
export class SubscriptionService {
  constructor(
    private readonly database: DatabaseService,
    private readonly entitlements: EntitlementService,
    private readonly audit: PlatformAuditService,
  ) {}

  async list(): Promise<ClinicSubscription[]> {
    const subscriptions =
      await this.database.client.clinicSubscription.findMany({
        include: subscriptionInclude,
        orderBy: [{ clinic: { name: 'asc' } }, { id: 'asc' }],
      });
    return subscriptions.map((subscription) => this.serialize(subscription));
  }

  async getForClinic(clinicId: string): Promise<ClinicSubscription> {
    const subscription =
      await this.database.client.clinicSubscription.findUnique({
        include: subscriptionInclude,
        where: { clinicId },
      });
    if (subscription === null) throw clinicSubscriptionNotFound();
    return this.serialize(subscription);
  }

  async create(
    clinicId: string,
    actorUserId: string,
    rawInput: unknown,
  ): Promise<ClinicSubscription> {
    const input = createClinicSubscriptionSchema.parse(rawInput);
    return this.database.client.$transaction(async (transaction) => {
      await this.entitlements.lockClinic(transaction, clinicId);
      const clinic = await transaction.clinic.findUnique({
        select: { id: true },
        where: { id: clinicId },
      });
      if (clinic === null) throw clinicSubscriptionNotFound();
      const existing = await transaction.clinicSubscription.findUnique({
        select: { id: true },
        where: { clinicId },
      });
      if (existing !== null) throw clinicSubscriptionAlreadyExists();
      const plan = await transaction.plan.findUnique({
        where: { id: input.planId },
      });
      if (plan === null) throw subscriptionPlanNotFound();
      if (!plan.isActive) throw subscriptionPlanNotActive();

      const startsAt = new Date(input.startsAt);
      const endsAt = new Date(input.endsAt);
      this.assertPeriod(startsAt, endsAt);

      const created = await transaction.clinicSubscription.create({
        data: {
          agreedPriceMinor: input.agreedPriceMinor ?? plan.priceMinor,
          clinicId,
          currency: input.currency ?? plan.currency,
          doctorLimitOverride: input.doctorLimitOverride ?? null,
          endsAt,
          planId: plan.id,
          receptionistLimitOverride: input.receptionistLimitOverride ?? null,
          startsAt,
          status: input.status,
        },
        include: subscriptionInclude,
      });
      await this.reconcileAsyncWork(transaction, {
        clinicId,
        endsAt,
        planId: plan.id,
        startsAt,
        status: input.status,
      });
      const after = this.serialize(created);
      await this.audit.record(transaction, {
        action: 'PLATFORM_SUBSCRIPTION_CREATED',
        actorUserId,
        after,
        before: {},
        entityId: created.id,
        entityType: 'CLINIC_SUBSCRIPTION',
        requestId: currentRequestId(),
      });
      return after;
    });
  }

  async update(
    clinicId: string,
    actorUserId: string,
    rawInput: unknown,
  ): Promise<ClinicSubscription> {
    const input = updateClinicSubscriptionSchema.parse(rawInput);
    return this.database.client.$transaction(async (transaction) => {
      await this.entitlements.lockClinic(transaction, clinicId);
      const beforeRecord = await transaction.clinicSubscription.findUnique({
        include: subscriptionInclude,
        where: { clinicId },
      });
      if (beforeRecord === null) throw clinicSubscriptionNotFound();
      const before = this.serialize(beforeRecord);

      const requestedPlanId = input.planId;
      const planChanged =
        requestedPlanId !== undefined &&
        requestedPlanId !== beforeRecord.planId;
      let targetPlan = beforeRecord.plan;
      if (
        requestedPlanId !== undefined &&
        requestedPlanId !== beforeRecord.planId
      ) {
        const plan = await transaction.plan.findUnique({
          select: {
            code: true,
            currency: true,
            doctorLimit: true,
            id: true,
            isActive: true,
            name: true,
            priceMinor: true,
            receptionistLimit: true,
          },
          where: { id: requestedPlanId },
        });
        if (plan === null) throw subscriptionPlanNotFound();
        if (!plan.isActive) throw subscriptionPlanNotActive();
        targetPlan = plan;
      }

      const startsAt =
        input.startsAt === undefined
          ? beforeRecord.startsAt
          : new Date(input.startsAt);
      const endsAt =
        input.endsAt === undefined
          ? beforeRecord.endsAt
          : new Date(input.endsAt);
      this.assertPeriod(startsAt, endsAt);
      const doctorLimit =
        input.doctorLimitOverride === undefined
          ? (beforeRecord.doctorLimitOverride ?? targetPlan.doctorLimit)
          : (input.doctorLimitOverride ?? targetPlan.doctorLimit);
      const receptionistLimit =
        input.receptionistLimitOverride === undefined
          ? (beforeRecord.receptionistLimitOverride ??
            targetPlan.receptionistLimit)
          : (input.receptionistLimitOverride ?? targetPlan.receptionistLimit);
      this.assertStaffWithinLimits(beforeRecord, {
        doctorLimit,
        doctorLimitLowered:
          doctorLimit <
          (beforeRecord.doctorLimitOverride ?? beforeRecord.plan.doctorLimit),
        receptionistLimit,
        receptionistLimitLowered:
          receptionistLimit <
          (beforeRecord.receptionistLimitOverride ??
            beforeRecord.plan.receptionistLimit),
      });

      await transaction.clinicSubscription.update({
        data: {
          ...(input.agreedPriceMinor !== undefined
            ? { agreedPriceMinor: input.agreedPriceMinor }
            : planChanged
              ? { agreedPriceMinor: targetPlan.priceMinor }
              : {}),
          ...(input.currency !== undefined
            ? { currency: input.currency }
            : planChanged
              ? { currency: targetPlan.currency }
              : {}),
          ...(input.doctorLimitOverride === undefined
            ? {}
            : { doctorLimitOverride: input.doctorLimitOverride }),
          ...(input.endsAt === undefined ? {} : { endsAt }),
          ...(planChanged ? { planId: targetPlan.id } : {}),
          ...(input.receptionistLimitOverride === undefined
            ? {}
            : {
                receptionistLimitOverride: input.receptionistLimitOverride,
              }),
          ...(input.startsAt === undefined ? {} : { startsAt }),
          ...(input.status === undefined ? {} : { status: input.status }),
        },
        where: { id: beforeRecord.id },
      });

      await this.reconcileAsyncWork(transaction, {
        clinicId,
        endsAt,
        planId: targetPlan.id,
        startsAt,
        status: input.status ?? beforeRecord.status,
      });

      const afterRecord =
        await transaction.clinicSubscription.findUniqueOrThrow({
          include: subscriptionInclude,
          where: { clinicId },
        });
      const after = this.serialize(afterRecord);
      await this.audit.record(transaction, {
        action: 'PLATFORM_SUBSCRIPTION_UPDATED',
        actorUserId,
        after,
        before,
        entityId: afterRecord.id,
        entityType: 'CLINIC_SUBSCRIPTION',
        requestId: currentRequestId(),
      });
      return after;
    });
  }

  private async reconcileAsyncWork(
    transaction: Prisma.TransactionClient,
    input: {
      clinicId: string;
      endsAt: Date;
      planId: string;
      startsAt: Date;
      status: ClinicSubscription['status'];
    },
  ): Promise<void> {
    const now = Date.now();
    const activeAtNow =
      !['SUSPENDED', 'CANCELLED'].includes(input.status) &&
      input.startsAt.getTime() <= now &&
      now < input.endsAt.getTime();
    const [automationFeature, reminderFeature, whatsappFeature] =
      await Promise.all([
        transaction.planFeature.findUnique({
          where: {
            planId_featureKey: {
              featureKey: 'automation',
              planId: input.planId,
            },
          },
        }),
        transaction.planFeature.findUnique({
          where: {
            planId_featureKey: {
              featureKey: 'reminders',
              planId: input.planId,
            },
          },
        }),
        transaction.planFeature.findUnique({
          where: {
            planId_featureKey: {
              featureKey: 'whatsapp',
              planId: input.planId,
            },
          },
        }),
      ]);
    const whatsappAllowed = activeAtNow && whatsappFeature?.enabled === true;
    if (!whatsappAllowed || automationFeature?.enabled !== true) {
      await transaction.message.updateMany({
        data: {
          failureCode: 'PLAN_FEATURE_NOT_AVAILABLE',
          failureMessage: 'Clinic subscription no longer permits automation.',
          status: 'FAILED',
        },
        where: {
          clinicId: input.clinicId,
          direction: 'OUTBOUND',
          providerMessageId: null,
          senderType: 'BOT',
          status: 'QUEUED',
        },
      });
    }
    if (!whatsappAllowed || reminderFeature?.enabled !== true) {
      await transaction.reminderRecord.updateMany({
        data: {
          lastError: 'PLAN_FEATURE_NOT_AVAILABLE',
          status: 'CANCELLED',
        },
        where: { clinicId: input.clinicId, status: 'SCHEDULED' },
      });
    }
  }

  private assertPeriod(startsAt: Date, endsAt: Date): void {
    if (endsAt.getTime() <= startsAt.getTime()) {
      throw subscriptionPeriodInvalid();
    }
  }

  private assertStaffWithinLimits(
    subscription: SubscriptionRecord,
    limits: {
      doctorLimit: number;
      doctorLimitLowered: boolean;
      receptionistLimit: number;
      receptionistLimitLowered: boolean;
    },
  ): void {
    const activeDoctorCount = subscription.clinic._count.doctors;
    const activeReceptionistCount = subscription.clinic._count.memberships;
    if (
      (!limits.doctorLimitLowered || activeDoctorCount <= limits.doctorLimit) &&
      (!limits.receptionistLimitLowered ||
        activeReceptionistCount <= limits.receptionistLimit)
    ) {
      return;
    }
    throw subscriptionStaffLimitBelowActiveCount({
      activeDoctorCount,
      activeReceptionistCount,
      doctorLimit: limits.doctorLimit,
      receptionistLimit: limits.receptionistLimit,
    });
  }

  private serialize(subscription: SubscriptionRecord): ClinicSubscription {
    const effectiveDoctorLimit =
      subscription.doctorLimitOverride ?? subscription.plan.doctorLimit;
    const effectiveReceptionistLimit =
      subscription.receptionistLimitOverride ??
      subscription.plan.receptionistLimit;
    const activeDoctorCount = subscription.clinic._count.doctors;
    const activeReceptionistCount = subscription.clinic._count.memberships;

    return clinicSubscriptionSchema.parse({
      activeDoctorCount,
      activeReceptionistCount,
      agreedPriceMinor: subscription.agreedPriceMinor,
      clinic: {
        id: subscription.clinic.id,
        name: subscription.clinic.name,
        slug: subscription.clinic.slug,
      },
      createdAt: subscription.createdAt.toISOString(),
      currency: subscription.currency,
      doctorLimitOverride: subscription.doctorLimitOverride,
      doctorOverLimit: activeDoctorCount > effectiveDoctorLimit,
      effectiveDoctorLimit,
      effectiveReceptionistLimit,
      endsAt: subscription.endsAt.toISOString(),
      id: subscription.id,
      plan: {
        code: subscription.plan.code,
        id: subscription.plan.id,
        isActive: subscription.plan.isActive,
        name: subscription.plan.name,
      },
      receptionistLimitOverride: subscription.receptionistLimitOverride,
      receptionistOverLimit:
        activeReceptionistCount > effectiveReceptionistLimit,
      startsAt: subscription.startsAt.toISOString(),
      status: subscription.status,
      updatedAt: subscription.updatedAt.toISOString(),
    });
  }
}
