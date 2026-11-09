import type { Firestore } from 'firebase-admin/firestore';
import type { ConditionalTransaction } from '@clinic/firestore';
import { z } from 'zod';
import {
  planEntitlementSchema,
  planFeatureKeyValues,
  effectivePlanFeatures,
  entitlementDenial,
  type PlanFeatureKey,
} from '@clinic/contracts';
import { BackendError } from '../errors.js';
import {
  planRecordSchema,
  subscriptionRecordSchema,
} from './billing-records.js';

export class FirebaseEntitlementService {
  constructor(
    private readonly db: Firestore,
    private readonly now = () => Date.now(),
  ) {}
  async get(reader: Pick<ConditionalTransaction, 'getAll'>, clinicId: string) {
    const id = z.uuid().parse(clinicId);
    const [clinicDoc, subDoc] = await reader.getAll(
      this.db.doc(`clinics/${id}`),
      this.db.doc(`clinicSubscriptions/${id}`),
    );
    const clinic = z
      .object({ entitlementMode: z.enum(['RESTRICTED', 'LEGACY_FULL_ACCESS']) })
      .parse(clinicDoc?.data());
    if (!subDoc?.exists)
      return planEntitlementSchema.parse({
        source:
          clinic.entitlementMode === 'LEGACY_FULL_ACCESS'
            ? 'LEGACY_FULL_ACCESS'
            : 'UNASSIGNED',
        features:
          clinic.entitlementMode === 'LEGACY_FULL_ACCESS'
            ? [...planFeatureKeyValues]
            : [],
        plan: null,
        doctorLimit: null,
        receptionistLimit: null,
      });
    const sub = subscriptionRecordSchema.parse(subDoc.data());
    if (sub.clinicId !== id)
      throw new BackendError(
        403,
        'TENANT_MISMATCH',
        'The subscription does not belong to this clinic.',
      );
    const [planDoc] = await reader.getAll(this.db.doc(`plans/${sub.planId}`));
    const plan = planRecordSchema.parse(planDoc?.data());
    return planEntitlementSchema.parse({
      source: 'SUBSCRIPTION',
      plan: {
        id: plan.id,
        code: plan.code,
        name: plan.name,
        isActive: plan.isActive,
      },
      features: effectivePlanFeatures(plan.features),
      doctorLimit: sub.doctorLimitOverride ?? plan.doctorLimit,
      receptionistLimit:
        sub.receptionistLimitOverride ?? plan.receptionistLimit,
      subscriptionStatus: sub.status,
      subscriptionStartsAt: sub.startsAt,
      subscriptionEndsAt: sub.endsAt,
    });
  }
  async assertFeatures(
    reader: Pick<ConditionalTransaction, 'getAll'>,
    clinicId: string,
    features: readonly PlanFeatureKey[],
  ) {
    if (!features.length) return;
    const denial = entitlementDenial(
      await this.get(reader, clinicId),
      features,
      this.now(),
    );
    if (denial !== null)
      throw new BackendError(
        403,
        denial.code,
        denial.code === 'CLINIC_SUBSCRIPTION_INACTIVE'
          ? 'The clinic subscription is not active for operational access.'
          : 'This feature is not included in the clinic plan.',
        denial,
      );
  }
  async capacity(
    tx: ConditionalTransaction,
    clinicId: string,
    kind: 'doctor' | 'receptionist',
  ) {
    const entitlement = await this.get(tx, clinicId);
    const clinicRef = this.db.doc(`clinics/${clinicId}`);
    const query =
      kind === 'doctor'
        ? this.db
            .collection(`clinics/${clinicId}/doctors`)
            .where('isActive', '==', true)
        : this.db
            .collection(`clinics/${clinicId}/members`)
            .where('role', '==', 'RECEPTIONIST')
            .where('status', '==', 'ACTIVE');
    const count = await tx.count(query, clinicRef);
    const limit =
      kind === 'doctor'
        ? entitlement.doctorLimit
        : entitlement.receptionistLimit;
    if (limit !== null && count >= limit)
      throw new BackendError(
        409,
        kind === 'doctor'
          ? 'PLAN_DOCTOR_LIMIT_REACHED'
          : 'PLAN_RECEPTIONIST_LIMIT_REACHED',
        `The clinic has reached its active ${kind === 'doctor' ? 'Doctor' : 'Receptionist'} plan limit.`,
        { limit },
      );
    return { count, limit, clinicRef };
  }
}
