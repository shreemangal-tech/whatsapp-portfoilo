import { Injectable } from '@nestjs/common';
import { DateTime } from 'luxon';

import {
  appointmentListQuerySchema,
  cancelAppointmentSchema,
  createAppointmentSchema,
  rescheduleAppointmentSchema,
  type Appointment,
  type AppointmentListQuery,
  type AppointmentStatus,
  type CancelAppointment,
  type CreateAppointment,
  type RescheduleAppointment,
} from '@clinic/contracts';
import type { Prisma } from '@clinic/database';

import { AuditService } from '../audit/audit.service.js';
import { currentRequestId } from '../common/request-context.js';
import { DatabaseService } from '../database/database.service.js';
import { ReminderPolicyService } from '../reminders/reminder-policy.service.js';
import { canTransitionAppointment } from './appointment-state-machine.js';
import {
  appointmentNotFound,
  appointmentResourceNotFound,
  appointmentSelfServiceWindowClosed,
  invalidAppointmentInput,
  invalidAppointmentTransition,
} from './appointment.errors.js';
import {
  appointmentInclude,
  appointmentSnapshot,
  loadAppointment as findAppointmentRecord,
  serializeAppointment,
  type AppointmentRecord,
} from './appointment-record.js';
import {
  AppointmentTransactionService,
  type AppointmentMutationActor,
  type ExpectedBookingTerms,
  type ValidatedAppointmentCreation,
} from './appointment-transaction.service.js';
interface ClinicBookingSettings {
  currency: string;
  defaultBookingHorizonDays: number;
  defaultLeadTimeMinutes: number;
  timezone: string;
}

const APPOINTMENT_TRANSACTION_OPTIONS = {
  maxWait: 20_000,
  timeout: 20_000,
} as const;

@Injectable()
export class AppointmentsService {
  private readonly doctorCreationQueues = new Map<string, Promise<void>>();

  constructor(
    private readonly database: DatabaseService,
    private readonly audit: AuditService,
    private readonly reminders: ReminderPolicyService,
    private readonly transactions: AppointmentTransactionService,
  ) {}

  async list(
    clinicId: string,
    rawQuery: AppointmentListQuery,
  ): Promise<Appointment[]> {
    const query = this.parse(appointmentListQuerySchema.safeParse(rawQuery));
    const clinic = await this.loadClinic(this.database.client, clinicId);
    const startAt =
      query.dateFrom === undefined
        ? undefined
        : this.localDay(query.dateFrom, clinic.timezone).toJSDate();
    const endAt =
      query.dateTo === undefined
        ? undefined
        : this.localDay(query.dateTo, clinic.timezone)
            .plus({ days: 1 })
            .toJSDate();
    const appointments = await this.database.client.appointment.findMany({
      include: appointmentInclude,
      orderBy: [{ startAt: 'asc' }, { id: 'asc' }],
      ...(query.cursor === undefined
        ? {}
        : { cursor: { id: query.cursor }, skip: 1 }),
      take: query.limit,
      where: {
        clinicId,
        ...(query.doctorId === undefined ? {} : { doctorId: query.doctorId }),
        ...(query.status === undefined ? {} : { status: query.status }),
        AND: [
          this.presentationRangeWhere(
            startAt,
            endAt,
            query.dateFrom,
            query.dateTo,
          ),
          this.searchWhere(query.search),
        ],
      },
    });
    return appointments.map(serializeAppointment);
  }

  async get(clinicId: string, appointmentId: string): Promise<Appointment> {
    const appointment = await this.database.client.appointment.findFirst({
      include: appointmentInclude,
      where: { clinicId, id: appointmentId },
    });
    if (appointment === null) throw appointmentNotFound();
    return serializeAppointment(appointment);
  }

