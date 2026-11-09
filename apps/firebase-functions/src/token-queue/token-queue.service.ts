import { randomUUID } from 'node:crypto';
import { FieldPath, type Firestore } from 'firebase-admin/firestore';
import {
  conditionalTransaction,
  type ConditionalTransaction,
} from '@clinic/firestore';
import {
  tokenQueueSessionListQuerySchema,
  doctorQueueListQuerySchema,
  tokenQueueAvailabilityQuerySchema,
  tokenQueueAvailabilitySchema,
  createTokenQueueBookingSchema,
  tokenQueueBookingResultSchema,
  tokenQueueSnapshotSchema,
  advanceTokenQueueSchema,
  canTransitionTokenQueueEntry,
  type ClinicPermission,
  type CreateTokenQueueBooking,
} from '@clinic/contracts';
import { z } from 'zod';
import type {
  FirebaseActor,
  FirebaseAccessService,
} from '../identity/access.service.js';
import type { FirebaseAppointmentsService } from '../appointments/appointments.service.js';
import { AppointmentReader } from '../appointments/appointment-reader.js';
import {
  appointmentActorFields,
  appointmentActorMetadata,
  type NativeAppointmentActor,
  type ExpectedAppointmentTerms,
  type NativePatientAppointmentActor,
} from '../appointments/appointment-actor.js';
import { nativeAppointmentEventSchema } from '../appointments/appointment-records.js';
import { QueueSessions } from './queue-sessions.js';
import {
  nativeQueueSessionSchema,
  nativeQueueEntrySchema,
  sessionResult,
  entryResult,
  queueInvalid,
  queueMissing,
  queueMismatch,
  queueInconsistent,
  queueCapacity,
  queueClosed,
  queueError,
  type NativeQueueSession,
  type NativeQueueEntry,
} from './queue-records.js';

export class FirebaseTokenQueueService {
  private readonly sessions: QueueSessions;
  constructor(
    private readonly db: Firestore,
    private readonly access: FirebaseAccessService,
    private readonly appointments: FirebaseAppointmentsService,
    private readonly now = () => new Date(),
  ) {
    this.sessions = new QueueSessions(db, now);
  }
  async list(
    actor: FirebaseActor,
    clinicId: string,
    raw: unknown,
    own = false,
  ) {
    const input = own
      ? {
          ...this.parse(doctorQueueListQuerySchema.safeParse(raw)),
          doctorId: undefined,
        }
      : this.parse(tokenQueueSessionListQuerySchema.safeParse(raw));
    return conditionalTransaction(this.db, async (tx) => {
      const linked = await this.scope(
          tx,
          actor,
          clinicId,
          ['TOKEN_QUEUE_READ'],
          own,
        ),
        doctorId = own ? linked : input.doctorId;
      if (doctorId === undefined) throw queueMissing();
      const plan = await this.sessions.prepare(
        tx,
        clinicId,
        doctorId,
        input.localDate,
      );
      const result = plan.rows.map(sessionResult);
      plan.apply();
      return result;
    });
  }
  async available(actor: FirebaseActor, clinicId: string, raw: unknown) {
    const input = this.parse(tokenQueueAvailabilityQuerySchema.safeParse(raw));
    return conditionalTransaction(this.db, async (tx) => {
      await this.scope(tx, actor, clinicId, ['TOKEN_QUEUE_READ'], false);
      await this.appointments.patientWithin(tx, clinicId, input.patientId);
      const plan = await this.sessions.prepare(
        tx,
        clinicId,
        input.doctorId,
        input.localDate,
      );
      const capacity = await this.appointments.capacityWithin(tx, clinicId, {
        doctorId: input.doctorId,
        serviceId: input.serviceId,
        date: input.localDate,
      });
      const result = tokenQueueAvailabilitySchema.parse({
        doctorId: input.doctorId,
        localDate: input.localDate,
        sessions: plan.rows.map((row) => ({
          id: row.id,
          doctorId: row.doctorId,
          localDate: row.localDate,
          timezone: row.timezone,
          startsAt: row.startsAt,
          endsAt: row.endsAt,
          status: row.status,
          closedAt: row.closedAt,
          available:
            row.status === 'OPEN' &&
            capacity.slots.some(
              (slot) =>
                slot.startAt >= row.startsAt && slot.endAt <= row.endsAt,
            ),
        })),
      });
      plan.apply();
      return result;
    });
  }
  async book(actor: FirebaseActor, clinicId: string, raw: unknown) {
    const input = this.parse(createTokenQueueBookingSchema.safeParse(raw)),
      appointmentId = randomUUID(),
      entryId = randomUUID();
    return conditionalTransaction(this.db, async (tx) => {
      await this.scope(
        tx,
        actor,
        clinicId,
        ['TOKEN_QUEUE_WRITE', 'APPOINTMENT_WRITE'],
        false,
      );
      const plan = await this.prepareBook(tx, actor, clinicId, input, {
        appointmentId,
        entryId,
      });
      plan.apply();
      return plan.result;
    });
  }
  /** Internal caller authorizes the patient or staff in this same transaction. */
  async prepareBook(
    tx: ConditionalTransaction,
    actor: NativeAppointmentActor,
    clinicId: string,
    input: CreateTokenQueueBooking,
    ids = { appointmentId: randomUUID(), entryId: randomUUID() },
    expectedTerms?: ExpectedAppointmentTerms,
  ) {
    const { appointmentId, entryId } = ids;
    const session = await this.load(tx, clinicId, input.queueSessionId);
    const selected = await this.allocationWithin(
      tx,
      clinicId,
      session,
      input.serviceId,
    );
    const entry = nativeQueueEntrySchema.parse({
      id: entryId,
      clinicId,
      appointmentId,
      queueSessionId: session.id,
      tokenNumber: session.nextTokenNumber,
      status: 'WAITING',
      calledAt: null,
      completedAt: null,
    });
    const afterSession = nativeQueueSessionSchema.parse({
      ...session,
      nextTokenNumber: session.nextTokenNumber + 1,
    });
    const appointment = await this.appointments.prepareCreation(
      tx,
      actor,
      clinicId,
      {
        patientId: input.patientId,
        doctorId: session.doctorId,
        serviceId: input.serviceId,
        startAt: selected.startAt,
      },
      appointmentId,
      {
        entryId,
        session: sessionResult(session),
        tokenNumber: entry.tokenNumber,
      },
      expectedTerms,
    );
    const result = tokenQueueBookingResultSchema.parse({
      appointmentId,
      bookingReference: appointment.appointment.bookingReference,
      entry: entryResult(entry),
      session: sessionResult(afterSession),
    });
    return {
      result,
      appointment: appointment.appointment,
      row: appointment.row,
      apply: () => {
        appointment.apply();
        tx.create(this.ref(clinicId, 'tokenQueueEntries', entryId), entry);
        tx.update(this.ref(clinicId, 'tokenQueueSessions', session.id), {
          nextTokenNumber: afterSession.nextTokenNumber,
        });
        this.audit(
          tx,
          actor,
          clinicId,
          'TOKEN_QUEUE_ALLOCATED',
          'TOKEN_QUEUE_ENTRY',
          entryId,
          {
            appointmentId,
            status: entry.status,
            tokenNumber: entry.tokenNumber,
            ...appointmentActorMetadata(actor),
          },
        );
      },
    };
  }

