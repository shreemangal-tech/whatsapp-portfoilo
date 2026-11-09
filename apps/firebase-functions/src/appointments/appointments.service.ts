import { randomBytes, randomUUID } from 'node:crypto';
import { stageNotificationIntent } from '../patient-portal/notification-records.js';
import { FieldPath, type Firestore } from 'firebase-admin/firestore';
import {
  conditionalTransaction,
  type ConditionalTransaction,
} from '@clinic/firestore';
import { DateTime } from 'luxon';
import { z } from 'zod';
import {
  appointmentSchema,
  availabilityQuerySchema,
  type AvailabilityResponse,
  appointmentListQuerySchema,
  doctorAppointmentListQuerySchema,
  doctorAppointmentTransitionSchema,
  cancelAppointmentSchema,
  createAppointmentSchema,
  rescheduleAppointmentSchema,
  canTransitionAppointment,
  canRescheduleAppointment,
  type Appointment,
  type AppointmentStatus,
  type ClinicPermission,
  type CreateAppointment,
  type TokenQueueSession,
  type TokenQueueEntry,
  canTransitionTokenQueueEntry,
} from '@clinic/contracts';
import type {
  FirebaseAccessService,
  FirebaseActor,
} from '../identity/access.service.js';
import type { FirebaseReminderPolicyService } from '../clinic/reminder-policy.service.js';
import { FirebaseAvailabilityService } from '../scheduling/availability.service.js';
import { loadNativeCatalog } from '../catalog/catalog-reader.js';
import {
  nativePatientSchema,
  patientQueueEntrySchema,
} from '../patients/patient-records.js';
import { BackendError } from '../errors.js';
import { AppointmentReader } from './appointment-reader.js';
import {
  appointmentActorFields,
  appointmentActorMetadata,
  isPatientAppointmentActor,
  type NativeAppointmentActor,
  type ExpectedAppointmentTerms,
} from './appointment-actor.js';
import {
  nativeAppointmentSchema,
  nativeAppointmentEventSchema,
  appointmentInvalid,
  appointmentResourceMissing,
  appointmentMissing,
  appointmentTenantMismatch,
  appointmentInconsistent,
  queueActionRequired,
  invalidTransition,
  type NativeAppointment,
} from './appointment-records.js';

export class FirebaseAppointmentsService {
  private readonly capacityCache = new WeakMap<
    ConditionalTransaction,
    Map<string, Promise<AvailabilityResponse>>
  >();
  constructor(
    private readonly db: Firestore,
    private readonly access: FirebaseAccessService,
    private readonly reminders: FirebaseReminderPolicyService,
    private readonly now = () => new Date(),
  ) {}

  /** One fresh capacity view per key/attempt, protected by the clinic commit gate.
   * Queue selection and creation must not recompute the same read view. Never
   * reuse across transactions; return copies so callers cannot alter the cache.
   */
  async capacityWithin(
    tx: ConditionalTransaction,
    clinicId: string,
    raw: unknown,
    options: { excludeAppointmentId?: string } = {},
  ) {
    tx.assertReadable();
    const input = this.parse(availabilityQuerySchema.strict().safeParse(raw));
    const key = JSON.stringify([
      clinicId,
      input.doctorId,
      input.serviceId,
      input.date,
      options.excludeAppointmentId,
    ]);
    let cache = this.capacityCache.get(tx);
    if (!cache) {
      cache = new Map();
      this.capacityCache.set(tx, cache);
    }
    let result = cache.get(key);
    if (!result) {
      result = new FirebaseAvailabilityService(
        this.db,
        this.access,
        this.now,
      ).within(tx, clinicId, input, options);
      cache.set(key, result);
    }
    return structuredClone(await result);
  }

  async get(actor: FirebaseActor, clinicId: string, rawId: unknown) {
    const id = this.id(rawId);
    return conditionalTransaction(this.db, async (tx) => {
      await this.scope(tx, actor, clinicId, ['APPOINTMENT_READ']);
      const reader = new AppointmentReader(this.db, tx, clinicId);
      return reader.serialize(await reader.load(id));
    });
  }

