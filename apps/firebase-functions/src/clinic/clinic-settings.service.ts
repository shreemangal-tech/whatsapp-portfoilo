import { randomUUID } from 'node:crypto';
import type { Firestore } from 'firebase-admin/firestore';
import {
  conditionalTransaction,
  type ConditionalTransaction,
} from '@clinic/firestore';
import {
  clinicProfileSchema,
  updateClinicOpeningHoursSchema,
  updateClinicProfileSchema,
  type ClinicPermission,
} from '@clinic/contracts';
import type { z } from 'zod';
import type {
  FirebaseAccessService,
  FirebaseActor,
} from '../identity/access.service.js';
import { BackendError } from '../errors.js';

export const nativeClinicProfileSchema = clinicProfileSchema.extend({
  // Additive compatibility with native clinics provisioned before WP-005.
  openingHours: clinicProfileSchema.shape.openingHours.max(28).default([]),
});
const invalid = (issues: z.core.$ZodIssue[]) =>
  new BackendError(
    400,
    'INVALID_CLINIC_SETTINGS',
    'Clinic settings are invalid.',
    {
      details: issues.map(({ path, code, message }) => ({
        path: path.map(String),
        code,
        message,
      })),
    },
  );

export class FirebaseClinicSettingsService {
  constructor(
    private readonly db: Firestore,
    private readonly access: FirebaseAccessService,
  ) {}

  async get(actor: FirebaseActor, clinicId: string) {
    return conditionalTransaction(this.db, async (tx) => {
      await this.scope(tx, actor, clinicId, ['CLINIC_READ']);
      return this.profile(tx, clinicId);
    });
  }

  async update(actor: FirebaseActor, clinicId: string, raw: unknown) {
    const parsed = updateClinicProfileSchema.strict().safeParse(raw);
    if (!parsed.success) throw invalid(parsed.error.issues);
    return conditionalTransaction(this.db, async (tx) => {
      await this.scope(tx, actor, clinicId, ['CLINIC_UPDATE']);
      const before = await this.profile(tx, clinicId);
      const ref = this.db.doc(`clinics/${clinicId}`);
      if (
        parsed.data.timezone !== undefined &&
        parsed.data.timezone !== before.timezone
      ) {
        const future = await tx.count(
          this.db
            .collection(`${ref.path}/appointments`)
            .where('status', 'in', ['HELD', 'CONFIRMED'])
            .where('startAt', '>', new Date().toISOString()),
          ref,
        );
        if (future > 0)
          throw new BackendError(
            409,
            'CLINIC_TIMEZONE_CHANGE_BLOCKED',
            'The clinic timezone cannot be changed while future appointments exist. Reschedule or cancel them first.',
          );
      }
      const at = new Date().toISOString();
      const after = clinicProfileSchema.parse({
        ...before,
        ...parsed.data,
        country:
          parsed.data.country?.toUpperCase() ??
          (parsed.data.country === null ? null : before.country),
        updatedAt: at,
      });
      const changed =
        before.reminder24HourEnabled !== after.reminder24HourEnabled ||
        before.reminder2HourEnabled !== after.reminder2HourEnabled;
      // Read the durable job before writes; version fences superseding workers.
      const jobRef = this.db.doc(`reminderPolicyJobs/${clinicId}`);
      if (changed) await tx.get(jobRef);
      tx.update(ref, { ...parsed.data, country: after.country, updatedAt: at });
      if (changed)
        tx.set(jobRef, {
          clinicId,
          revision: randomUUID(),
          status: 'PENDING',
          cursor: null,
          processedCount: 0,
          failureCode: null,
          updatedAt: at,
        });
      this.audit(tx, actor, clinicId, 'CLINIC_SETTINGS_UPDATED', before, after);
      return after;
    });
  }

  async replaceHours(actor: FirebaseActor, clinicId: string, raw: unknown) {
    const parsed = updateClinicOpeningHoursSchema.strict().safeParse(raw);
    if (!parsed.success) throw invalid(parsed.error.issues);
    return conditionalTransaction(this.db, async (tx) => {
      await this.scope(tx, actor, clinicId, ['CLINIC_UPDATE']);
      const before = await this.profile(tx, clinicId);
      const openingHours = parsed.data.openingHours
        .map((row) => ({ ...row, id: randomUUID() }))
        .sort(
          (a, b) =>
            a.weekday - b.weekday ||
            a.startLocalTime.localeCompare(b.startLocalTime),
        );
      const updatedAt = new Date().toISOString();
      tx.update(this.db.doc(`clinics/${clinicId}`), {
        openingHours,
        updatedAt,
      });
      const after = clinicProfileSchema.parse({
        ...before,
        openingHours,
        updatedAt,
      });
      this.audit(
        tx,
        actor,
        clinicId,
        'CLINIC_OPENING_HOURS_UPDATED',
        before,
        after,
      );
      return after;
    });
  }

  private async profile(tx: ConditionalTransaction, clinicId: string) {
    const profile = nativeClinicProfileSchema.parse(
      (await tx.get(this.db.doc(`clinics/${clinicId}`))).data(),
    );
    if (profile.id !== clinicId)
      throw new BackendError(
        403,
        'TENANT_MISMATCH',
        'The clinic profile is inconsistent.',
      );
    return clinicProfileSchema.parse({
      ...profile,
      openingHours: [...profile.openingHours].sort(
        (a, b) =>
          a.weekday - b.weekday ||
          a.startLocalTime.localeCompare(b.startLocalTime),
      ),
    });
  }
  private async scope(
    tx: ConditionalTransaction,
    actor: FirebaseActor,
    clinicId: string,
    permissions: readonly ClinicPermission[],
  ) {
    if (!clinicId)
      throw new BackendError(
        400,
        'CLINIC_CONTEXT_REQUIRED',
        'A valid clinic context is required.',
      );
    return this.access.clinic(tx, actor, clinicId, permissions);
  }
  private audit(
    tx: ConditionalTransaction,
    actor: FirebaseActor,
    clinicId: string,
    action: string,
    before: unknown,
    after: unknown,
  ) {
    tx.create(this.db.doc(`clinics/${clinicId}/auditLogs/${randomUUID()}`), {
      clinicId,
      actorUserId: actor.user.id,
      action,
      entityType: 'Clinic',
      entityId: clinicId,
      before,
      after,
      createdAt: new Date().toISOString(),
    });
  }
}