  /** A patient keeps the same appointment and entry, and joins the target queue's end. */
  async preparePatientMove(
    tx: ConditionalTransaction,
    actor: NativePatientAppointmentActor,
    clinicId: string,
    appointmentId: string,
    targetSessionId: string,
  ) {
    const before = await this.appointments.mutableWithin(
      tx,
      actor,
      clinicId,
      appointmentId,
    );
    const previous = await new AppointmentReader(
      this.db,
      tx,
      clinicId,
    ).serialize(before);
    if (
      before.bookingMode !== 'TOKEN_QUEUE' ||
      previous.tokenQueue?.status !== 'WAITING' ||
      before.tokenQueueSessionId === targetSessionId
    )
      throw queueError(
        409,
        'INVALID_TOKEN_QUEUE_TRANSITION',
        'This queue entry cannot be moved.',
      );
    const session = await this.load(
      tx,
      clinicId,
      targetSessionId,
      before.doctorId,
    );
    if (session.endsAt <= this.now().toISOString()) throw queueCapacity();
    const selected = await this.allocationWithin(
      tx,
      clinicId,
      session,
      before.serviceId ?? undefined,
      appointmentId,
    );
    const oldEntry = nativeQueueEntrySchema.parse(
      (
        await tx.get(
          this.ref(
            clinicId,
            'tokenQueueEntries',
            z.uuid().parse(before.tokenQueueEntryId),
          ),
        )
      ).data(),
    );
    const entry = nativeQueueEntrySchema.parse({
      ...oldEntry,
      clinicId,
      queueSessionId: session.id,
      tokenNumber: session.nextTokenNumber,
      status: 'WAITING',
      calledAt: null,
      completedAt: null,
    });
    const appointment = await this.appointments.prepareReschedule(
      tx,
      actor,
      clinicId,
      appointmentId,
      selected.startAt,
      { session: sessionResult(session), entry: entryResult(entry) },
    );
    return {
      appointment: appointment.appointment,
      row: appointment.row,
      apply: () => {
        appointment.apply();
        tx.update(this.ref(clinicId, 'tokenQueueEntries', entry.id), entry);
        tx.update(this.ref(clinicId, 'tokenQueueSessions', session.id), {
          nextTokenNumber: session.nextTokenNumber + 1,
        });
        this.audit(
          tx,
          actor,
          clinicId,
          'TOKEN_QUEUE_ENTRY_RESCHEDULED',
          'TOKEN_QUEUE_ENTRY',
          entry.id,
          {
            ...appointmentActorMetadata(actor),
            appointmentId,
            fromQueueSessionId: before.tokenQueueSessionId,
            queueSessionId: session.id,
            tokenNumber: entry.tokenNumber,
          },
        );
      },
    };
  }