  async list(actor: FirebaseActor, clinicId: string, raw: unknown = {}) {
    return this.listScoped(actor, clinicId, raw, false);
  }
  async listOwn(actor: FirebaseActor, clinicId: string, raw: unknown = {}) {
    return this.listScoped(actor, clinicId, raw, true);
  }
  private async listScoped(
    actor: FirebaseActor,
    clinicId: string,
    raw: unknown,
    own: boolean,
  ) {
    // HTTP query values are strings. Reject arrays/objects rather than coercing them.
    const input =
      typeof raw === 'object' && raw !== null && !Array.isArray(raw)
        ? ({ ...raw } as Record<string, unknown>)
        : raw;
    if (
      input &&
      typeof input === 'object' &&
      'limit' in input &&
      typeof input.limit === 'string' &&
      /^\d+$/.test(input.limit)
    )
      input.limit = Number(input.limit);
    const parsed = own
      ? {
          ...this.parse(doctorAppointmentListQuerySchema.safeParse(input)),
          doctorId: undefined,
        }
      : this.parse(appointmentListQuerySchema.strict().safeParse(input));
    return conditionalTransaction(this.db, async (tx) => {
      const linkedDoctorId = await this.appointmentScope(
        tx,
        actor,
        clinicId,
        'APPOINTMENT_READ',
        own,
      );
      const doctorId = own ? linkedDoctorId : parsed.doctorId;
      const query = { ...parsed, doctorId };
      const gate = this.db.doc(`clinics/${clinicId}`),
        reader = new AppointmentReader(this.db, tx, clinicId);
      const clinic = (await tx.get(gate)).data();
      const zone = z.string().parse(clinic?.timezone);
      const from =
        query.dateFrom === undefined
          ? null
          : DateTime.fromISO(query.dateFrom, { zone })
              .startOf('day')
              .toMillis();
      const to =
        query.dateTo === undefined
          ? null
          : DateTime.fromISO(query.dateTo, { zone })
              .startOf('day')
              .plus({ days: 1 })
              .toMillis();
      const base = this.db
        .collection(`${gate.path}/appointments`)
        .orderBy('startAt')
        .orderBy(FieldPath.documentId())
        .limit(100);
      let pageQuery = base;
      if (query.cursor !== undefined) {
        const cursor = await reader.load(query.cursor);
        if (own && cursor.doctorId !== doctorId) throw appointmentMissing();
        pageQuery = base.startAfter(cursor.startAt, cursor.id);
      }
      const result: Appointment[] = [];
      for (;;) {
        const page = await tx.gatedSnapshot(pageQuery, gate);
        for (const doc of page.docs) {
          const row = reader.parse(doc.id, doc.data());
          if (
            (query.doctorId !== undefined && row.doctorId !== query.doctorId) ||
            (query.status !== undefined && row.status !== query.status)
          )
            continue;
          if (
            row.bookingMode === 'TIME_SLOT' &&
            ((from !== null && Date.parse(row.startAt) < from) ||
              (to !== null && Date.parse(row.endAt) >= to))
          )
            continue;
          if (
            row.bookingMode === 'TOKEN_QUEUE' &&
            (query.dateFrom !== undefined || query.dateTo !== undefined)
          ) {
            if (row.tokenQueueSessionId === null) continue;
            const session = (
              await tx.get(
                this.db.doc(
                  `${gate.path}/tokenQueueSessions/${row.tokenQueueSessionId}`,
                ),
              )
            ).data();
            if (
              session?.id !== row.tokenQueueSessionId ||
              session.clinicId !== clinicId ||
              session.doctorId !== row.doctorId
            )
              throw appointmentTenantMismatch();
            const date = z.iso.date().parse(session.localDate);
            if (
              (query.dateFrom !== undefined && date < query.dateFrom) ||
              (query.dateTo !== undefined && date > query.dateTo)
            )
              continue;
          }
          const item = await reader.serialize(row);
          if (query.search !== undefined) {
            const needle = query.search.toLowerCase();
            if (
              !item.bookingReference.toLowerCase().includes(needle) &&
              !(item.patient.name ?? '').toLowerCase().includes(needle) &&
              !item.patient.whatsappE164.includes(query.search)
            )
              continue;
          }
          result.push(item);
          if (result.length === query.limit) return result;
        }
        if (page.docs.length < 100) return result;
        const last = page.docs.at(-1);
        if (!last) throw appointmentInconsistent();
        pageQuery = base.startAfter(last);
      }
    });
  }