  async getUpcomingForPatient(
    clinicId: string,
    patientId: string,
    now = new Date(),
  ): Promise<Appointment | null> {
    const appointments = await this.database.client.appointment.findMany({
      include: appointmentInclude,
      orderBy: [{ startAt: 'asc' }, { id: 'asc' }],
      take: 20,
      where: {
        clinicId,
        patientId,
        OR: [
          { bookingMode: 'TIME_SLOT', startAt: { gte: now } },
          {
            bookingMode: 'TOKEN_QUEUE',
            tokenQueueEntry: {
              is: { queueSession: { endsAt: { gte: now } } },
            },
          },
        ],
        status: { in: ['HELD', 'CONFIRMED'] },
      },
    });
    const sorted = appointments
      .map(serializeAppointment)
      .sort((left, right) =>
        this.presentationStart(left).localeCompare(
          this.presentationStart(right),
        ),
      );
    return sorted[0] ?? null;
  }

  private searchWhere(
    search: string | undefined,
  ): Prisma.AppointmentWhereInput {
    if (search === undefined) return {};
    return {
      OR: [
        { bookingReference: { contains: search, mode: 'insensitive' } },
        {
          patient: {
            is: {
              OR: [
                { name: { contains: search, mode: 'insensitive' } },
                { whatsappE164: { contains: search } },
              ],
            },
          },
        },
      ],
    };
  }

  private presentationRangeWhere(
    startAt: Date | undefined,
    endAt: Date | undefined,
    dateFrom: string | undefined,
    dateTo: string | undefined,
  ): Prisma.AppointmentWhereInput {
    if (startAt === undefined && endAt === undefined) return {};
    const queueStart =
      dateFrom === undefined
        ? undefined
        : new Date(`${dateFrom}T00:00:00.000Z`);
    const queueEnd =
      dateTo === undefined
        ? undefined
        : new Date(Date.parse(`${dateTo}T00:00:00.000Z`) + 24 * 60 * 60 * 1000);
    return {
      OR: [
        {
          bookingMode: 'TIME_SLOT',
          ...(startAt === undefined ? {} : { startAt: { gte: startAt } }),
          ...(endAt === undefined ? {} : { endAt: { lt: endAt } }),
        },
        {
          bookingMode: 'TOKEN_QUEUE',
          tokenQueueEntry: {
            is: {
              queueSession: {
                ...(queueStart === undefined
                  ? {}
                  : { localDate: { gte: queueStart } }),
                ...(queueEnd === undefined
                  ? {}
                  : { localDate: { lt: queueEnd } }),
              },
            },
          },
        },
      ],
    };
  }

  private presentationStart(appointment: Appointment): string {
    return appointment.bookingMode === 'TOKEN_QUEUE' &&
      appointment.tokenQueue !== null
      ? appointment.tokenQueue.session.startsAt
      : appointment.startAt;
  }

  async create(
    clinicId: string,
    actorUserId: string,
    rawInput: CreateAppointment,
  ): Promise<Appointment> {
    const input = this.parse(createAppointmentSchema.safeParse(rawInput));
    for (let attempt = 0; attempt < 3; attempt += 1) {
      try {
        return await this.createAttempt(clinicId, {
          actor: { actorType: 'USER', actorUserId },
          input,
          source: 'ADMIN',
        });
      } catch (error: unknown) {
        if (!this.isUniqueConflict(error) || attempt === 2) throw error;
      }
    }
    throw new Error('Appointment reference allocation failed.');
  }

  async createForPatient(
    clinicId: string,
    rawInput: CreateAppointment,
  ): Promise<Appointment> {
    const input = this.parse(createAppointmentSchema.safeParse(rawInput));
    for (let attempt = 0; attempt < 3; attempt += 1) {
      try {
        return await this.createAttempt(clinicId, {
          actor: { actorType: 'PATIENT' },
          input,
          source: 'WHATSAPP_BOT',
        });
      } catch (error: unknown) {
        if (!this.isUniqueConflict(error) || attempt === 2) throw error;
      }
    }
    throw new Error('Appointment reference allocation failed.');
  }

  async createForPatientInTransaction(
    transaction: Prisma.TransactionClient,
    clinicId: string,
    rawInput: CreateAppointment,
    expectedTerms?: ExpectedBookingTerms,
  ): Promise<Appointment> {
    const input = this.parse(createAppointmentSchema.safeParse(rawInput));
    return this.transactions.createValidatedAppointmentInTransaction(
      transaction,
      clinicId,
      {
        actor: { actorType: 'PATIENT' },
        ...(expectedTerms === undefined ? {} : { expectedTerms }),
        input,
        source: 'WHATSAPP_BOT',
      },
    );
  }

