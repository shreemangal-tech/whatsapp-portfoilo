import { randomUUID } from 'node:crypto';
import type { Firestore } from 'firebase-admin/firestore';
import {
  conditionalTransaction,
  type ConditionalTransaction,
} from '@clinic/firestore';
import { z } from 'zod';
import {
  createClinicSubscriptionSchema,
  updateClinicSubscriptionSchema,
  clinicSubscriptionSchema,
} from '@clinic/contracts';
import type {
  FirebaseAccessService,
  FirebaseActor,
} from '../identity/access.service.js';
import { BackendError } from '../errors.js';
import { clinicRecordSchema } from '../platform/clinic-record.js';
import {
  planRecordSchema,
  subscriptionRecordSchema,
} from './billing-records.js';

type Subscription = z.infer<typeof subscriptionRecordSchema>;
export class FirebaseSubscriptionService {
  constructor(
    private readonly db: Firestore,
    private readonly access: FirebaseAccessService,
  ) {}
  async list(actor: FirebaseActor) {
    await this.access.requirePlatformOwner(actor);
    const docs = await this.db.collection('clinicSubscriptions').get();
    const results = await Promise.all(
      docs.docs.map((doc) =>
        conditionalTransaction(this.db, async (tx) => {
          await this.access.requirePlatformOwner(actor, tx);
          const fresh = await tx.get(doc.ref);
          if (!fresh.exists) return null;
          const row = subscriptionRecordSchema.parse(fresh.data());
          if (row.clinicId !== doc.id)
            throw new BackendError(
              503,
              'SUBSCRIPTION_DATA_INVALID',
              'The subscription reference is inconsistent.',
            );
          const clinic = await tx.get(this.db.doc('clinics/' + row.clinicId));
          // A durable purge hides its own billing row without making every
          // other clinic's platform subscription list fail during cleanup.
          if (clinic.data()?.purgeJobId !== undefined) return null;
          return (await this.view(tx, row)).public;
        }),
      ),
    );
    await this.access.requirePlatformOwner(actor);
    return results
      .filter((row) => row !== null)
      .sort(
        (a, b) =>
          a.clinic.name.localeCompare(b.clinic.name) ||
          a.id.localeCompare(b.id),
      );
  }
  async get(actor: FirebaseActor, clinicId: string) {
    this.id(clinicId);
    return conditionalTransaction(this.db, async (tx) => {
      await this.access.requirePlatformOwner(actor, tx);
      const doc = await tx.get(this.db.doc(`clinicSubscriptions/${clinicId}`));
      if (!doc.exists) throw this.notFound();
      return (await this.view(tx, subscriptionRecordSchema.parse(doc.data())))
        .public;
    });
  }
  async create(actor: FirebaseActor, clinicId: string, raw: unknown) {
    this.id(clinicId);
    const input = createClinicSubscriptionSchema.strict().safeParse(raw);
    if (!input.success) throw this.invalid();
    return conditionalTransaction(this.db, async (tx) => {
      await this.access.requirePlatformOwner(actor, tx);
      const subRef = this.db.doc(`clinicSubscriptions/${clinicId}`);
      const [clinic, existing, planDoc] = await tx.getAll(
        this.db.doc(`clinics/${clinicId}`),
        subRef,
        this.db.doc(`plans/${input.data.planId}`),
      );
      if (!clinic?.exists || clinic.data()?.purgeJobId !== undefined)
        throw this.notFound();
      if (existing?.exists)
        throw new BackendError(
          409,
          'CLINIC_SUBSCRIPTION_ALREADY_EXISTS',
          'This clinic already has a subscription.',
        );
      if (!planDoc?.exists)
        throw new BackendError(
          404,
          'PLAN_NOT_FOUND',
          'The requested plan was not found.',
        );
      const plan = planRecordSchema.parse(planDoc.data());
      if (!plan.isActive || plan.deletedAt !== null)
        throw new BackendError(
          409,
          'PLAN_NOT_ACTIVE',
          'An archived plan cannot be newly assigned to a clinic.',
        );
      const at = new Date().toISOString();
      const record = subscriptionRecordSchema.parse({
        ...input.data,
        id: randomUUID(),
        clinicId,
        agreedPriceMinor: input.data.agreedPriceMinor ?? plan.priceMinor,
        currency: input.data.currency ?? plan.currency,
        doctorLimitOverride: input.data.doctorLimitOverride ?? null,
        receptionistLimitOverride: input.data.receptionistLimitOverride ?? null,
        createdAt: at,
        updatedAt: at,
      });
      const view = await this.view(tx, record);
      tx.create(subRef, record);
      tx.update(planDoc.ref, { assignmentCount: plan.assignmentCount + 1 });
      this.changed(tx, actor, record, {}, view.public);
      return view.public;
    });
  }
  async update(actor: FirebaseActor, clinicId: string, raw: unknown) {
    this.id(clinicId);
    const input = updateClinicSubscriptionSchema.strict().safeParse(raw);
    if (!input.success) throw this.invalid();
    return conditionalTransaction(this.db, async (tx) => {
      await this.access.requirePlatformOwner(actor, tx);
      const ref = this.db.doc(`clinicSubscriptions/${clinicId}`);
      const doc = await tx.get(ref);
      if (!doc.exists) throw this.notFound();
      const before = subscriptionRecordSchema.parse(doc.data());
      const oldView = await this.view(tx, before);
      const changedPlan =
        input.data.planId !== undefined && input.data.planId !== before.planId;
      const planId = input.data.planId ?? before.planId;
      const targetDoc = await tx.get(this.db.doc(`plans/${planId}`));
      if (!targetDoc.exists)
        throw new BackendError(
          404,
          'PLAN_NOT_FOUND',
          'The requested plan was not found.',
        );
      const target = planRecordSchema.parse(targetDoc.data());
      if (changedPlan && (!target.isActive || target.deletedAt !== null))
        throw new BackendError(
          409,
          'PLAN_NOT_ACTIVE',
          'An archived plan cannot be newly assigned to a clinic.',
        );
      const after = subscriptionRecordSchema.parse({
        ...before,
        ...input.data,
        planId,
        agreedPriceMinor:
          input.data.agreedPriceMinor ??
          (changedPlan ? target.priceMinor : before.agreedPriceMinor),
        currency:
          input.data.currency ??
          (changedPlan ? target.currency : before.currency),
        updatedAt: new Date().toISOString(),
      });
      if (Date.parse(after.endsAt) <= Date.parse(after.startsAt))
        throw new BackendError(
          400,
          'SUBSCRIPTION_PERIOD_INVALID',
          'Subscription end must be after its start.',
        );
      const next = await this.view(tx, after);
      const previous = oldView.public;
      const value = next.public;
      if (
        (value.effectiveDoctorLimit < previous.effectiveDoctorLimit &&
          value.activeDoctorCount > value.effectiveDoctorLimit) ||
        (value.effectiveReceptionistLimit <
          previous.effectiveReceptionistLimit &&
          value.activeReceptionistCount > value.effectiveReceptionistLimit)
      )
        throw new BackendError(
          409,
          'SUBSCRIPTION_STAFF_LIMIT_BELOW_ACTIVE_COUNT',
          'Deactivate staff before applying subscription limits below current active usage.',
          {
            details: {
              activeDoctorCount: value.activeDoctorCount,
              activeReceptionistCount: value.activeReceptionistCount,
              doctorLimit: value.effectiveDoctorLimit,
              receptionistLimit: value.effectiveReceptionistLimit,
            },
          },
        );
      if (changedPlan && oldView.plan.assignmentCount < 1)
        throw new BackendError(
          503,
          'DEPENDENCY_NOT_READY',
          'The plan assignment ledger is inconsistent.',
        );
      tx.set(ref, after);
      if (changedPlan) {
        tx.update(this.db.doc(`plans/${before.planId}`), {
          assignmentCount: oldView.plan.assignmentCount - 1,
        });
        tx.update(targetDoc.ref, {
          assignmentCount: target.assignmentCount + 1,
        });
      }
      this.changed(tx, actor, after, previous, value);
      return value;
    });
  }
  private async view(tx: ConditionalTransaction, record: Subscription) {
    const [clinicDoc, planDoc] = await tx.getAll(
      this.db.doc(`clinics/${record.clinicId}`),
      this.db.doc(`plans/${record.planId}`),
    );
    if (clinicDoc?.data()?.purgeJobId !== undefined) throw this.notFound();
    const clinic = clinicRecordSchema.parse(clinicDoc?.data());
    const plan = planRecordSchema.parse(planDoc?.data());
    const clinicRef = this.db.doc(`clinics/${record.clinicId}`);
    const doctors = await tx.count(
      this.db
        .collection(`${clinicRef.path}/doctors`)
        .where('isActive', '==', true),
      clinicRef,
    );
    const receptionists = await tx.count(
      this.db
        .collection(`${clinicRef.path}/members`)
        .where('role', '==', 'RECEPTIONIST')
        .where('status', '==', 'ACTIVE'),
      clinicRef,
    );
    const doctorLimit = record.doctorLimitOverride ?? plan.doctorLimit;
    const receptionistLimit =
      record.receptionistLimitOverride ?? plan.receptionistLimit;
    return {
      plan,
      public: clinicSubscriptionSchema.parse({
        ...record,
        clinic: { id: clinic.id, name: clinic.name, slug: clinic.slug },
        plan: {
          id: plan.id,
          code: plan.code,
          name: plan.name,
          isActive: plan.isActive,
        },
        activeDoctorCount: doctors,
        activeReceptionistCount: receptionists,
        effectiveDoctorLimit: doctorLimit,
        effectiveReceptionistLimit: receptionistLimit,
        doctorOverLimit: doctors > doctorLimit,
        receptionistOverLimit: receptionists > receptionistLimit,
      }),
    };
  }
  private changed(
    tx: ConditionalTransaction,
    actor: FirebaseActor,
    record: Subscription,
    before: unknown,
    after: unknown,
  ) {
    tx.update(this.db.doc(`clinics/${record.clinicId}`), {
      _entitlementFence: randomUUID(),
    });
    tx.set(this.db.doc(`entitlementReconciliations/${record.clinicId}`), {
      clinicId: record.clinicId,
      revision: randomUUID(),
      status: 'PENDING',
      processedCount: 0,
      failureCode: null,
      updatedAt: new Date().toISOString(),
    });
    tx.create(this.db.doc(`platformAuditLogs/${randomUUID()}`), {
      actorUserId: actor.user.id,
      action: Object.keys(before as object).length
        ? 'PLATFORM_SUBSCRIPTION_UPDATED'
        : 'PLATFORM_SUBSCRIPTION_CREATED',
      entityType: 'CLINIC_SUBSCRIPTION',
      entityId: record.id,
      before,
      after,
      createdAt: new Date().toISOString(),
    });
  }
  private invalid() {
    return new BackendError(
      400,
      'INVALID_INPUT',
      'The request body is invalid.',
    );
  }
  private id(id: string) {
    if (!z.uuid().safeParse(id).success) throw this.invalid();
  }
  private notFound() {
    return new BackendError(
      404,
      'CLINIC_SUBSCRIPTION_NOT_FOUND',
      'No subscription is assigned to this clinic.',
    );
  }
}