  async create(actor: FirebaseActor, clinicId: string, raw: unknown) {
    const input = this.parse(createAppointmentSchema.strict().safeParse(raw));
    const id = randomUUID();
    return conditionalTransaction(this.db, async (tx) => {
      await this.scope(tx, actor, clinicId, ['APPOINTMENT_WRITE']);
      const plan = await this.prepareCreation(tx, actor, clinicId, input, id);
      plan.apply();
      return plan.appointment;
    });
  }

  /** Internal domain API: caller authorizes in this SAME transaction. */
  async prepareCreation(
    tx: ConditionalTransaction,
    actor: NativeAppointmentActor,
    clinicId: string,
    input: CreateAppointment,
    id: string,
    queue?: {
      entryId: string;
      session: TokenQueueSession;
      tokenNumber: number;
    },
    expectedTerms?: ExpectedAppointmentTerms,
  ) {
    if (
      isPatientAppointmentActor(actor) &&
      (actor.clinicId !== clinicId || actor.patientId !== input.patientId)
    )
      throw appointmentTenantMismatch();
    if (
      queue &&
      (queue.session.doctorId !== input.doctorId ||
        queue.session.status !== 'OPEN' ||
        queue.tokenNumber !== queue.session.nextTokenNumber)
    )
      throw appointmentInvalid();
    const slot = await this.slot(
      tx,
      clinicId,
      input.patientId,
      input.doctorId,
      input.serviceId,
      input.startAt,
      undefined,
      queue === undefined ? 'TIME_SLOT' : 'TOKEN_QUEUE',
    );
    if (
      (isPatientAppointmentActor(actor) && !expectedTerms) ||
      (expectedTerms &&
        (expectedTerms.currency !== slot.currency ||
          expectedTerms.durationMinutes !== slot.durationMinutes ||
          expectedTerms.feeMinor !== slot.feeMinor))
    )
      throw new BackendError(
        409,
        'BOOKING_TERMS_CHANGED',
        'The appointment terms have changed. Confirm the current details again.',
      );
    if (
      queue &&
      (slot.startAt < queue.session.startsAt ||
        slot.endAt > queue.session.endsAt)
    )
      throw appointmentInvalid();
    const at = this.now().toISOString();
    const reference = `APT-${DateTime.fromISO(at).toUTC().toFormat('yyyyLLdd')}-${randomBytes(5).toString('hex').toUpperCase()}`;
    const claimRef = this.db.doc(
      `clinics/${clinicId}/appointmentReferences/${reference}`,
    );
    if ((await tx.get(claimRef)).exists)
      throw new BackendError(
        409,
        'BOOKING_REFERENCE_CONFLICT',
        'Retry appointment creation.',
      );
    const row = nativeAppointmentSchema.parse({
      id,
      clinicId,
      ...input,
      startAt: slot.startAt,
      bookingMode: queue === undefined ? 'TIME_SLOT' : 'TOKEN_QUEUE',
      tokenQueueEntryId: queue?.entryId ?? null,
      tokenQueueSessionId: queue?.session.id ?? null,
      bookingReference: reference,
      endAt: slot.endAt,
      timezone: slot.timezone,
      feeMinor: slot.feeMinor,
      currency: slot.currency,
      status: 'CONFIRMED',
      source: isPatientAppointmentActor(actor) ? 'WHATSAPP_BOT' : 'ADMIN',
      cancellationReason: null,
      cancelledAt: null,
      createdByUserId: appointmentActorFields(actor).actorUserId,
      createdAt: at,
      updatedAt: at,
    });
    const reader = new AppointmentReader(this.db, tx, clinicId);
    const result = await reader.serialize(
      row,
      queue === undefined
        ? undefined
        : {
            queueSessionId: queue.session.id,
            tokenNumber: queue.tokenNumber,
            status: 'WAITING',
            session: {
              startsAt: queue.session.startsAt,
              endsAt: queue.session.endsAt,
              timezone: queue.session.timezone,
              status: queue.session.status,
            },
          },
    );
    const event = this.event(actor, row, 'APPOINTMENT_CREATED', {
      bookingReference: reference,
      source: row.source,
    });
    const after = appointmentSchema.parse({
      ...result,
      events: this.appendEvent(result, event),
    });
    const policy = await this.prepareReminders(tx, row);
    const apply = () => {
      policy.apply();
      tx.create(this.db.doc(`clinics/${clinicId}/appointments/${id}`), row);
      tx.create(claimRef, { clinicId, appointmentId: id });
      this.record(tx, actor, row, event, {}, after);
    };
    return { appointment: after, row, apply };
  }

