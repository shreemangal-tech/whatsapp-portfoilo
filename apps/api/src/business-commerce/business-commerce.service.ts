import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  businessPaymentCreateSchema,
  businessPaymentSchema,
  businessPlanCreateSchema,
  businessPlanSchema,
  businessPlanUpdateSchema,
  businessSubscriptionSaveSchema,
  businessSubscriptionSchema,
  type BusinessPayment,
  type BusinessPlan,
  type BusinessSubscription,
} from '@clinic/contracts';
import type {
  BusinessPaymentModel,
  BusinessPlanModel,
  Prisma,
} from '@clinic/database';

import { AuditService } from '../audit/audit.service.js';
import { currentRequestId } from '../common/request-context.js';
import { DatabaseService } from '../database/database.service.js';

const subscriptionInclude = {
  business: { select: { id: true, name: true } },
  plan: { select: { id: true, code: true, name: true } },
} as const satisfies Prisma.BusinessSubscriptionInclude;

type SubscriptionRecord = Prisma.BusinessSubscriptionGetPayload<{
  include: typeof subscriptionInclude;
}>;

@Injectable()
export class BusinessCommerceService {
  constructor(
    private readonly database: DatabaseService,
    private readonly audit: AuditService,
  ) {}

  private plan(record: BusinessPlanModel): BusinessPlan {
    return businessPlanSchema.parse({
      id: record.id,
      code: record.code,
      name: record.name,
      description: record.description,
      priceMinor: record.priceMinor,
      currency: record.currency,
      billingPeriod: record.billingPeriod,
      ...(record.aiDailyReplyLimit === null
        ? {}
        : { aiDailyReplyLimit: record.aiDailyReplyLimit }),
      ...(record.aiDailyCompletionTokenLimit === null
        ? {}
        : { aiDailyCompletionTokenLimit: record.aiDailyCompletionTokenLimit }),
      ...(record.aiDailyPromptTokenThreshold === null
        ? {}
        : { aiDailyPromptTokenThreshold: record.aiDailyPromptTokenThreshold }),
      ...(record.aiDailyCostThresholdMicros === null
        ? {}
        : { aiDailyCostThresholdMicros: record.aiDailyCostThresholdMicros }),
      isActive: record.isActive,
      createdAt: record.createdAt.toISOString(),
      updatedAt: record.updatedAt.toISOString(),
    });
  }

  private subscription(record: SubscriptionRecord): BusinessSubscription {
    return businessSubscriptionSchema.parse({
      id: record.id,
      business: record.business,
      plan: record.plan,
      agreedPriceMinor: record.agreedPriceMinor,
      currency: record.currency,
      startsAt: record.startsAt.toISOString(),
      endsAt: record.endsAt.toISOString(),
      status: record.status,
      createdAt: record.createdAt.toISOString(),
      updatedAt: record.updatedAt.toISOString(),
    });
  }

  private payment(record: BusinessPaymentModel): BusinessPayment {
    return businessPaymentSchema.parse({
      ...record,
      paidAt: record.paidAt.toISOString(),
      periodFrom: record.periodFrom.toISOString().slice(0, 10),
      periodTo: record.periodTo.toISOString().slice(0, 10),
      createdAt: record.createdAt.toISOString(),
    });
  }

  async plans(): Promise<BusinessPlan[]> {
    const records = await this.database.client.businessPlan.findMany({
      orderBy: [{ isActive: 'desc' }, { name: 'asc' }, { id: 'asc' }],
    });
    return records.map((record) => this.plan(record));
  }

  async createPlan(actorUserId: string, raw: unknown): Promise<BusinessPlan> {
    const input = businessPlanCreateSchema.parse(raw);
    try {
      return await this.database.client.$transaction(async (tx) => {
        const created = await tx.businessPlan.create({
          data: {
            ...input,
            code: input.code.toUpperCase(),
            description: input.description ?? null,
            aiDailyReplyLimit: input.aiDailyReplyLimit ?? null,
            aiDailyCompletionTokenLimit:
              input.aiDailyCompletionTokenLimit ?? null,
            aiDailyPromptTokenThreshold:
              input.aiDailyPromptTokenThreshold ?? null,
            aiDailyCostThresholdMicros:
              input.aiDailyCostThresholdMicros ?? null,
          },
        });
        const after = this.plan(created);
        await this.audit.record(tx, {
          action: 'BUSINESS_PLAN_CREATED',
          actorUserId,
          before: {},
          after,
          entityId: created.id,
          entityType: 'BusinessPlan',
          requestId: currentRequestId(),
        });
        return after;
      });
    } catch (error) {
      if (this.uniqueError(error))
        throw new ConflictException(
          'A business plan with that code already exists.',
        );
      throw error;
    }
  }