  async reschedule(
    clinicId: string,
    appointmentId: string,
    actorUserId: string,
    rawInput: RescheduleAppointment,
  ): Promise<Appointment> {
    const input = this.parse(rescheduleAppointmentSchema.safeParse(rawInput));
    return this.database.client.$transaction(
      (transaction) =>
        this.transactions.rescheduleValidatedAppointmentInTransaction(
          transaction,
          clinicId,
          appointmentId,
          input,
          { actorType: 'USER', actorUserId },
        ),
      APPOINTMENT_TRANSACTION_OPTIONS,
    );
  }

  async rescheduleForPatientInTransaction(
    transaction: Prisma.TransactionClient,
    clinicId: string,
    patientId: string,
    appointmentId: string,
    rawInput: RescheduleAppointment,
  ): Promise<Appointment> {
    const input = this.parse(rescheduleAppointmentSchema.safeParse(rawInput));
    return this.transactions.rescheduleValidatedAppointmentInTransaction(
      transaction,
      clinicId,
      appointmentId,
      input,
      { actorType: 'PATIENT', patientId },
    );
  }

  async cancel(
    clinicId: string,
    appointmentId: string,
    actorUserId: string,
    rawInput: CancelAppointment,
  ): Promise<Appointment> {
    const input = this.parse(cancelAppointmentSchema.safeParse(rawInput));
    return this.database.client.$transaction(
      (transaction) =>
        this.cancelWithinTransaction(
          transaction,
          clinicId,
          appointmentId,
          input,
          { actorType: 'USER', actorUserId },
        ),
      APPOINTMENT_TRANSACTION_OPTIONS,
    );
  }

  async cancelForPatientInTransaction(
    transaction: Prisma.TransactionClient,
    clinicId: string,
    patientId: string,
    appointmentId: string,
    rawInput: CancelAppointment,
  ): Promise<Appointment> {
    const input = this.parse(cancelAppointmentSchema.safeParse(rawInput));
    return this.cancelWithinTransaction(
      transaction,
      clinicId,
      appointmentId,
      input,
      { actorType: 'PATIENT', patientId },
    );
  }

  async transition(
    clinicId: string,
    appointmentId: string,
    actorUserId: string,
    target: Extract<AppointmentStatus, 'CONFIRMED' | 'COMPLETED' | 'NO_SHOW'>,
  ): Promise<Appointment> {
    return this.transitionForActor(
      clinicId,
      appointmentId,
      actorUserId,
      target,
    );
  }

  async transitionForDoctor(
    clinicId: string,
    appointmentId: string,
    doctorId: string,
    actorUserId: string,
    target: Extract<AppointmentStatus, 'COMPLETED' | 'NO_SHOW'>,
  ): Promise<Appointment> {
    return this.transitionForActor(
      clinicId,
      appointmentId,
      actorUserId,
      target,
      doctorId,
    );
  }

  private async transitionForActor(
    clinicId: string,
    appointmentId: string,
    actorUserId: string,
    target: Extract<AppointmentStatus, 'CONFIRMED' | 'COMPLETED' | 'NO_SHOW'>,
    expectedDoctorId?: string,
  ): Promise<Appointment> {
    return this.database.client.$transaction(
      (transaction) =>
        this.transactions.transitionValidatedAppointmentInTransaction(
          transaction,
          clinicId,
          appointmentId,
          target,
          { actorType: 'USER', actorUserId },
          expectedDoctorId === undefined ? {} : { expectedDoctorId },
        ),
      APPOINTMENT_TRANSACTION_OPTIONS,
    );
  }