  async reschedule(
    actor: FirebaseActor,
    clinicId: string,
    rawId: unknown,
    raw: unknown,
  ) {
    const id = this.id(rawId),
      input = this.parse(rescheduleAppointmentSchema.strict().safeParse(raw));
    return conditionalTransaction(this.db, async (tx) => {
      await this.scope(tx, actor, clinicId, ['APPOINTMENT_WRITE']);
      const plan = await this.prepareReschedule(
        tx,
        actor,
        clinicId,
        id,
        input.startAt,
      );
      plan.apply();
      return plan.appointment;
    });
  }

  async prepareReschedule(
    tx: ConditionalTransaction,
    actor: NativeAppointmentActor,
    clinicId: string,
    id: string,
    startAt: string,
    queue?: { session: TokenQueueSession; entry: TokenQueueEntry },
  ) {
    const reader = new AppointmentReader(this.db, tx, clinicId),
      before = await this.mutableWithin(tx, actor, clinicId, id);
    if (!canRescheduleAppointment(before.status)) throw invalidTransition();
    if (before.bookingMode === 'TOKEN_QUEUE' && !queue)
      throw queueActionRequired();
    if (
      queue &&
      (before.bookingMode !== 'TOKEN_QUEUE' ||
        queue.session.doctorId !== before.doctorId ||
        queue.session.status !== 'OPEN' ||
        queue.entry.id !== before.tokenQueueEntryId ||
        queue.entry.appointmentId !== id ||
        queue.entry.queueSessionId !== queue.session.id ||
        queue.entry.status !== 'WAITING' ||
        queue.session.id === before.tokenQueueSessionId)
    )
      throw invalidTransition();
    const previous = await reader.serialize(before);
    if (queue && previous.tokenQueue?.status !== 'WAITING')
      throw invalidTransition();
    const slot = await this.slot(
      tx,
      clinicId,
      before.patientId,
      before.doctorId,
      before.serviceId ?? undefined,
      startAt,
      id,
      queue === undefined ? 'TIME_SLOT' : 'TOKEN_QUEUE',
    );
    if (
      queue &&
      (slot.startAt < queue.session.startsAt ||
        slot.endAt > queue.session.endsAt)
    )
      throw invalidTransition();
    const updated = nativeAppointmentSchema.parse({
      ...before,
      startAt: slot.startAt,
      endAt: slot.endAt,
      updatedAt: this.now().toISOString(),
      ...(queue
        ? {
            tokenQueueSessionId: queue.session.id,
            timezone: queue.session.timezone,
          }
        : {}),
    });
    const event = this.event(actor, updated, 'APPOINTMENT_RESCHEDULED', {
      fromStartAt: before.startAt,
      fromEndAt: before.endAt,
      toStartAt: updated.startAt,
      toEndAt: updated.endAt,
      ...(queue
        ? {
            fromQueueSessionId: before.tokenQueueSessionId,
            fromTokenNumber: previous.tokenQueue?.tokenNumber,
            toQueueSessionId: queue.session.id,
            toTokenNumber: queue.entry.tokenNumber,
          }
        : {}),
    });
    const result = appointmentSchema.parse({
      ...previous,
      ...updated,
      events: this.appendEvent(previous, event),
      ...(queue
        ? {
            tokenQueue: {
              queueSessionId: queue.session.id,
              tokenNumber: queue.entry.tokenNumber,
              status: queue.entry.status,
              session: {
                id: queue.session.id,
                doctorId: queue.session.doctorId,
                localDate: queue.session.localDate,
                startsAt: queue.session.startsAt,
                endsAt: queue.session.endsAt,
                timezone: queue.session.timezone,
                status: queue.session.status,
              },
            },
          }
        : {}),
    });
    const policy = await this.prepareReminders(tx, updated);
    return {
      appointment: result,
      row: updated,
      apply: () => {
        policy.apply();
        tx.update(
          this.db.doc(`clinics/${clinicId}/appointments/${id}`),
          updated,
        );
        this.record(tx, actor, updated, event, previous, result);
      },
    };
  }