  async updatePlan(
    planId: string,
    actorUserId: string,
    raw: unknown,
  ): Promise<BusinessPlan> {
    const input = businessPlanUpdateSchema.parse(raw);
    try {
      return await this.database.client.$transaction(async (tx) => {
        await tx.$queryRaw`SELECT id FROM business_plans WHERE id = ${planId}::uuid FOR UPDATE`;
        const beforeRecord = await tx.businessPlan.findUnique({
          where: { id: planId },
          include: { _count: { select: { subscriptions: true } } },
        });
        if (!beforeRecord)
          throw new NotFoundException('Business plan not found.');
        if (!beforeRecord.isActive || beforeRecord._count.subscriptions > 0) {
          throw new ConflictException(
            'Archived or assigned plans cannot be edited. Create a new plan version.',
          );
        }
        const before = this.plan(beforeRecord);
        const updated = await tx.businessPlan.update({
          where: { id: planId },
          data: {
            ...(input.code !== undefined
              ? { code: input.code.toUpperCase() }
              : {}),
            ...(input.name !== undefined ? { name: input.name } : {}),
            ...(input.description !== undefined
              ? { description: input.description }
              : {}),
            ...(input.priceMinor !== undefined
              ? { priceMinor: input.priceMinor }
              : {}),
            ...(input.currency !== undefined
              ? { currency: input.currency }
              : {}),
            ...(input.billingPeriod !== undefined
              ? { billingPeriod: input.billingPeriod }
              : {}),
            ...(input.aiDailyReplyLimit !== undefined
              ? { aiDailyReplyLimit: input.aiDailyReplyLimit }
              : {}),
            ...(input.aiDailyCompletionTokenLimit !== undefined
              ? {
                  aiDailyCompletionTokenLimit:
                    input.aiDailyCompletionTokenLimit,
                }
              : {}),
            ...(input.aiDailyPromptTokenThreshold !== undefined
              ? {
                  aiDailyPromptTokenThreshold:
                    input.aiDailyPromptTokenThreshold,
                }
              : {}),
            ...(input.aiDailyCostThresholdMicros !== undefined
              ? { aiDailyCostThresholdMicros: input.aiDailyCostThresholdMicros }
              : {}),
          },
        });
        const after = this.plan(updated);
        await this.audit.record(tx, {
          action: 'BUSINESS_PLAN_UPDATED',
          actorUserId,
          before,
          after,
          entityId: planId,
          entityType: 'BusinessPlan',
          requestId: currentRequestId(),
        });
        return after;
      });
    } catch (error) {
      if (this.uniqueError(error))
        throw new ConflictException(
          'A business plan with that code already exists.',
        );
      throw error;
    }
  }

