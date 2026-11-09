import { BadRequestException, Injectable } from '@nestjs/common';

import {
  createPlanSchema,
  missingPlanFeatures,
  type PlanFeatureKey,
  planFeatureKeyValues,
  platformPlanSchema,
  updatePlanSchema,
  type PlatformPlan,
} from '@clinic/contracts';
import type { Prisma } from '@clinic/database';

import { currentRequestId } from '../common/request-context.js';
import { DatabaseService } from '../database/database.service.js';
import {
  planCodeConflict,
  planImmutable,
  planNotFound,
} from './plan.errors.js';
import { PlatformAuditService } from './platform-audit.service.js';

const planInclude = {
  features: {
    orderBy: { featureKey: 'asc' },
    select: { enabled: true, featureKey: true },
  },
} as const satisfies Prisma.PlanInclude;

type PlanRecord = Prisma.PlanGetPayload<{ include: typeof planInclude }>;

@Injectable()
export class PlanService {
  constructor(
    private readonly database: DatabaseService,
    private readonly audit: PlatformAuditService,
  ) {}

  async list(): Promise<PlatformPlan[]> {
    const plans = await this.database.client.plan.findMany({
      include: planInclude,
      orderBy: [{ isActive: 'desc' }, { name: 'asc' }, { id: 'asc' }],
    });
    return plans.map((plan) => this.serialize(plan));
  }

  async create(actorUserId: string, rawInput: unknown): Promise<PlatformPlan> {
    const input = createPlanSchema.parse(rawInput);
    this.assertDependencies(input.features);
    const code = input.code.trim().toUpperCase();
    try {
      return await this.database.client.$transaction(async (transaction) => {
        const created = await transaction.plan.create({
          data: {
            billingPeriod: input.billingPeriod,
            code,
            currency: input.currency,
            description: input.description ?? null,
            doctorLimit: input.doctorLimit,
            name: input.name,
            priceMinor: input.priceMinor,
            receptionistLimit: input.receptionistLimit,
          },
        });
        if (input.features.length > 0) {
          await transaction.planFeature.createMany({
            data: input.features.map((featureKey) => ({
              enabled: true,
              featureKey,
              planId: created.id,
            })),
          });
        }
        const plan = await transaction.plan.findUniqueOrThrow({
          include: planInclude,
          where: { id: created.id },
        });
        const serialized = this.serialize(plan);
        await this.audit.record(transaction, {
          action: 'PLATFORM_PLAN_CREATED',
          actorUserId,
          after: serialized,
          before: {},
          entityId: plan.id,
          entityType: 'PLAN',
          requestId: currentRequestId(),
        });
        return serialized;
      });
    } catch (error: unknown) {
      if (this.isUniqueConflict(error)) throw planCodeConflict();
      throw error;
    }
  }

  async update(
    planId: string,
    actorUserId: string,
    rawInput: unknown,
  ): Promise<PlatformPlan> {
    const input = updatePlanSchema.parse(rawInput);
    try {
      return await this.database.client.$transaction(async (transaction) => {
        await transaction.$queryRaw`
          SELECT id FROM plans WHERE id = ${planId}::uuid FOR UPDATE
        `;
        const beforeRecord = await transaction.plan.findUnique({
          include: {
            ...planInclude,
            _count: { select: { subscriptions: true } },
          },
          where: { id: planId },
        });
        if (beforeRecord === null) throw planNotFound();
        if (!beforeRecord.isActive) throw planImmutable('ARCHIVED');
        if (beforeRecord._count.subscriptions > 0)
          throw planImmutable('ASSIGNED');
        if (input.features !== undefined)
          this.assertDependencies(input.features);
        const before = this.serialize(beforeRecord);

        await transaction.plan.update({
          data: {
            ...(input.billingPeriod === undefined
              ? {}
              : { billingPeriod: input.billingPeriod }),
            ...(input.code === undefined
              ? {}
              : { code: input.code.trim().toUpperCase() }),
            ...(input.currency === undefined
              ? {}
              : { currency: input.currency }),
            ...(input.description === undefined
              ? {}
              : { description: input.description }),
            ...(input.doctorLimit === undefined
              ? {}
              : { doctorLimit: input.doctorLimit }),
            ...(input.name === undefined ? {} : { name: input.name }),
            ...(input.priceMinor === undefined
              ? {}
              : { priceMinor: input.priceMinor }),
            ...(input.receptionistLimit === undefined
              ? {}
              : { receptionistLimit: input.receptionistLimit }),
          },
          where: { id: planId },
        });

        if (input.features !== undefined) {
          await transaction.planFeature.deleteMany({ where: { planId } });
          if (input.features.length > 0) {
            await transaction.planFeature.createMany({
              data: input.features.map((featureKey) => ({
                enabled: true,
                featureKey,
                planId,
              })),
            });
          }
        }

        const afterRecord = await transaction.plan.findUniqueOrThrow({
          include: planInclude,
          where: { id: planId },
        });
        const after = this.serialize(afterRecord);
        await this.audit.record(transaction, {
          action: 'PLATFORM_PLAN_UPDATED',
          actorUserId,
          after,
          before,
          entityId: planId,
          entityType: 'PLAN',
          requestId: currentRequestId(),
        });
        return after;
      });
    } catch (error: unknown) {
      if (this.isUniqueConflict(error)) throw planCodeConflict();
      throw error;
    }
  }

  async archive(planId: string, actorUserId: string): Promise<PlatformPlan> {
    return this.database.client.$transaction(async (transaction) => {
      const beforeRecord = await transaction.plan.findUnique({
        include: planInclude,
        where: { id: planId },
      });
      if (beforeRecord === null) throw planNotFound();
      const before = this.serialize(beforeRecord);
      const afterRecord = await transaction.plan.update({
        data: { isActive: false },
        include: planInclude,
        where: { id: planId },
      });
      const after = this.serialize(afterRecord);
      await this.audit.record(transaction, {
        action: 'PLATFORM_PLAN_UPDATED',
        actorUserId,
        after,
        before,
        entityId: planId,
        entityType: 'PLAN',
        requestId: currentRequestId(),
      });
      return after;
    });
  }

  private serialize(plan: PlanRecord): PlatformPlan {
    const enabled = new Set(
      plan.features.flatMap(({ enabled, featureKey }) =>
        enabled ? [featureKey] : [],
      ),
    );
    return platformPlanSchema.parse({
      ...plan,
      createdAt: plan.createdAt.toISOString(),
      description: plan.description,
      features: planFeatureKeyValues.filter((feature) => enabled.has(feature)),
      updatedAt: plan.updatedAt.toISOString(),
    });
  }

  private isUniqueConflict(error: unknown): boolean {
    return (
      typeof error === 'object' &&
      error !== null &&
      'code' in error &&
      error.code === 'P2002'
    );
  }

  private assertDependencies(features: readonly PlanFeatureKey[]): void {
    const missingFeatures = missingPlanFeatures(features);
    if (missingFeatures.length > 0)
      throw new BadRequestException({
        code: 'PLAN_FEATURE_DEPENDENCIES_MISSING',
        message: `Selected plan modules require: ${missingFeatures.join(', ')}.`,
        missingFeatures,
        statusCode: 400,
      });
  }
}