  async cancel(
    actor: FirebaseActor,
    clinicId: string,
    rawId: unknown,
    raw: unknown,
  ) {
    const input = this.parse(cancelAppointmentSchema.strict().safeParse(raw));
    return this.mutate(
      actor,
      clinicId,
      this.id(rawId),
      'CANCELLED',
      input.reason ?? null,
    );
  }

  async transition(
    actor: FirebaseActor,
    clinicId: string,
    rawId: unknown,
    target: Extract<AppointmentStatus, 'CONFIRMED' | 'COMPLETED' | 'NO_SHOW'>,
    raw: unknown = {},
  ) {
    this.parse(z.strictObject({}).safeParse(raw));
    if (!['CONFIRMED', 'COMPLETED', 'NO_SHOW'].includes(target))
      throw appointmentInvalid();
    return this.mutate(actor, clinicId, this.id(rawId), target, null);
  }

  async transitionOwn(
    actor: FirebaseActor,
    clinicId: string,
    rawId: unknown,
    raw: unknown,
  ) {
    const input = this.parse(doctorAppointmentTransitionSchema.safeParse(raw));
    return this.mutate(
      actor,
      clinicId,
      this.id(rawId),
      input.status,
      null,
      true,
    );
  }

  private async mutate(
    actor: FirebaseActor,
    clinicId: string,
    id: string,
    target: AppointmentStatus,
    reason: string | null,
    own = false,
  ) {
    return conditionalTransaction(this.db, async (tx) => {
      const doctorId = await this.appointmentScope(
        tx,
        actor,
        clinicId,
        'APPOINTMENT_WRITE',
        own,
      );
      const plan = await this.prepareMutation(
        tx,
        actor,
        clinicId,
        id,
        target,
        reason,
        own ? { expectedDoctorId: doctorId } : {},
      );
      plan.apply();
      return plan.appointment;
    });
  }

  /** Internal domain API: queue callers authorize before preparing this plan. */
  async prepareMutation(
    tx: ConditionalTransaction,
    actor: NativeAppointmentActor,
    clinicId: string,
    id: string,
    target: AppointmentStatus,
    reason: string | null,
    options: {
      expectedDoctorId?: string | undefined;
      allowTokenQueue?: boolean;
    } = {},
  ) {
    const reader = new AppointmentReader(this.db, tx, clinicId),
      before = await reader.load(id);
    this.patientMutation(actor, clinicId, before);
    if (isPatientAppointmentActor(actor) && target !== 'CANCELLED')
      throw invalidTransition();
    if (
      options.expectedDoctorId !== undefined &&
      before.doctorId !== options.expectedDoctorId
    )
      throw appointmentMissing();
    if (
      before.bookingMode === 'TOKEN_QUEUE' &&
      target !== 'CANCELLED' &&
      !options.allowTokenQueue
    )
      throw queueActionRequired();
    if (!canTransitionAppointment(before.status, target))
      throw invalidTransition();
    const at = this.now().toISOString();
    const updated = nativeAppointmentSchema.parse({
      ...before,
      status: target,
      updatedAt: at,
      ...(target === 'CANCELLED'
        ? { cancelledAt: at, cancellationReason: reason }
        : {}),
    });
    const previous = await reader.serialize(before);
    let entry: z.infer<typeof patientQueueEntrySchema> | null = null;
    if (
      before.tokenQueueEntryId !== null &&
      (target === 'CANCELLED' || options.allowTokenQueue)
    ) {
      // Reader already verifies the entry/session/doctor/appointment scope.
      entry = patientQueueEntrySchema.parse(
        (
          await tx.get(
            this.db.doc(
              `clinics/${clinicId}/tokenQueueEntries/${before.tokenQueueEntryId}`,
            ),
          )
        ).data(),
      );
    }
    const event = this.event(
      actor,
      updated,
      `APPOINTMENT_${target}`,
      target === 'CANCELLED' ? { reason } : {},
    );
    const cancelEntry =
      target === 'CANCELLED' &&
      entry !== null &&
      ['WAITING', 'CURRENT'].includes(entry.status);
    const finishEntry =
      options.allowTokenQueue === true &&
      entry !== null &&
      (target === 'COMPLETED' || target === 'NO_SHOW');
    if (
      finishEntry &&
      entry !== null &&
      !canTransitionTokenQueueEntry(entry.status, target)
    )
      throw invalidTransition();
    const result = appointmentSchema.parse({
      ...previous,
      ...updated,
      tokenQueue:
        (cancelEntry || finishEntry) && previous.tokenQueue !== null
          ? { ...previous.tokenQueue, status: target }
          : previous.tokenQueue,
      events: this.appendEvent(previous, event),
    });
    const policy = await this.prepareReminders(tx, updated);
    const apply = () => {
      policy.apply();
      if ((cancelEntry || finishEntry) && entry !== null) {
        tx.update(
          this.db.doc(`clinics/${clinicId}/tokenQueueEntries/${entry.id}`),
          { status: target, completedAt: at },
        );
      }
      if (cancelEntry && entry !== null) {
        tx.create(
          this.db.doc(`clinics/${clinicId}/auditLogs/${randomUUID()}`),
          {
            clinicId,
            ...appointmentActorFields(actor),
            action: 'TOKEN_QUEUE_ENTRY_CANCELLED',
            entityType: 'TOKEN_QUEUE_ENTRY',
            entityId: entry.id,
            before: {
              appointmentId: id,
              status: entry.status,
              tokenNumber: entry.tokenNumber,
            },
            after: {
              ...appointmentActorMetadata(actor),
              appointmentId: id,
              status: 'CANCELLED',
              tokenNumber: entry.tokenNumber,
            },
            createdAt: at,
          },
        );
      }
      tx.update(this.db.doc(`clinics/${clinicId}/appointments/${id}`), updated);
      this.record(tx, actor, updated, event, previous, result);
    };
    return { appointment: result, row: updated, apply };
  }

