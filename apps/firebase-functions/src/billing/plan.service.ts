import { randomUUID } from 'node:crypto';
import type { Firestore } from 'firebase-admin/firestore';
import {
  conditionalTransaction,
  type ConditionalTransaction,
} from '@clinic/firestore';
import {
  createPlanSchema,
  updatePlanSchema,
  platformPlanSchema,
  missingPlanFeatures,
  planFeatureKeyValues,
  type PlanFeatureKey,
} from '@clinic/contracts';
import type {
  FirebaseAccessService,
  FirebaseActor,
} from '../identity/access.service.js';
import { BackendError } from '../errors.js';
import { planRecordSchema } from './billing-records.js';
import { z } from 'zod';

export class FirebasePlanService {
  constructor(
    private readonly db: Firestore,
    private readonly access: FirebaseAccessService,
  ) {}
  async list(actor: FirebaseActor) {
    await this.access.requirePlatformOwner(actor);
    const plans = (await this.db.collection('plans').get()).docs
      .map((doc) => planRecordSchema.parse(doc.data()))
      .filter((plan) => plan.deletedAt === null);
    await this.access.requirePlatformOwner(actor);
    return plans
      .sort(
        (a, b) =>
          Number(b.isActive) - Number(a.isActive) ||
          a.name.localeCompare(b.name) ||
          a.id.localeCompare(b.id),
      )
      .map((plan) => platformPlanSchema.parse(plan));
  }
  async create(actor: FirebaseActor, raw: unknown) {
    const parsed = createPlanSchema.strict().safeParse(raw);
    if (!parsed.success)
      throw new BackendError(
        400,
        'INVALID_INPUT',
        'The request body is invalid.',
      );
    const input = parsed.data;
    this.dependencies(input.features);
    const id = randomUUID();
    const code = input.code.toUpperCase();
    return conditionalTransaction(this.db, async (tx) => {
      await this.access.requirePlatformOwner(actor, tx);
      const claimRef = this.db.doc(`planCodes/${code}`);
      if ((await tx.get(claimRef)).exists)
        throw new BackendError(
          409,
          'PLAN_CODE_CONFLICT',
          'That plan code is already in use.',
        );
      const at = new Date().toISOString();
      const plan = planRecordSchema.parse({
        ...input,
        id,
        code,
        description: input.description ?? null,
        features: planFeatureKeyValues.filter((feature) =>
          input.features.includes(feature),
        ),
        isActive: true,
        createdAt: at,
        updatedAt: at,
        assignmentCount: 0,
        deletedAt: null,
      });
      tx.create(this.db.doc(`plans/${id}`), plan);
      tx.create(claimRef, { planId: id });
      this.audit(
        tx,
        actor,
        id,
        'PLATFORM_PLAN_CREATED',
        {},
        platformPlanSchema.parse(plan),
      );
      return platformPlanSchema.parse(plan);
    });
  }
  async update(actor: FirebaseActor, id: string, raw: unknown) {
    if (!z.uuid().safeParse(id).success)
      throw new BackendError(400, 'INVALID_INPUT', 'The plan ID is invalid.');
    const input = updatePlanSchema.strict().safeParse(raw);
    if (!input.success)
      throw new BackendError(
        400,
        'INVALID_INPUT',
        'The request body is invalid.',
      );
    if (input.data.features !== undefined)
      this.dependencies(input.data.features);
    return conditionalTransaction(this.db, async (tx) => {
      await this.access.requirePlatformOwner(actor, tx);
      const ref = this.db.doc(`plans/${id}`);
      const snapshot = await tx.get(ref);
      if (!snapshot.exists)
        throw new BackendError(404, 'PLAN_NOT_FOUND', 'Plan not found.');
      const before = planRecordSchema.parse(snapshot.data());
      if (
        !before.isActive ||
        before.assignmentCount > 0 ||
        before.deletedAt !== null
      )
        throw new BackendError(
          409,
          'PLAN_IMMUTABLE',
          'Create a new plan version and reassign clinics deliberately.',
          {
            reason:
              !before.isActive || before.deletedAt !== null
                ? 'ARCHIVED'
                : 'ASSIGNED',
          },
        );
      const code = input.data.code?.toUpperCase() ?? before.code;
      const oldRef = this.db.doc(`planCodes/${before.code}`);
      const newRef = this.db.doc(`planCodes/${code}`);
      const [oldClaim, newClaim] = await tx.getAll(oldRef, newRef);
      if (
        oldClaim?.data()?.planId !== id ||
        (newClaim?.exists && newClaim.data()?.planId !== id)
      )
        throw new BackendError(
          409,
          'PLAN_CODE_CONFLICT',
          'That plan code is already in use.',
        );
      const after = planRecordSchema.parse({
        ...before,
        ...input.data,
        code,
        features: planFeatureKeyValues.filter((feature) =>
          (input.data.features ?? before.features).includes(feature),
        ),
        updatedAt: new Date().toISOString(),
      });
      if (oldRef.path !== newRef.path) tx.delete(oldRef);
      tx.set(newRef, { planId: id });
      tx.set(ref, after);
      this.audit(
        tx,
        actor,
        id,
        'PLATFORM_PLAN_UPDATED',
        platformPlanSchema.parse(before),
        platformPlanSchema.parse(after),
      );
      return platformPlanSchema.parse(after);
    });
  }
  async archive(actor: FirebaseActor, id: string) {
    if (!z.uuid().safeParse(id).success)
      throw new BackendError(400, 'INVALID_INPUT', 'The plan ID is invalid.');
    return conditionalTransaction(this.db, async (tx) => {
      await this.access.requirePlatformOwner(actor, tx);
      const ref = this.db.doc(`plans/${id}`);
      const snapshot = await tx.get(ref);
      if (snapshot.data()?.purgeJobId !== undefined)
        throw new BackendError(404, 'PLAN_NOT_FOUND', 'Plan not found.');
      const before = planRecordSchema.safeParse(snapshot.data());
      if (!before.success)
        throw new BackendError(404, 'PLAN_NOT_FOUND', 'Plan not found.');
      const after = {
        ...before.data,
        isActive: false,
        updatedAt: new Date().toISOString(),
      };
      tx.update(ref, { isActive: false, updatedAt: after.updatedAt });
      this.audit(
        tx,
        actor,
        id,
        'PLATFORM_PLAN_UPDATED',
        platformPlanSchema.parse(before.data),
        platformPlanSchema.parse(after),
      );
      return platformPlanSchema.parse(after);
    });
  }
  private dependencies(features: readonly PlanFeatureKey[]) {
    const missingFeatures = missingPlanFeatures(features);
    if (missingFeatures.length)
      throw new BackendError(
        400,
        'PLAN_FEATURE_DEPENDENCIES_MISSING',
        `Selected plan modules require: ${missingFeatures.join(', ')}.`,
        { missingFeatures },
      );
  }
  private audit(
    tx: ConditionalTransaction,
    actor: FirebaseActor,
    id: string,
    action: string,
    before: unknown,
    after: unknown,
  ) {
    tx.create(this.db.doc(`platformAuditLogs/${randomUUID()}`), {
      action,
      actorUserId: actor.user.id,
      entityType: 'PLAN',
      entityId: id,
      before,
      after,
      createdAt: new Date().toISOString(),
    });
  }
}
