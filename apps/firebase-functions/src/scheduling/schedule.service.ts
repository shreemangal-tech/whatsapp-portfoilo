import { randomUUID } from 'node:crypto';
import type { Firestore } from 'firebase-admin/firestore';
import {
  conditionalTransaction,
  type ConditionalTransaction,
} from '@clinic/firestore';
import {
  inheritedScheduleBreakIssues,
  doctorScheduleSchema,
  scheduleExceptionSchema,
  createScheduleExceptionSchema,
  replaceDoctorScheduleSchema,
  replaceDoctorScheduleRequestSchema,
  replaceDoctorOwnScheduleSchema,
  type ClinicPermission,
} from '@clinic/contracts';
import { z } from 'zod';
import type {
  FirebaseAccessService,
  FirebaseActor,
} from '../identity/access.service.js';
import { nativeClinicProfileSchema } from '../clinic/clinic-settings.service.js';
import {
  nativeDoctorSchema,
  nativeExceptionSchema,
} from '../catalog/catalog-records.js';
import { loadNativeCatalog } from '../catalog/catalog-reader.js';
import { BackendError } from '../errors.js';

const invalid = (details?: unknown) =>
  new BackendError(400, 'INVALID_SCHEDULE', 'Schedule data is invalid.', {
    details,
  });
const missing = (kind: 'doctor' | 'exception') =>
  new BackendError(
    404,
    'RESOURCE_NOT_FOUND',
    `The requested ${kind} was not found.`,
  );
const mismatch = () =>
  new BackendError(
    403,
    'TENANT_MISMATCH',
    'The requested resource does not belong to this clinic.',
  );
const ranges = (
  a: { weekday: number; startLocalTime: string },
  b: { weekday: number; startLocalTime: string },
) => a.weekday - b.weekday || a.startLocalTime.localeCompare(b.startLocalTime);

export class FirebaseScheduleService {
  constructor(
    private readonly db: Firestore,
    private readonly access: FirebaseAccessService,
    private readonly now = () => new Date(),
  ) {}

  async ownProfile(actor: FirebaseActor, clinicId: string) {
    return conditionalTransaction(this.db, async (tx) => {
      const id = await this.scope(tx, actor, clinicId, true, [], undefined);
      const { view } = await loadNativeCatalog(
        this.db,
        tx,
        clinicId,
        this.now(),
      );
      return view.doctor(id);
    });
  }
  async get(actor: FirebaseActor, clinicId: string, doctorId?: string) {
    return conditionalTransaction(this.db, async (tx) => {
      const id = await this.scope(
        tx,
        actor,
        clinicId,
        doctorId === undefined,
        ['SCHEDULE_READ'],
        doctorId,
      );
      const context = await this.context(tx, clinicId, id);
      const exceptions = await this.exceptions(tx, clinicId, id);
      return this.serialize(context, exceptions);
    });
  }
  async replace(
    actor: FirebaseActor,
    clinicId: string,
    doctorId: string | undefined,
    raw: unknown,
  ) {
    const own = doctorId === undefined;
    const request = own
      ? replaceDoctorOwnScheduleSchema.safeParse(raw)
      : replaceDoctorScheduleRequestSchema.safeParse(raw);
    if (!request.success) throw invalid(this.issues(request.error.issues));
    const body = request.data;
    const mode = 'scheduleMode' in body ? body.scheduleMode : undefined;
    return conditionalTransaction(this.db, async (tx) => {
      const id = await this.scope(
        tx,
        actor,
        clinicId,
        own,
        [
          'SCHEDULE_WRITE',
          ...(mode === undefined ? [] : ['DOCTOR_WRITE' as const]),
        ],
        doctorId,
      );
      const context = await this.context(tx, clinicId, id);
      const parsed = replaceDoctorScheduleSchema.safeParse({
        ...body,
        scheduleMode: mode ?? context.doctor.scheduleMode,
      });
      if (!parsed.success) throw invalid(this.issues(parsed.error.issues));
      if (parsed.data.scheduleMode === 'INHERIT_CLINIC') {
        const details = inheritedScheduleBreakIssues(
          parsed.data.breaks,
          context.clinic.openingHours,
        );
        if (details.length) throw invalid(details);
      }
      const exceptions = await this.exceptions(tx, clinicId, id);
      const changes = {
        scheduleMode: parsed.data.scheduleMode,
        weeklySchedules: parsed.data.weeklySchedules
          .map((row) => ({
            ...row,
            id: randomUUID(),
            isActive: row.isActive ?? true,
          }))
          .sort(ranges),
        breaks: parsed.data.breaks
          .map((row) => ({ ...row, id: randomUUID() }))
          .sort(ranges),
        updatedAt: this.now().toISOString(),
      };
      const before = {
        scheduleMode: context.doctor.scheduleMode,
        weeklySchedules: context.doctor.weeklySchedules,
        breaks: context.doctor.breaks,
      };
      const doctor = nativeDoctorSchema.parse({
        ...context.doctor,
        ...changes,
      });
      const result = this.serialize({ ...context, doctor }, exceptions);
      tx.update(this.db.doc(`clinics/${clinicId}/doctors/${id}`), changes);
      this.audit(
        tx,
        actor,
        clinicId,
        'DOCTOR_SCHEDULE_UPDATED',
        'DOCTOR_SCHEDULE',
        id,
        before,
        changes,
      );
      this.touch(tx, clinicId);
      return result;
    });
  }