  private async slot(
    tx: ConditionalTransaction,
    clinicId: string,
    patientId: string,
    doctorId: string,
    serviceId: string | undefined,
    startAt: string,
    excludingAppointmentId?: string,
    bookingMode: 'TIME_SLOT' | 'TOKEN_QUEUE' = 'TIME_SLOT',
  ) {
    await this.patientWithin(tx, clinicId, patientId);
    const { view } = await loadNativeCatalog(this.db, tx, clinicId, this.now());
    const candidate = view.candidate(doctorId, serviceId);
    if (candidate?.isBookable !== true) throw appointmentResourceMissing();
    if (candidate.bookingMode !== bookingMode) throw queueActionRequired();
    const date = DateTime.fromISO(startAt, {
      zone: candidate.timezone,
    }).toISODate();
    if (date === null) throw appointmentInvalid();
    const availability = await this.capacityWithin(
      tx,
      clinicId,
      { doctorId, ...(serviceId === undefined ? {} : { serviceId }), date },
      excludingAppointmentId === undefined
        ? {}
        : { excludeAppointmentId: excludingAppointmentId },
    );
    const selected = availability.slots.find(
      (slot) => Date.parse(slot.startAt) === Date.parse(startAt),
    );
    if (!selected)
      throw new BackendError(
        409,
        'SLOT_UNAVAILABLE',
        'The selected slot is no longer available.',
      );
    return { ...selected, ...candidate.terms };
  }
  /** Internal active/scoped contact check for authorized booking/capacity callers. */
  async patientWithin(
    tx: ConditionalTransaction,
    clinicId: string,
    patientId: string,
  ) {
    const patientDoc = await tx.get(
      this.db.doc(`clinics/${clinicId}/patients/${patientId}`),
    );
    if (!patientDoc.exists) throw appointmentResourceMissing();
    const patient = nativePatientSchema.parse(patientDoc.data());
    if (patient.clinicId !== clinicId || patient.id !== patientId)
      throw appointmentTenantMismatch();
    if (patient.deletedAt !== null || patient.status !== 'ACTIVE')
      throw appointmentResourceMissing();
    return patient;
  }

