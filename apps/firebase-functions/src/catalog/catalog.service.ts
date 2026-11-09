import { randomUUID } from 'node:crypto';
import type { Firestore } from 'firebase-admin/firestore';
import {
  conditionalTransaction,
  type ConditionalTransaction,
} from '@clinic/firestore';
import {
  createDoctorSchema,
  updateDoctorSchema,
  updateDoctorBookingModeSchema,
  replaceDoctorServicesSchema,
  createServiceSchema,
  updateServiceSchema,
  replaceServiceDoctorsSchema,
  type ClinicPermission,
} from '@clinic/contracts';
import { z } from 'zod';
import type {
  FirebaseAccessService,
  FirebaseActor,
} from '../identity/access.service.js';
import type { FirebaseEntitlementService } from '../billing/entitlement.service.js';
import { BackendError } from '../errors.js';
import {
  nativeDoctorSchema,
  nativeServiceSchema,
  specializationDirectorySchema,
  type AssignmentEdge,
  type NativeDoctor,
} from './catalog-records.js';
import type { CatalogView } from './catalog-view.js';
import { loadNativeCatalog } from './catalog-reader.js';

const invalid = () =>
  new BackendError(
    400,
    'INVALID_CATALOG_INPUT',
    'Doctor or service data is invalid.',
  );
const missing = (kind: string) =>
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
const order = (
  a: { isActive: boolean; name: string; id: string },
  b: { isActive: boolean; name: string; id: string },
) =>
  Number(b.isActive) - Number(a.isActive) ||
  a.name.localeCompare(b.name) ||
  a.id.localeCompare(b.id);

export class FirebaseCatalogService {
  constructor(
    private readonly db: Firestore,
    private readonly access: FirebaseAccessService,
    private readonly entitlements: FirebaseEntitlementService,
    private readonly now = () => new Date(),
  ) {}

  async listDoctors(actor: FirebaseActor, clinicId: string) {
    return conditionalTransaction(this.db, async (tx) => {
      const { view } = await this.load(tx, actor, clinicId, ['DOCTOR_READ']);
      return [...view.doctors.values()]
        .filter((row) => row.deletedAt === null)
        .map((row) => view.doctor(row.id))
        .sort(order);
    });
  }
  async getDoctor(actor: FirebaseActor, clinicId: string, doctorId: string) {
    this.id(doctorId);
    return conditionalTransaction(this.db, async (tx) => {
      const { view } = await this.load(tx, actor, clinicId, ['DOCTOR_READ']);
      this.doctor(view, doctorId);
      return view.doctor(doctorId);
    });
  }
  async listServices(actor: FirebaseActor, clinicId: string) {
    return conditionalTransaction(this.db, async (tx) => {
      const { view } = await this.load(tx, actor, clinicId, ['SERVICE_READ']);
      return [...view.services.values()]
        .filter((row) => row.deletedAt === null)
        .map((row) => view.service(row.id))
        .sort(order);
    });
  }
  async specializations(actor: FirebaseActor, clinicId: string) {
    return conditionalTransaction(this.db, async (tx) => {
      await this.scope(tx, actor, clinicId, ['DOCTOR_READ']);
      const doc = await tx.get(this.db.doc('referenceData/specializations'));
      return (
        doc.exists ? specializationDirectorySchema.parse(doc.data()).items : []
      )
        .filter((row) => row.isActive)
        .sort(
          (a, b) =>
            a.category.localeCompare(b.category) ||
            a.name.localeCompare(b.name) ||
            a.id.localeCompare(b.id),
        );
    });
  }