  private async cancelWithinTransaction(
    transaction: Prisma.TransactionClient,
    clinicId: string,
    appointmentId: string,
    input: CancelAppointment,
    actor: AppointmentMutationActor,
  ): Promise<Appointment> {
    const queueEntry = await transaction.tokenQueueEntry.findFirst({
      where: { appointmentId, clinicId },
    });
    if (
      queueEntry !== null &&
      (queueEntry.status === 'WAITING' || queueEntry.status === 'CURRENT')
    ) {
      await transaction.$queryRaw`
        SELECT "id" FROM "token_queue_sessions"
        WHERE "clinic_id" = ${clinicId}::uuid
          AND "id" = ${queueEntry.queueSessionId}::uuid
        FOR UPDATE
      `;
    }
    await this.lockAppointment(transaction, clinicId, appointmentId);
    const lockedQueueEntry = await transaction.tokenQueueEntry.findFirst({
      where: { appointmentId, clinicId },
    });
    const before = await this.loadAppointment(
      transaction,
      clinicId,
      appointmentId,
    );
    this.assertPatientOwnership(before, actor);
    if (
      queueEntry !== null &&
      lockedQueueEntry !== null &&
      queueEntry.queueSessionId !== lockedQueueEntry.queueSessionId
    ) {
      throw invalidAppointmentTransition();
    }
    if (before.bookingMode === 'TOKEN_QUEUE' && actor.actorType === 'PATIENT') {
      if (lockedQueueEntry?.status !== 'WAITING') {
        throw appointmentSelfServiceWindowClosed();
      }
    } else {
      this.assertPatientSelfServiceWindow(before.startAt, actor);
    }
    if (!canTransitionAppointment(before.status, 'CANCELLED')) {
      throw invalidAppointmentTransition();
    }
    const cancelledAt = new Date();
    await transaction.appointment.update({
      data: {
        cancellationReason: input.reason ?? null,
        cancelledAt,
        status: 'CANCELLED',
      },
      where: { id: appointmentId },
    });
    await transaction.appointmentEvent.create({
      data: {
        actorType: actor.actorType,
        actorUserId: actor.actorType === 'USER' ? actor.actorUserId : null,
        appointmentId,
        clinicId,
        eventType: 'APPOINTMENT_CANCELLED',
        metadataJson: { reason: input.reason ?? null },
      },
    });
    if (
      lockedQueueEntry !== null &&
      (lockedQueueEntry.status === 'WAITING' ||
        lockedQueueEntry.status === 'CURRENT')
    ) {
      const cancelledEntry = await transaction.tokenQueueEntry.update({
        data: { completedAt: cancelledAt, status: 'CANCELLED' },
        where: { id: lockedQueueEntry.id },
      });
      await this.audit.record(transaction, {
        action: 'TOKEN_QUEUE_ENTRY_CANCELLED',
        actorType: actor.actorType,
        ...(actor.actorType === 'USER'
          ? { actorUserId: actor.actorUserId }
          : {}),
        after: {
          appointmentId,
          status: cancelledEntry.status,
          tokenNumber: cancelledEntry.tokenNumber,
        },
        before: {
          appointmentId,
          status: lockedQueueEntry.status,
          tokenNumber: lockedQueueEntry.tokenNumber,
        },
        clinicId,
        entityId: lockedQueueEntry.id,
        entityType: 'TOKEN_QUEUE_ENTRY',
        requestId: currentRequestId(),
      });
    }
    await this.reminders.syncForAppointment(
      transaction,
      clinicId,
      appointmentId,
    );
    return this.finishMutation(
      transaction,
      'APPOINTMENT_CANCELLED',
      actor,
      clinicId,
      before,
    );
  }

  private async createAttempt(
    clinicId: string,
    request: ValidatedAppointmentCreation,
  ): Promise<Appointment> {
    return this.serializeDoctorCreation(
      `${clinicId}:${request.input.doctorId}`,
      () =>
        this.database.client.$transaction(
          (transaction) =>
            this.transactions.createValidatedAppointmentInTransaction(
              transaction,
              clinicId,
              request,
            ),
          APPOINTMENT_TRANSACTION_OPTIONS,
        ),
    );
  }