  private async allocationWithin(
    tx: ConditionalTransaction,
    clinicId: string,
    session: NativeQueueSession,
    serviceId?: string,
    excludeAppointmentId?: string,
  ) {
    this.open(session);
    const derived = await this.sessions.derive(
      tx,
      clinicId,
      session.doctorId,
      session.localDate,
    );
    if (
      !derived.some(
        (row) =>
          row.startsAt.toISOString() === session.startsAt &&
          row.endsAt.toISOString() === session.endsAt,
      )
    )
      throw queueCapacity();
    const capacity = await this.appointments.capacityWithin(
      tx,
      clinicId,
      {
        doctorId: session.doctorId,
        serviceId,
        date: session.localDate,
      },
      excludeAppointmentId === undefined ? {} : { excludeAppointmentId },
    );
    const selected = capacity.slots.find(
      (slot) =>
        slot.startAt >= session.startsAt && slot.endAt <= session.endsAt,
    );
    if (!selected) throw queueCapacity();
    const entries = await this.entries(tx, clinicId, session);
    if (
      entries.some((row) => row.tokenNumber >= session.nextTokenNumber) ||
      session.nextTokenNumber >= Number.MAX_SAFE_INTEGER - 1
    )
      throw queueInconsistent();
    return selected;
  }
  async snapshot(
    actor: FirebaseActor,
    clinicId: string,
    rawId: unknown,
    own = false,
  ) {
    const id = this.id(rawId);
    return conditionalTransaction(this.db, async (tx) => {
      const doctorId = await this.scope(
          tx,
          actor,
          clinicId,
          ['TOKEN_QUEUE_READ'],
          own,
        ),
        session = await this.load(tx, clinicId, id, doctorId),
        entries = await this.entries(tx, clinicId, session);
      const reader = new AppointmentReader(this.db, tx, clinicId);
      const rows = await Promise.all(
        entries.map(async (entry) => {
          const appointment = await this.appointment(
            tx,
            clinicId,
            session,
            entry,
          );
          const serialized = await reader.serialize(appointment);
          return {
            ...entryResult(entry),
            patient: {
              name: serialized.patient.name,
              whatsappE164: serialized.patient.whatsappE164,
            },
            service:
              serialized.service === null
                ? null
                : { name: serialized.service.name },
          };
        }),
      );
      return tokenQueueSnapshotSchema.parse({
        session: sessionResult(session),
        entries: rows,
        current: rows.find((row) => row.status === 'CURRENT') ?? null,
        waitingCount: rows.filter((row) => row.status === 'WAITING').length,
        nextWaitingTokenNumber:
          rows.find((row) => row.status === 'WAITING')?.tokenNumber ?? null,
      });
    });
  }
  async callFirst(
    actor: FirebaseActor,
    clinicId: string,
    rawId: unknown,
    own = false,
    raw: unknown = {},
  ) {
    this.parse(z.strictObject({}).safeParse(raw));
    const id = this.id(rawId);
    return conditionalTransaction(this.db, async (tx) => {
      const doctorId = await this.scope(
          tx,
          actor,
          clinicId,
          ['TOKEN_QUEUE_WRITE'],
          own,
        ),
        session = await this.load(tx, clinicId, id, doctorId);
      this.open(session);
      const rows = await this.entries(tx, clinicId, session),
        current = rows.find((row) => row.status === 'CURRENT');
      if (current) {
        await this.appointment(tx, clinicId, session, current);
        return entryResult(current);
      }
      const waiting = rows.find((row) => row.status === 'WAITING');
      if (!waiting) return null;
      const called = await this.prepareCalled(
        tx,
        actor,
        clinicId,
        session,
        waiting,
      );
      called.apply();
      this.audit(
        tx,
        actor,
        clinicId,
        'TOKEN_QUEUE_CALLED_FIRST',
        'TOKEN_QUEUE_SESSION',
        id,
        {
          currentEntryId: called.entry.id,
          tokenNumber: called.entry.tokenNumber,
        },
      );
      return entryResult(called.entry);
    });
  }
  async advance(
    actor: FirebaseActor,
    clinicId: string,
    rawId: unknown,
    raw: unknown,
    target: 'COMPLETED' | 'NO_SHOW',
    own = false,
  ) {
    const input = this.parse(advanceTokenQueueSchema.safeParse(raw)),
      id = this.id(rawId);
    if (!['COMPLETED', 'NO_SHOW'].includes(target)) throw queueInvalid();
    return conditionalTransaction(this.db, async (tx) => {
      const doctorId = await this.scope(
          tx,
          actor,
          clinicId,
          ['TOKEN_QUEUE_WRITE'],
          own,
        ),
        session = await this.load(tx, clinicId, id, doctorId);
      this.open(session);
      const entries = await this.entries(tx, clinicId, session),
        current = entries.find((row) => row.status === 'CURRENT');
      if (current?.id !== input.expectedCurrentEntryId)
        throw queueError(
          409,
          'TOKEN_QUEUE_CURRENT_CHANGED',
          'The current token changed before this action completed.',
        );
      await this.appointment(tx, clinicId, session, current);
      const appointment = await this.appointments.prepareMutation(
        tx,
        actor,
        clinicId,
        current.appointmentId,
        target,
        null,
        { allowTokenQueue: true, expectedDoctorId: session.doctorId },
      );
      const waiting = entries.find((row) => row.status === 'WAITING'),
        next = waiting
          ? await this.prepareCalled(tx, actor, clinicId, session, waiting)
          : null;
      const finished = nativeQueueEntrySchema.parse({
        ...current,
        status: target,
        completedAt: this.now().toISOString(),
      });
      appointment.apply();
      next?.apply();
      this.audit(
        tx,
        actor,
        clinicId,
        `TOKEN_QUEUE_${target}_AND_NEXT`,
        'TOKEN_QUEUE_SESSION',
        id,
        { finishedEntryId: current.id, nextEntryId: next?.entry.id ?? null },
      );
      return {
        current: next ? entryResult(next.entry) : null,
        finished: entryResult(finished),
      };
    });
  }
  async close(
    actor: FirebaseActor,
    clinicId: string,
    rawId: unknown,
    own = false,
    raw: unknown = {},
  ) {
    this.parse(z.strictObject({}).safeParse(raw));
    const id = this.id(rawId);
    return conditionalTransaction(this.db, async (tx) => {
      const doctorId = await this.scope(
          tx,
          actor,
          clinicId,
          ['TOKEN_QUEUE_WRITE'],
          own,
        ),
        session = await this.load(tx, clinicId, id, doctorId);
      this.open(session);
      if (
        (await this.entries(tx, clinicId, session)).some(
          (row) => row.status === 'WAITING' || row.status === 'CURRENT',
        )
      )
        throw queueError(
          409,
          'TOKEN_QUEUE_HAS_ACTIVE_ENTRIES',
          'A session with waiting or current tokens cannot be closed.',
        );
      const after = nativeQueueSessionSchema.parse({
        ...session,
        status: 'CLOSED',
        closedAt: this.now().toISOString(),
      });
      tx.update(this.ref(clinicId, 'tokenQueueSessions', id), {
        status: after.status,
        closedAt: after.closedAt,
      });
      this.audit(
        tx,
        actor,
        clinicId,
        'TOKEN_QUEUE_SESSION_CLOSED',
        'TOKEN_QUEUE_SESSION',
        id,
        { status: after.status },
      );
      return sessionResult(after);
    });
  }
  private async prepareCalled(
    tx: ConditionalTransaction,
    actor: FirebaseActor,
    clinicId: string,
    session: NativeQueueSession,
    entry: NativeQueueEntry,
  ) {
    if (!canTransitionTokenQueueEntry(entry.status, 'CURRENT'))
      throw queueError(
        409,
        'INVALID_TOKEN_QUEUE_TRANSITION',
        'The token cannot perform that transition from its current state.',
      );
    const appointment = await this.appointment(tx, clinicId, session, entry);
    if (appointment.status !== 'CONFIRMED') throw queueInconsistent();
    const at = this.now().toISOString(),
      called = nativeQueueEntrySchema.parse({
        ...entry,
        status: 'CURRENT',
        calledAt: at,
      });
    const event = nativeAppointmentEventSchema.parse({
      id: randomUUID(),
      clinicId,
      appointmentId: entry.appointmentId,
      actorType: 'USER',
      actorUserId: actor.user.id,
      eventType: 'TOKEN_QUEUE_CALLED',
      metadata: { tokenNumber: entry.tokenNumber },
      createdAt: at,
    });
    return {
      entry: called,
      apply: () => {
        tx.update(this.ref(clinicId, 'tokenQueueEntries', entry.id), {
          status: 'CURRENT',
          calledAt: at,
        });
        tx.create(this.ref(clinicId, 'appointmentEvents', event.id), event);
        tx.update(this.db.doc(`clinics/${clinicId}`), {
          _queueFence: randomUUID(),
        });
      },
    };
  }
  private async appointment(
    tx: ConditionalTransaction,
    clinicId: string,
    session: NativeQueueSession,
    entry: NativeQueueEntry,
  ) {
    const row = await new AppointmentReader(this.db, tx, clinicId).load(
      entry.appointmentId,
    );
    if (
      row.bookingMode !== 'TOKEN_QUEUE' ||
      row.doctorId !== session.doctorId ||
      row.tokenQueueEntryId !== entry.id ||
      row.tokenQueueSessionId !== session.id
    )
      throw queueMismatch();
    return row;
  }
  private async load(
    tx: ConditionalTransaction,
    clinicId: string,
    id: string,
    expectedDoctorId?: string,
  ) {
    const doc = await tx.get(this.ref(clinicId, 'tokenQueueSessions', id));
    if (!doc.exists) throw queueMissing();
    const result = nativeQueueSessionSchema.safeParse(doc.data());
    if (!result.success) throw queueInconsistent();
    const row = result.data;
    if (row.id !== id || row.clinicId !== clinicId) throw queueMismatch();
    if (expectedDoctorId !== undefined && row.doctorId !== expectedDoctorId)
      throw queueMissing();
    return row;
  }
  private async entries(
    tx: ConditionalTransaction,
    clinicId: string,
    session: NativeQueueSession,
  ) {
    const docs = await tx.gatedSnapshot(
      this.db
        .collection(`clinics/${clinicId}/tokenQueueEntries`)
        .where('queueSessionId', '==', session.id)
        .orderBy('tokenNumber')
        .orderBy(FieldPath.documentId()),
      this.db.doc(`clinics/${clinicId}`),
    );
    const seen = new Set<number>();
    let currents = 0;
    return docs.docs.map((doc) => {
      const parsed = nativeQueueEntrySchema.safeParse(doc.data());
      if (!parsed.success) throw queueInconsistent();
      const row = parsed.data;
      if (
        row.id !== doc.id ||
        row.clinicId !== clinicId ||
        row.queueSessionId !== session.id
      )
        throw queueMismatch();
      if (
        seen.has(row.tokenNumber) ||
        (row.status === 'CURRENT' && ++currents > 1)
      )
        throw queueInconsistent();
      seen.add(row.tokenNumber);
      return row;
    });
  }
  private open(session: NativeQueueSession) {
    if (session.status !== 'OPEN') throw queueClosed();
  }
  private ref(clinicId: string, collection: string, id: string) {
    return this.db.doc(`clinics/${clinicId}/${collection}/${id}`);
  }
  private audit(
    tx: ConditionalTransaction,
    actor: NativeAppointmentActor,
    clinicId: string,
    action: string,
    entityType: string,
    entityId: string,
    after: object,
  ) {
    tx.update(this.db.doc(`clinics/${clinicId}`), {
      _queueFence: randomUUID(),
    });
    tx.create(this.ref(clinicId, 'auditLogs', randomUUID()), {
      clinicId,
      ...appointmentActorFields(actor),
      action,
      entityType,
      entityId,
      before: {},
      after,
      createdAt: this.now().toISOString(),
    });
  }
  private async scope(
    tx: ConditionalTransaction,
    actor: FirebaseActor,
    clinicId: string,
    permissions: ClinicPermission[],
    own: boolean,
  ) {
    if (!clinicId)
      throw queueError(
        400,
        'CLINIC_CONTEXT_REQUIRED',
        'A valid clinic context is required.',
      );
    if (own)
      return (await this.access.doctor(tx, actor, clinicId, ['token_queue']))
        .doctorId;
    await this.access.clinic(tx, actor, clinicId, permissions);
    return undefined;
  }
  private parse<T>(result: z.ZodSafeParseResult<T>): T {
    if (!result.success) throw queueInvalid();
    return result.data;
  }
  private id(raw: unknown) {
    return this.parse(z.uuid().safeParse(raw));
  }
}