  async createException(
    actor: FirebaseActor,
    clinicId: string,
    doctorId: string | undefined,
    raw: unknown,
  ) {
    const parsed = createScheduleExceptionSchema.strict().safeParse(raw);
    if (!parsed.success) throw invalid(this.issues(parsed.error.issues));
    const exceptionId = randomUUID();
    return conditionalTransaction(this.db, async (tx) => {
      const id = await this.scope(
        tx,
        actor,
        clinicId,
        doctorId === undefined,
        ['SCHEDULE_WRITE'],
        doctorId,
      );
      await this.context(tx, clinicId, id);
      const existing = await tx.count(
        this.db
          .collection(`clinics/${clinicId}/scheduleExceptions`)
          .where('doctorId', '==', id)
          .where('localDate', '==', parsed.data.localDate),
        this.db.doc(`clinics/${clinicId}`),
      );
      if (existing)
        throw new BackendError(
          409,
          'SCHEDULE_EXCEPTION_CONFLICT',
          'An exception already exists for this doctor and local date.',
        );
      const record = nativeExceptionSchema.parse({
        ...parsed.data,
        id: exceptionId,
        clinicId,
        doctorId: id,
        customStartLocalTime: parsed.data.customStartLocalTime ?? null,
        customEndLocalTime: parsed.data.customEndLocalTime ?? null,
        reason: parsed.data.reason ?? null,
      });
      tx.create(
        this.db.doc(`clinics/${clinicId}/scheduleExceptions/${exceptionId}`),
        record,
      );
      this.audit(
        tx,
        actor,
        clinicId,
        'DOCTOR_SCHEDULE_EXCEPTION_CREATED',
        'SCHEDULE_EXCEPTION',
        exceptionId,
        {},
        record,
      );
      this.touch(tx, clinicId);
      return scheduleExceptionSchema.parse(record);
    });
  }
  async deleteException(
    actor: FirebaseActor,
    clinicId: string,
    doctorId: string | undefined,
    exceptionId: string,
  ) {
    if (!z.uuid().safeParse(exceptionId).success) throw invalid();
    await conditionalTransaction(this.db, async (tx) => {
      const id = await this.scope(
        tx,
        actor,
        clinicId,
        doctorId === undefined,
        ['SCHEDULE_WRITE'],
        doctorId,
      );
      await this.context(tx, clinicId, id);
      const ref = this.db.doc(
        `clinics/${clinicId}/scheduleExceptions/${exceptionId}`,
      );
      const doc = await tx.get(ref);
      if (!doc.exists) throw missing('exception');
      const record = nativeExceptionSchema.parse(doc.data());
      if (
        record.id !== exceptionId ||
        record.doctorId !== id ||
        record.clinicId !== clinicId
      )
        throw missing('exception');
      tx.delete(ref);
      this.audit(
        tx,
        actor,
        clinicId,
        'DOCTOR_SCHEDULE_EXCEPTION_DELETED',
        'SCHEDULE_EXCEPTION',
        exceptionId,
        record,
        {},
      );
      this.touch(tx, clinicId);
    });
  }