  /**
   * Backpressure within one API process keeps bursts from occupying the whole
   * Prisma pool while every transaction waits on the same PostgreSQL advisory
   * lock. The database lock remains the cross-process correctness boundary.
   */
  private async serializeDoctorCreation<T>(
    key: string,
    operation: () => Promise<T>,
  ): Promise<T> {
    const previous = this.doctorCreationQueues.get(key) ?? Promise.resolve();
    let release = (): void => undefined;
    const current = new Promise<void>((resolve) => {
      release = resolve;
    });
    const tail = previous.then(() => current);
    this.doctorCreationQueues.set(key, tail);
    await previous;
    try {
      return await operation();
    } finally {
      release();
      if (this.doctorCreationQueues.get(key) === tail) {
        this.doctorCreationQueues.delete(key);
      }
    }
  }

  private async finishMutation(
    transaction: Prisma.TransactionClient,
    action: string,
    actor: AppointmentMutationActor,
    clinicId: string,
    before: AppointmentRecord,
  ): Promise<Appointment> {
    const updated = await this.loadAppointment(
      transaction,
      clinicId,
      before.id,
    );
    const beforeResult = serializeAppointment(before);
    const result = serializeAppointment(updated);
    await this.audit.record(transaction, {
      action,
      actorType: actor.actorType,
      ...(actor.actorType === 'USER' ? { actorUserId: actor.actorUserId } : {}),
      after: appointmentSnapshot(result),
      before: appointmentSnapshot(beforeResult),
      clinicId,
      entityId: before.id,
      entityType: 'APPOINTMENT',
      requestId: currentRequestId(),
    });
    return result;
  }

  private assertPatientOwnership(
    appointment: AppointmentRecord,
    actor: AppointmentMutationActor,
  ): void {
    if (
      actor.actorType === 'PATIENT' &&
      appointment.patient.id !== actor.patientId
    ) {
      throw appointmentNotFound();
    }
  }

  private assertPatientSelfServiceWindow(
    startAt: Date,
    actor: AppointmentMutationActor,
  ): void {
    if (actor.actorType === 'PATIENT' && startAt.getTime() <= Date.now()) {
      throw appointmentSelfServiceWindowClosed();
    }
  }

  private async loadAppointment(
    transaction: Prisma.TransactionClient,
    clinicId: string,
    appointmentId: string,
  ): Promise<AppointmentRecord> {
    const appointment = await findAppointmentRecord(
      transaction,
      clinicId,
      appointmentId,
    );
    if (appointment === null) throw appointmentNotFound();
    return appointment;
  }

  private async loadClinic(
    client: Prisma.TransactionClient | DatabaseService['client'],
    clinicId: string,
  ): Promise<ClinicBookingSettings> {
    const clinic = await client.clinic.findFirst({
      select: {
        currency: true,
        defaultBookingHorizonDays: true,
        defaultLeadTimeMinutes: true,
        timezone: true,
      },
      where: { id: clinicId, status: 'ACTIVE' },
    });
    if (clinic === null) throw appointmentResourceNotFound();
    return clinic;
  }

  private parse<T>(
    result:
      | { success: true; data: T }
      | {
          success: false;
          error: {
            issues: readonly {
              code: string;
              message: string;
              path: PropertyKey[];
            }[];
          };
        },
  ): T {
    if (result.success) return result.data;
    throw invalidAppointmentInput(
      result.error.issues.map((issue) => ({
        code: issue.code,
        message: issue.message,
        path: issue.path.map(String),
      })),
    );
  }

  private localDay(value: string, timezone: string): DateTime {
    return DateTime.fromISO(value, { zone: timezone }).startOf('day');
  }

  private async lockAppointment(
    transaction: Prisma.TransactionClient,
    clinicId: string,
    appointmentId: string,
  ): Promise<void> {
    await transaction.$queryRaw`SELECT id FROM appointments WHERE id = ${appointmentId}::uuid AND clinic_id = ${clinicId}::uuid FOR UPDATE`;
  }

  private isUniqueConflict(error: unknown): boolean {
    return (
      typeof error === 'object' &&
      error !== null &&
      'code' in error &&
      error.code === 'P2002'
    );
  }
}