  private async prepareReminders(
    tx: ConditionalTransaction,
    row: NativeAppointment,
  ) {
    const plan = await this.reminders.prepare(tx, row.clinicId, row.id, row);
    if (!plan.complete)
      throw new BackendError(
        503,
        'REMINDER_RECONCILIATION_REQUIRED',
        'Appointment reminders require reconciliation before this change.',
      );
    return plan;
  }
  private event(
    actor: NativeAppointmentActor,
    row: NativeAppointment,
    eventType: string,
    metadata: Record<string, unknown>,
  ) {
    return nativeAppointmentEventSchema.parse({
      id: randomUUID(),
      clinicId: row.clinicId,
      appointmentId: row.id,
      ...appointmentActorFields(actor),
      eventType,
      metadata: { ...metadata, ...appointmentActorMetadata(actor) },
      createdAt: row.updatedAt,
    });
  }
  private appendEvent(
    appointment: Appointment,
    event: Appointment['events'][number],
  ) {
    return [...appointment.events, event].sort(
      (a, b) =>
        a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id),
    );
  }
  private record(
    tx: ConditionalTransaction,
    actor: NativeAppointmentActor,
    row: NativeAppointment,
    event: z.infer<typeof nativeAppointmentEventSchema>,
    before: object,
    after: Appointment,
  ) {
    const gate = this.db.doc(`clinics/${row.clinicId}`);
    tx.update(gate, { _appointmentFence: randomUUID() });
    tx.create(this.db.doc(`${gate.path}/appointmentEvents/${event.id}`), event);
    if (
      row.status === 'CONFIRMED' &&
      [
        'APPOINTMENT_CREATED',
        'APPOINTMENT_RESCHEDULED',
        'APPOINTMENT_CONFIRMED',
      ].includes(event.eventType)
    )
      stageNotificationIntent(tx, this.db, row, event.id, {
        type: 'EVENT',
        eventId: event.id,
      });
    tx.create(this.db.doc(`${gate.path}/auditLogs/${randomUUID()}`), {
      clinicId: row.clinicId,
      ...appointmentActorFields(actor),
      action: event.eventType,
      entityType: 'APPOINTMENT',
      entityId: row.id,
      before,
      after,
      createdAt: row.updatedAt,
    });
  }
  private id(raw: unknown) {
    const parsed = z.uuid().safeParse(raw);
    if (!parsed.success) throw appointmentInvalid();
    return parsed.data;
  }
  private patientMutation(
    actor: NativeAppointmentActor,
    clinicId: string,
    before: NativeAppointment,
  ) {
    if (!isPatientAppointmentActor(actor)) return;
    if (actor.clinicId !== clinicId || actor.patientId !== before.patientId)
      throw appointmentMissing();
    if (before.startAt <= this.now().toISOString())
      throw new BackendError(
        409,
        'APPOINTMENT_SELF_SERVICE_WINDOW_CLOSED',
        'This appointment is no longer available for patient changes.',
      );
  }
  /** Internal ownership/time gate; caller checks current channel authority in this transaction. */
  async mutableWithin(
    tx: ConditionalTransaction,
    actor: NativeAppointmentActor,
    clinicId: string,
    id: string,
  ) {
    const before = await new AppointmentReader(this.db, tx, clinicId).load(id);
    this.patientMutation(actor, clinicId, before);
    return before;
  }
  private parse<T>(parsed: z.ZodSafeParseResult<T>): T {
    if (!parsed.success) throw appointmentInvalid();
    return parsed.data;
  }
  private async appointmentScope(
    tx: ConditionalTransaction,
    actor: FirebaseActor,
    clinicId: string,
    permission: ClinicPermission,
    own: boolean,
  ) {
    if (own)
      return (await this.access.doctor(tx, actor, clinicId, ['appointments']))
        .doctorId;
    await this.scope(tx, actor, clinicId, [permission]);
    return undefined;
  }
  private scope(
    tx: ConditionalTransaction,
    actor: FirebaseActor,
    clinicId: string,
    permissions: ClinicPermission[],
  ) {
    if (!clinicId)
      throw new BackendError(
        400,
        'CLINIC_CONTEXT_REQUIRED',
        'A valid clinic context is required.',
      );
    return this.access.clinic(tx, actor, clinicId, permissions);
  }
}