  private async scope(
    tx: ConditionalTransaction,
    actor: FirebaseActor,
    clinicId: string,
    own: boolean,
    permissions: readonly ClinicPermission[],
    doctorId: string | undefined,
  ) {
    if (!clinicId)
      throw new BackendError(
        400,
        'CLINIC_CONTEXT_REQUIRED',
        'A valid clinic context is required.',
      );
    if (own)
      return (
        await this.access.doctor(tx, actor, clinicId, ['doctor_availability'])
      ).doctorId;
    if (!z.uuid().safeParse(doctorId).success) throw invalid();
    await this.access.clinic(tx, actor, clinicId, permissions);
    return z.uuid().parse(doctorId);
  }
  private async context(
    tx: ConditionalTransaction,
    clinicId: string,
    doctorId: string,
  ) {
    const [clinicDoc, doctorDoc] = await tx.getAll(
      this.db.doc(`clinics/${clinicId}`),
      this.db.doc(`clinics/${clinicId}/doctors/${doctorId}`),
    );
    if (!doctorDoc?.exists) throw missing('doctor');
    const clinic = nativeClinicProfileSchema.parse(clinicDoc?.data()),
      doctor = nativeDoctorSchema.parse(doctorDoc.data());
    if (
      clinic.id !== clinicId ||
      doctor.id !== doctorId ||
      doctor.clinicId !== clinicId
    )
      throw mismatch();
    if (doctor.deletedAt !== null) throw missing('doctor');
    return { clinic, doctor };
  }
  private async exceptions(
    tx: ConditionalTransaction,
    clinicId: string,
    doctorId: string,
  ) {
    return (
      await tx.gatedSnapshot(
        this.db
          .collection(`clinics/${clinicId}/scheduleExceptions`)
          .where('doctorId', '==', doctorId),
        this.db.doc(`clinics/${clinicId}`),
      )
    ).docs
      .map((doc) => {
        const row = nativeExceptionSchema.parse(doc.data());
        if (
          row.id !== doc.id ||
          row.doctorId !== doctorId ||
          row.clinicId !== clinicId
        )
          throw mismatch();
        return row;
      })
      .sort(
        (a, b) =>
          a.localDate.localeCompare(b.localDate) || a.id.localeCompare(b.id),
      );
  }
  private serialize(
    context: Awaited<ReturnType<FirebaseScheduleService['context']>>,
    exceptions: Awaited<ReturnType<FirebaseScheduleService['exceptions']>>,
  ) {
    return doctorScheduleSchema.parse({
      doctorId: context.doctor.id,
      timezone: context.clinic.timezone,
      scheduleMode: context.doctor.scheduleMode,
      weeklySchedules: [...context.doctor.weeklySchedules].sort(ranges),
      breaks: [...context.doctor.breaks].sort(ranges),
      clinicOpeningHours: context.clinic.openingHours
        .map((row) => ({ ...row, isActive: true }))
        .sort(ranges),
      exceptions: exceptions.map((row) => scheduleExceptionSchema.parse(row)),
    });
  }
  private touch(tx: ConditionalTransaction, clinicId: string) {
    tx.update(this.db.doc(`clinics/${clinicId}`), {
      _scheduleFence: randomUUID(),
    });
  }
  private audit(
    tx: ConditionalTransaction,
    actor: FirebaseActor,
    clinicId: string,
    action: string,
    entityType: string,
    entityId: string,
    before: unknown,
    after: unknown,
  ) {
    tx.create(this.db.doc(`clinics/${clinicId}/auditLogs/${randomUUID()}`), {
      clinicId,
      actorUserId: actor.user.id,
      action,
      entityType,
      entityId,
      before,
      after,
      createdAt: this.now().toISOString(),
    });
  }
  private issues(
    issues: readonly { path: PropertyKey[]; code: string; message: string }[],
  ) {
    return issues.map(({ path, code, message }) => ({
      path: path.map(String),
      code,
      message,
    }));
  }
}