  async archivePlan(
    planId: string,
    actorUserId: string,
  ): Promise<BusinessPlan> {
    return this.database.client.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM business_plans WHERE id = ${planId}::uuid FOR UPDATE`;
      const current = await tx.businessPlan.findUnique({
        where: { id: planId },
      });
      if (!current) throw new NotFoundException('Business plan not found.');
      if (!current.isActive) return this.plan(current);
      const before = this.plan(current);
      const after = this.plan(
        await tx.businessPlan.update({
          where: { id: planId },
          data: { isActive: false },
        }),
      );
      await this.audit.record(tx, {
        action: 'BUSINESS_PLAN_ARCHIVED',
        actorUserId,
        before,
        after,
        entityId: planId,
        entityType: 'BusinessPlan',
        requestId: currentRequestId(),
      });
      return after;
    });
  }

  async subscriptions(): Promise<BusinessSubscription[]> {
    const items = await this.database.client.businessSubscription.findMany({
      include: subscriptionInclude,
      orderBy: [{ business: { name: 'asc' } }, { id: 'asc' }],
    });
    return items.map((item) => this.subscription(item));
  }

  async saveSubscription(
    businessId: string,
    actorUserId: string,
    raw: unknown,
  ): Promise<BusinessSubscription> {
    const input = businessSubscriptionSaveSchema.parse(raw);
    return this.database.client.$transaction(async (tx) => {
      // Share the tenant lock with bookings, owner edits and payment recording.
      await tx.$queryRaw`SELECT id FROM clinics WHERE id = ${businessId}::uuid FOR UPDATE`;
      const business = await tx.clinic.findUnique({
        where: { id: businessId },
        select: { businessWorkspace: true, deletedAt: true },
      });
      if (!business?.businessWorkspace || business.deletedAt) {
        throw new NotFoundException('Business workspace not found.');
      }
      const previous = await tx.businessSubscription.findUnique({
        where: { businessId },
        include: subscriptionInclude,
      });
      // Assignment takes a row lock compatible with immutable assigned-plan
      // edits. A concurrent plan update/archive must finish before we assign.
      await tx.$queryRaw`SELECT id FROM business_plans WHERE id = ${input.planId}::uuid FOR SHARE`;
      const plan = await tx.businessPlan.findUnique({
        where: { id: input.planId },
      });
      if (!plan) throw new NotFoundException('Business plan not found.');
      if (!plan.isActive && previous?.planId !== plan.id) {
        throw new ConflictException('Cannot assign an archived business plan.');
      }
      const saved = await tx.businessSubscription.upsert({
        where: { businessId },
        create: {
          businessId,
          planId: plan.id,
          agreedPriceMinor: input.agreedPriceMinor ?? plan.priceMinor,
          currency: plan.currency,
          startsAt: new Date(input.startsAt),
          endsAt: new Date(input.endsAt),
          status: input.status,
        },
        update: {
          planId: plan.id,
          agreedPriceMinor:
            input.agreedPriceMinor ??
            (previous?.planId === plan.id
              ? previous.agreedPriceMinor
              : plan.priceMinor),
          currency: plan.currency,
          startsAt: new Date(input.startsAt),
          endsAt: new Date(input.endsAt),
          status: input.status,
        },
        include: subscriptionInclude,
      });
      const after = this.subscription(saved);
      await this.audit.record(tx, {
        action: previous
          ? 'BUSINESS_SUBSCRIPTION_UPDATED'
          : 'BUSINESS_SUBSCRIPTION_CREATED',
        actorUserId,
        before: previous ? this.subscription(previous) : {},
        after,
        clinicId: businessId,
        entityId: saved.id,
        entityType: 'BusinessSubscription',
        requestId: currentRequestId(),
      });
      return after;
    });
  }

  async payments(businessId?: string): Promise<BusinessPayment[]> {
    const records = await this.database.client.businessPayment.findMany({
      ...(businessId ? { where: { businessId } } : {}),
      orderBy: [{ paidAt: 'desc' }, { id: 'desc' }],
      take: 100,
    });
    return records.map((record) => this.payment(record));
  }

  async recordPayment(
    businessId: string,
    actorUserId: string,
    raw: unknown,
  ): Promise<BusinessPayment> {
    const input = businessPaymentCreateSchema.parse(raw);
    return this.database.client.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM clinics WHERE id = ${businessId}::uuid FOR UPDATE`;
      const business = await tx.clinic.findUnique({
        where: { id: businessId },
        select: { businessWorkspace: true, deletedAt: true },
      });
      if (!business?.businessWorkspace || business.deletedAt) {
        throw new NotFoundException('Business workspace not found.');
      }
      const existing = await tx.businessPayment.findUnique({
        where: {
          businessId_idempotencyKey: {
            businessId,
            idempotencyKey: input.idempotencyKey,
          },
        },
      });
      if (existing) {
        // A retry remains idempotent even if the business changed plans since
        // the original record was saved. It belongs to the original subscription.
        const same =
          existing.amountMinor === input.amountMinor &&
          existing.method === input.method &&
          existing.paidAt.getTime() === new Date(input.paidAt).getTime() &&
          existing.periodFrom.toISOString().slice(0, 10) === input.periodFrom &&
          existing.periodTo.toISOString().slice(0, 10) === input.periodTo &&
          existing.reference === (input.reference ?? null) &&
          existing.notes === (input.notes ?? null);
        if (!same)
          throw new ConflictException(
            'Payment idempotency key was used for different details.',
          );
        return this.payment(existing);
      }
      const subscription = await tx.businessSubscription.findUnique({
        where: { businessId },
      });
      if (!subscription) {
        throw new BadRequestException(
          'Assign a business subscription before recording a payment.',
        );
      }
      const created = await tx.businessPayment.create({
        data: {
          businessId,
          subscriptionId: subscription.id,
          planId: subscription.planId,
          idempotencyKey: input.idempotencyKey,
          amountMinor: input.amountMinor,
          currency: subscription.currency,
          method: input.method,
          paidAt: new Date(input.paidAt),
          periodFrom: new Date(input.periodFrom + 'T00:00:00.000Z'),
          periodTo: new Date(input.periodTo + 'T00:00:00.000Z'),
          reference: input.reference ?? null,
          notes: input.notes ?? null,
          recordedByUserId: actorUserId,
        },
      });
      const after = this.payment(created);
      await this.audit.record(tx, {
        action: 'BUSINESS_PAYMENT_RECORDED',
        actorUserId,
        before: {},
        after,
        clinicId: businessId,
        entityId: created.id,
        entityType: 'BusinessPayment',
        requestId: currentRequestId(),
      });
      // A recorded payment never silently renews or reactivates a subscription.
      return after;
    });
  }

  private uniqueError(error: unknown): boolean {
    return (
      typeof error === 'object' &&
      error !== null &&
      'code' in error &&
      error.code === 'P2002'
    );
  }
}