  async createDoctor(actor: FirebaseActor, clinicId: string, raw: unknown) {
    const parsed = createDoctorSchema.strict().safeParse(raw);
    if (!parsed.success) throw invalid();
    const input = parsed.data,
      id = randomUUID();
    return conditionalTransaction(this.db, async (tx) => {
      const { view, revision } = await this.load(tx, actor, clinicId, [
        'DOCTOR_WRITE',
        ...(input.scheduleMode !== undefined
          ? ['SCHEDULE_WRITE' as const]
          : []),
        ...(input.serviceIds !== undefined ? ['SERVICE_WRITE' as const] : []),
      ]);
      await this.entitlements.capacity(tx, clinicId, 'doctor');
      const edges = (input.serviceIds ?? []).map((counterpartId) => ({
        counterpartId,
        feeOverrideMinor: null,
        durationOverrideMinutes: null,
      }));
      this.references(view, 'service', edges);
      const at = this.now().toISOString();
      const doctor = nativeDoctorSchema.parse({
        ...input,
        id,
        clinicId,
        bookingMode: 'TIME_SLOT',
        specialization: input.specialization ?? null,
        specializationId: input.specializationId ?? null,
        specializationCustom: input.specializationCustom ?? null,
        scheduleMode: input.scheduleMode ?? 'INHERIT_CLINIC',
        consultationFeeMinor: input.consultationFeeMinor ?? 0,
        defaultSlotDurationMinutes: input.defaultSlotDurationMinutes ?? 30,
        bookingHorizonDays: input.bookingHorizonDays ?? null,
        leadTimeMinutes: input.leadTimeMinutes ?? null,
        isActive: true,
        userId: null,
        deletedAt: null,
        assignmentRevision: revision,
        assignmentEdges: edges,
        weeklySchedules: [],
        breaks: [],
        createdAt: at,
        updatedAt: at,
      });
      this.specialization(view, doctor);
      view.doctors.set(id, doctor);
      const result = view.doctor(id);
      tx.create(this.db.doc(`clinics/${clinicId}/doctors/${id}`), doctor);
      this.finish(
        tx,
        actor,
        clinicId,
        revision,
        'DOCTOR_CREATED',
        'DOCTOR',
        id,
        {},
        doctor,
      );
      return result;
    });
  }

  async updateDoctor(
    actor: FirebaseActor,
    clinicId: string,
    doctorId: string,
    raw: unknown,
    deactivate = false,
    platform = false,
  ) {
    this.id(doctorId);
    const parsed = updateDoctorSchema.strict().safeParse(raw);
    if (!parsed.success) throw invalid();
    return conditionalTransaction(this.db, async (tx) => {
      const { view, revision } = await this.load(
        tx,
        actor,
        clinicId,
        [
          'DOCTOR_WRITE',
          ...(parsed.data.scheduleMode !== undefined
            ? ['SCHEDULE_WRITE' as const]
            : []),
        ],
        platform,
      );
      const before = this.doctor(view, doctorId);
      if (parsed.data.isActive && !before.isActive)
        await this.entitlements.capacity(tx, clinicId, 'doctor');
      const after = nativeDoctorSchema.parse({
        ...before,
        ...parsed.data,
        updatedAt: this.now().toISOString(),
      });
      if (
        parsed.data.specializationId !== undefined ||
        parsed.data.specializationCustom !== undefined
      )
        this.specialization(view, after);
      view.doctors.set(doctorId, after);
      const result = view.doctor(doctorId);
      tx.update(this.db.doc(`clinics/${clinicId}/doctors/${doctorId}`), {
        ...parsed.data,
        updatedAt: after.updatedAt,
      });
      this.finish(
        tx,
        actor,
        clinicId,
        revision,
        deactivate ? 'DOCTOR_DEACTIVATED' : 'DOCTOR_UPDATED',
        'DOCTOR',
        doctorId,
        before,
        after,
      );
      return result;
    });
  }

  async bookingMode(
    actor: FirebaseActor,
    clinicId: string,
    doctorId: string,
    raw: unknown,
  ) {
    this.id(doctorId);
    const parsed = updateDoctorBookingModeSchema.safeParse(raw);
    if (!parsed.success) throw invalid();
    return conditionalTransaction(this.db, async (tx) => {
      const { view, revision } = await this.load(tx, actor, clinicId, [
        'DOCTOR_WRITE',
      ]);
      const before = this.doctor(view, doctorId);
      const beforeDto = view.doctor(doctorId);
      if (before.bookingMode === parsed.data.bookingMode) return beforeDto;
      const count = await tx.count(
        this.db
          .collection(`clinics/${clinicId}/appointments`)
          .where('doctorId', '==', doctorId)
          .where('status', 'in', ['HELD', 'CONFIRMED'])
          .where('startAt', '>', this.now().toISOString()),
        this.db.doc(`clinics/${clinicId}`),
      );
      if (count)
        throw new BackendError(
          409,
          'DOCTOR_BOOKING_MODE_CHANGE_BLOCKED',
          'Booking mode cannot change while the doctor has future active appointments.',
        );
      const after = {
        ...before,
        ...parsed.data,
        updatedAt: this.now().toISOString(),
      };
      view.doctors.set(doctorId, after);
      const result = view.doctor(doctorId);
      tx.update(this.db.doc(`clinics/${clinicId}/doctors/${doctorId}`), {
        ...parsed.data,
        updatedAt: after.updatedAt,
      });
      this.finish(
        tx,
        actor,
        clinicId,
        revision,
        'DOCTOR_BOOKING_MODE_UPDATED',
        'DOCTOR',
        doctorId,
        before,
        after,
      );
      return result;
    });
  }

  async replaceDoctorServices(
    actor: FirebaseActor,
    clinicId: string,
    doctorId: string,
    raw: unknown,
  ) {
    this.id(doctorId);
    const parsed = replaceDoctorServicesSchema.strict().safeParse(raw);
    if (!parsed.success) throw invalid();
    const edges = parsed.data.services.map((row) => ({
      counterpartId: row.serviceId,
      feeOverrideMinor: row.feeOverrideMinor ?? null,
      durationOverrideMinutes: row.durationOverrideMinutes ?? null,
    }));
    return this.replace(actor, clinicId, 'doctor', doctorId, edges);
  }
  async replaceServiceDoctors(
    actor: FirebaseActor,
    clinicId: string,
    serviceId: string,
    raw: unknown,
  ) {
    this.id(serviceId);
    const parsed = replaceServiceDoctorsSchema.strict().safeParse(raw);
    if (!parsed.success) throw invalid();
    const edges = parsed.data.doctors.map((row) => ({
      counterpartId: row.doctorId,
      feeOverrideMinor: row.feeOverrideMinor ?? null,
      durationOverrideMinutes: row.durationOverrideMinutes ?? null,
    }));
    return this.replace(actor, clinicId, 'service', serviceId, edges);
  }

  async createService(actor: FirebaseActor, clinicId: string, raw: unknown) {
    const parsed = createServiceSchema.strict().safeParse(raw);
    if (!parsed.success) throw invalid();
    const id = randomUUID();
    return conditionalTransaction(this.db, async (tx) => {
      const { view, revision } = await this.load(tx, actor, clinicId, [
        'SERVICE_WRITE',
      ]);
      this.uniqueService(view, parsed.data.name);
      const at = this.now().toISOString();
      const record = nativeServiceSchema.parse({
        ...parsed.data,
        id,
        clinicId,
        description: parsed.data.description ?? null,
        feeMinor: parsed.data.feeMinor ?? null,
        isActive: true,
        deletedAt: null,
        assignmentRevision: 0,
        assignmentEdges: [],
        createdAt: at,
        updatedAt: at,
      });
      view.services.set(id, record);
      const result = view.service(id);
      tx.create(this.db.doc(`clinics/${clinicId}/services/${id}`), record);
      this.finish(
        tx,
        actor,
        clinicId,
        revision,
        'SERVICE_CREATED',
        'SERVICE',
        id,
        {},
        record,
      );
      return result;
    });
  }

  async updateService(
    actor: FirebaseActor,
    clinicId: string,
    serviceId: string,
    raw: unknown,
    deactivate = false,
    platform = false,
  ) {
    this.id(serviceId);
    const parsed = updateServiceSchema.strict().safeParse(raw);
    if (!parsed.success) throw invalid();
    return conditionalTransaction(this.db, async (tx) => {
      const { view, revision } = await this.load(
        tx,
        actor,
        clinicId,
        ['SERVICE_WRITE'],
        platform,
      );
      const before = this.service(view, serviceId);
      if (parsed.data.name !== undefined)
        this.uniqueService(view, parsed.data.name, serviceId);
      const after = nativeServiceSchema.parse({
        ...before,
        ...parsed.data,
        updatedAt: this.now().toISOString(),
      });
      view.services.set(serviceId, after);
      const result = view.service(serviceId);
      tx.update(this.db.doc(`clinics/${clinicId}/services/${serviceId}`), {
        ...parsed.data,
        updatedAt: after.updatedAt,
      });
      this.finish(
        tx,
        actor,
        clinicId,
        revision,
        deactivate ? 'SERVICE_DEACTIVATED' : 'SERVICE_UPDATED',
        'SERVICE',
        serviceId,
        before,
        after,
      );
      return result;
    });
  }

  private async replace(
    actor: FirebaseActor,
    clinicId: string,
    kind: 'doctor' | 'service',
    id: string,
    edges: AssignmentEdge[],
  ) {
    return conditionalTransaction(this.db, async (tx) => {
      const { view, revision } = await this.load(tx, actor, clinicId, [
        'DOCTOR_WRITE',
        'SERVICE_WRITE',
      ]);
      this.references(view, kind === 'doctor' ? 'service' : 'doctor', edges);
      const before =
        kind === 'doctor' ? this.doctor(view, id) : this.service(view, id);
      const changes = {
        assignmentRevision: revision,
        assignmentEdges: edges,
        updatedAt: this.now().toISOString(),
      };
      if (kind === 'doctor')
        view.doctors.set(
          id,
          nativeDoctorSchema.parse({ ...before, ...changes }),
        );
      else
        view.services.set(
          id,
          nativeServiceSchema.parse({ ...before, ...changes }),
        );
      const result = kind === 'doctor' ? view.doctor(id) : view.service(id);
      tx.update(
        this.db.doc(
          `clinics/${clinicId}/${kind === 'doctor' ? 'doctors' : 'services'}/${id}`,
        ),
        changes,
      );
      this.finish(
        tx,
        actor,
        clinicId,
        revision,
        kind === 'doctor'
          ? 'DOCTOR_SERVICES_UPDATED'
          : 'SERVICE_DOCTORS_UPDATED',
        kind.toUpperCase(),
        id,
        before,
        { ...before, ...changes },
      );
      return result;
    });
  }

  private async load(
    tx: ConditionalTransaction,
    actor: FirebaseActor,
    clinicId: string,
    permissions: readonly ClinicPermission[],
    platform = false,
  ) {
    if (platform) await this.access.platformClinic(tx, actor, clinicId);
    else await this.scope(tx, actor, clinicId, permissions);
    return loadNativeCatalog(this.db, tx, clinicId, this.now());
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
  private id(id: string) {
    if (!z.uuid().safeParse(id).success) throw invalid();
  }
  private doctor(view: CatalogView, id: string) {
    const row = view.doctors.get(id);
    if (row?.deletedAt !== null) throw missing('doctor');
    return row;
  }
  private service(view: CatalogView, id: string) {
    const row = view.services.get(id);
    if (row?.deletedAt !== null) throw missing('service');
    return row;
  }
  private references(
    view: CatalogView,
    kind: 'doctor' | 'service',
    edges: AssignmentEdge[],
  ) {
    if (new Set(edges.map((edge) => edge.counterpartId)).size !== edges.length)
      throw invalid();
    for (const edge of edges) {
      const row =
        kind === 'doctor'
          ? view.doctors.get(edge.counterpartId)
          : view.services.get(edge.counterpartId);
      if (row?.deletedAt !== null) throw mismatch();
    }
  }
  private specialization(view: CatalogView, doctor: NativeDoctor) {
    if (doctor.specializationId === null) return;
    if (
      !view.specializations.some(
        (row) => row.id === doctor.specializationId && row.isActive,
      )
    )
      throw missing('specialization');
    if (doctor.specializationId === 'other' && !doctor.specializationCustom)
      throw invalid();
  }
  private uniqueService(view: CatalogView, name: string, excluding?: string) {
    if (
      [...view.services.values()].some(
        (row) =>
          row.id !== excluding && row.name.toLowerCase() === name.toLowerCase(),
      )
    )
      throw new BackendError(
        409,
        'RESOURCE_CONFLICT',
        'A service with this name already exists.',
      );
  }
  private finish(
    tx: ConditionalTransaction,
    actor: FirebaseActor,
    clinicId: string,
    revision: number,
    action: string,
    entityType: string,
    entityId: string,
    before: unknown,
    after: unknown,
  ) {
    tx.update(this.db.doc(`clinics/${clinicId}`), {
      catalogRevision: revision,
    });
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
}
