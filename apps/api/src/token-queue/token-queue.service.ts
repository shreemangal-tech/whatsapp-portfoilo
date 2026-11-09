import { Injectable } from '@nestjs/common';

import {
  createTokenQueueBookingSchema,
  tokenQueueAvailabilityQuerySchema,
  tokenQueueAvailabilitySchema,
  tokenQueueBookingResultSchema,
  tokenQueueSessionListQuerySchema,
  tokenQueueSnapshotSchema,
  type CreateTokenQueueBooking,
  type TokenQueueAvailability,
  type TokenQueueAvailabilityQuery,
  type TokenQueueBookingResult,
  type TokenQueueEntry,
  type TokenQueueActionResult,
  type TokenQueueSession,
  type TokenQueueSessionListQuery,
  type TokenQueueSnapshot,
} from '@clinic/contracts';
import type { Prisma, TokenQueueEntryStatus } from '@clinic/database';

import {
  AppointmentTransactionService,
  type AppointmentMutationActor,
} from '../appointments/appointment-transaction.service.js';
import { AuditService } from '../audit/audit.service.js';
import { currentRequestId } from '../common/request-context.js';
import { DatabaseService } from '../database/database.service.js';
import { ReminderPolicyService } from '../reminders/reminder-policy.service.js';
import { AppointmentNotificationStager } from '../patient-portal/appointment-notification-stager.service.js';
import {
  invalidTokenQueueInput,
  invalidTokenQueueTransition,
  tokenQueueCapacityUnavailable,
  tokenQueueClosed,
  tokenQueueCurrentChanged,
  tokenQueueHasActiveEntries,
  tokenQueueResourceNotFound,
} from './token-queue.errors.js';
import { TokenQueueSessionService } from './token-queue-session.service.js';
import { canTransitionTokenQueueEntry } from './token-queue-state-machine.js';

export interface TokenQueueEntryResult {
  appointmentId: string;
  calledAt: Date | null;
  completedAt: Date | null;
  id: string;
  queueSessionId: string;
  status: TokenQueueEntryStatus;
  tokenNumber: number;
}

export interface TokenQueueAllocation {
  appointmentId: string;
  entry: TokenQueueEntryResult;
  endAt: Date;
  startAt: Date;
}

interface AllocateTokenInputBase {
  patientId: string;
  queueSessionId: string;
  serviceId: string;
}

export type AllocateTokenInput = AllocateTokenInputBase &
  (
    | {
        actor: Extract<AppointmentMutationActor, { actorType: 'PATIENT' }>;
        source: 'WHATSAPP_BOT';
      }
    | {
        actor: Extract<AppointmentMutationActor, { actorType: 'USER' }>;
        source: 'ADMIN' | 'WHATSAPP_HUMAN';
      }
  );

export interface TokenQueueAdvanceResult {
  current: TokenQueueEntryResult | null;
  finished: TokenQueueEntryResult;
}

@Injectable()
export class TokenQueueService {
  constructor(
    private readonly database: DatabaseService,
    private readonly sessions: TokenQueueSessionService,
    private readonly appointments: AppointmentTransactionService,
    private readonly audit: AuditService,
    private readonly reminders: ReminderPolicyService,
    private readonly notifications: AppointmentNotificationStager,
  ) {}

  async materializeSessions(
    clinicId: string,
    doctorId: string,
    localDate: string,
  ) {
    return this.database.client.$transaction((transaction) =>
      this.materializeSessionsInTransaction(
        transaction,
        clinicId,
        doctorId,
        localDate,
      ),
    );
  }

  async listSessions(
    clinicId: string,
    rawQuery: TokenQueueSessionListQuery,
  ): Promise<TokenQueueSession[]> {
    const query = this.parse(
      tokenQueueSessionListQuerySchema.safeParse(rawQuery),
    );
    const sessions = await this.materializeSessions(
      clinicId,
      query.doctorId,
      query.localDate,
    );
    return sessions.map((session) => this.sessionResult(session));
  }

  async availability(
    clinicId: string,
    rawQuery: TokenQueueAvailabilityQuery,
  ): Promise<TokenQueueAvailability> {
    const query = this.parse(
      tokenQueueAvailabilityQuerySchema.safeParse(rawQuery),
    );
    return this.database.client.$transaction((transaction) =>
      this.availabilityInTransaction(transaction, clinicId, query),
    );
  }

  async availabilityInTransaction(
    transaction: Prisma.TransactionClient,
    clinicId: string,
    rawQuery: TokenQueueAvailabilityQuery,
  ): Promise<TokenQueueAvailability> {
    const query = this.parse(
      tokenQueueAvailabilityQuerySchema.safeParse(rawQuery),
    );
    const sessions = await this.materializeSessionsInTransaction(
      transaction,
      clinicId,
      query.doctorId,
      query.localDate,
    );
    const capacity = await this.appointments.listValidatedCapacityInTransaction(
      transaction,
      clinicId,
      query.patientId,
      query.doctorId,
      query.serviceId,
      query.localDate,
    );
    return tokenQueueAvailabilitySchema.parse({
      doctorId: query.doctorId,
      localDate: query.localDate,
      sessions: sessions.map((session) => {
        const serialized = this.sessionResult(session);
        return {
          available:
            session.status === 'OPEN' &&
            capacity.some(
              (slot) =>
                slot.startAt >= session.startsAt &&
                slot.endAt <= session.endsAt,
            ),
          closedAt: serialized.closedAt,
          doctorId: serialized.doctorId,
          endsAt: serialized.endsAt,
          id: serialized.id,
          localDate: serialized.localDate,
          startsAt: serialized.startsAt,
          status: serialized.status,
          timezone: serialized.timezone,
        };
      }),
    });
  }

  async bookForStaff(
    clinicId: string,
    actorUserId: string,
    rawInput: CreateTokenQueueBooking,
  ): Promise<TokenQueueBookingResult> {
    const input = this.parse(createTokenQueueBookingSchema.safeParse(rawInput));
    const allocation = await this.allocate(clinicId, {
      actor: { actorType: 'USER', actorUserId },
      patientId: input.patientId,
      queueSessionId: input.queueSessionId,
      serviceId: input.serviceId,
      source: 'ADMIN',
    });
    const [appointment, session] = await Promise.all([
      this.database.client.appointment.findFirst({
        select: { bookingReference: true },
        where: { clinicId, id: allocation.appointmentId },
      }),
      this.database.client.tokenQueueSession.findFirst({
        where: { clinicId, id: input.queueSessionId },
      }),
    ]);
    if (appointment === null || session === null) {
      throw tokenQueueResourceNotFound();
    }
    return tokenQueueBookingResultSchema.parse({
      appointmentId: allocation.appointmentId,
      bookingReference: appointment.bookingReference,
      entry: this.serializeEntry(allocation.entry),
      session: this.sessionResult(session),
    });
  }

  async snapshot(
    clinicId: string,
    queueSessionId: string,
    expectedDoctorId?: string,
  ): Promise<TokenQueueSnapshot> {
    const session = await this.database.client.tokenQueueSession.findFirst({
      where: {
        clinicId,
        id: queueSessionId,
        ...(expectedDoctorId === undefined
          ? {}
          : { doctorId: expectedDoctorId }),
      },
    });
    if (session === null) throw tokenQueueResourceNotFound();
    const entries = await this.database.client.tokenQueueEntry.findMany({
      include: {
        appointment: {
          select: {
            patient: { select: { name: true, whatsappE164: true } },
            service: { select: { name: true } },
          },
        },
      },
      orderBy: [{ tokenNumber: 'asc' }, { id: 'asc' }],
      where: { clinicId, queueSessionId },
    });
    const serialized = entries.map((entry) => ({
      ...this.serializeEntry(entry),
      patient: entry.appointment.patient,
      service: entry.appointment.service,
    }));
    const current =
      serialized.find((entry) => entry.status === 'CURRENT') ?? null;
    const nextWaiting = serialized.find((entry) => entry.status === 'WAITING');
    return tokenQueueSnapshotSchema.parse({
      current,
      entries: serialized,
      nextWaitingTokenNumber: nextWaiting?.tokenNumber ?? null,
      session: this.sessionResult(session),
      waitingCount: serialized.filter((entry) => entry.status === 'WAITING')
        .length,
    });
  }

  async callFirstForStaff(
    clinicId: string,
    queueSessionId: string,
    actorUserId: string,
    expectedDoctorId?: string,
  ): Promise<TokenQueueEntry | null> {
    const result = await this.callFirst(
      clinicId,
      queueSessionId,
      actorUserId,
      expectedDoctorId,
    );
    return result === null ? null : this.serializeEntry(result);
  }

  async completeAndNextForStaff(
    clinicId: string,
    queueSessionId: string,
    expectedCurrentEntryId: string,
    actorUserId: string,
    expectedDoctorId?: string,
  ): Promise<TokenQueueActionResult> {
    const result = await this.completeAndNext(
      clinicId,
      queueSessionId,
      expectedCurrentEntryId,
      actorUserId,
      expectedDoctorId,
    );
    return {
      current:
        result.current === null ? null : this.serializeEntry(result.current),
      finished: this.serializeEntry(result.finished),
    };
  }

  async noShowAndNextForStaff(
    clinicId: string,
    queueSessionId: string,
    expectedCurrentEntryId: string,
    actorUserId: string,
    expectedDoctorId?: string,
  ): Promise<TokenQueueActionResult> {
    const result = await this.noShowAndNext(
      clinicId,
      queueSessionId,
      expectedCurrentEntryId,
      actorUserId,
      expectedDoctorId,
    );
    return {
      current:
        result.current === null ? null : this.serializeEntry(result.current),
      finished: this.serializeEntry(result.finished),
    };
  }

  async allocate(
    clinicId: string,
    input: AllocateTokenInput,
  ): Promise<TokenQueueAllocation> {
    for (let attempt = 0; attempt < 3; attempt += 1) {
      try {
        return await this.database.client.$transaction(
          (transaction) =>
            this.allocateInTransaction(transaction, clinicId, input),
          { maxWait: 20_000, timeout: 20_000 },
        );
      } catch (error: unknown) {
        if (!this.isUniqueConflict(error) || attempt === 2) throw error;
      }
    }
    throw new Error('Token queue appointment reference allocation failed.');
  }

  async allocateInTransaction(
    transaction: Prisma.TransactionClient,
    clinicId: string,
    input: AllocateTokenInput,
  ): Promise<TokenQueueAllocation> {
    await this.lockSession(transaction, clinicId, input.queueSessionId);
    const session = await transaction.tokenQueueSession.findFirst({
      include: { doctor: { select: { bookingMode: true, isActive: true } } },
      where: { clinicId, id: input.queueSessionId },
    });
    if (
      session === null ||
      !session.doctor.isActive ||
      session.doctor.bookingMode !== 'TOKEN_QUEUE'
    ) {
      throw tokenQueueResourceNotFound();
    }
    if (session.status !== 'OPEN') throw tokenQueueClosed();
    const localDate = session.localDate.toISOString().slice(0, 10);
    const effectiveSessions = await this.sessions.deriveWithClient(
      transaction,
      clinicId,
      session.doctorId,
      localDate,
    );
    if (
      !effectiveSessions.some(
        (effective) =>
          effective.startsAt.getTime() === session.startsAt.getTime() &&
          effective.endsAt.getTime() === session.endsAt.getTime(),
      )
    ) {
      throw tokenQueueCapacityUnavailable();
    }
    const capacity = await this.appointments.listValidatedCapacityInTransaction(
      transaction,
      clinicId,
      input.patientId,
      session.doctorId,
      input.serviceId,
      localDate,
    );
    const selected = capacity.find(
      (slot) =>
        slot.startAt.getTime() >= session.startsAt.getTime() &&
        slot.endAt.getTime() <= session.endsAt.getTime(),
    );
    if (selected === undefined) throw tokenQueueCapacityUnavailable();
    const appointmentInput = {
      doctorId: session.doctorId,
      patientId: input.patientId,
      serviceId: input.serviceId,
      startAt: selected.startAt.toISOString(),
    };
    const appointment =
      input.actor.actorType === 'PATIENT'
        ? await this.appointments.createValidatedAppointmentInTransaction(
            transaction,
            clinicId,
            {
              actor: { actorType: 'PATIENT' },
              bookingMode: 'TOKEN_QUEUE',
              input: appointmentInput,
              source: 'WHATSAPP_BOT',
            },
          )
        : await this.appointments.createValidatedAppointmentInTransaction(
            transaction,
            clinicId,
            {
              actor: {
                actorType: 'USER',
                actorUserId: input.actor.actorUserId,
              },
              bookingMode: 'TOKEN_QUEUE',
              input: appointmentInput,
              source:
                input.source === 'WHATSAPP_HUMAN' ? 'WHATSAPP_HUMAN' : 'ADMIN',
            },
          );
    const tokenNumber = session.nextTokenNumber;
    await transaction.tokenQueueSession.update({
      data: { nextTokenNumber: { increment: 1 } },
      where: { id: session.id },
    });
    const entry = await transaction.tokenQueueEntry.create({
      data: {
        appointmentId: appointment.id,
        clinicId,
        queueSessionId: session.id,
        tokenNumber,
      },
    });
    await this.reminders.syncForAppointment(
      transaction,
      clinicId,
      appointment.id,
    );
    await this.notifications.stageInTransaction(
      transaction,
      clinicId,
      appointment.id,
      input.actor.actorType === 'USER'
        ? { actorType: 'USER', actorUserId: input.actor.actorUserId }
        : { actorType: 'SYSTEM' },
    );
    await this.audit.record(transaction, {
      action: 'TOKEN_QUEUE_ALLOCATED',
      actorType: input.actor.actorType,
      ...(input.actor.actorType === 'USER'
        ? { actorUserId: input.actor.actorUserId }
        : {}),
      after: {
        appointmentId: appointment.id,
        status: entry.status,
        tokenNumber,
      },
      before: {},
      clinicId,
      entityId: entry.id,
      entityType: 'TOKEN_QUEUE_ENTRY',
      requestId: currentRequestId(),
    });
    return {
      appointmentId: appointment.id,
      endAt: selected.endAt,
      entry: this.entryResult(entry),
      startAt: selected.startAt,
    };
  }

  async rescheduleForPatientInTransaction(
    transaction: Prisma.TransactionClient,
    clinicId: string,
    patientId: string,
    appointmentId: string,
    targetQueueSessionId: string,
  ): Promise<void> {
    const existingEntry = await transaction.tokenQueueEntry.findFirst({
      where: {
        appointmentId,
        clinicId,
        status: 'WAITING',
      },
    });
    if (
      existingEntry === null ||
      existingEntry.queueSessionId === targetQueueSessionId
    ) {
      throw invalidTokenQueueTransition();
    }
    const [firstSessionId, secondSessionId] = [
      existingEntry.queueSessionId,
      targetQueueSessionId,
    ].sort();
    if (firstSessionId === undefined || secondSessionId === undefined) {
      throw tokenQueueResourceNotFound();
    }
    await transaction.$queryRaw`
      SELECT "id" FROM "token_queue_sessions"
      WHERE "clinic_id" = ${clinicId}::uuid
        AND "id" IN (${firstSessionId}::uuid, ${secondSessionId}::uuid)
      ORDER BY "id" FOR UPDATE
    `;
    await transaction.$queryRaw`
      SELECT "id" FROM "appointments"
      WHERE "clinic_id" = ${clinicId}::uuid
        AND "id" = ${appointmentId}::uuid
      FOR UPDATE
    `;
    const lockedEntry = await transaction.tokenQueueEntry.findFirst({
      where: {
        appointmentId,
        clinicId,
        queueSessionId: existingEntry.queueSessionId,
        status: 'WAITING',
      },
    });
    if (lockedEntry === null) throw invalidTokenQueueTransition();
    const appointment = await transaction.appointment.findFirst({
      where: {
        bookingMode: 'TOKEN_QUEUE',
        clinicId,
        id: appointmentId,
        patientId,
        status: { in: ['HELD', 'CONFIRMED'] },
      },
    });
    const targetSession = await transaction.tokenQueueSession.findFirst({
      include: { doctor: { select: { bookingMode: true, isActive: true } } },
      where: { clinicId, id: targetQueueSessionId },
    });
    if (appointment === null) throw tokenQueueCapacityUnavailable();
    if (
      targetSession?.doctorId !== appointment.doctorId ||
      targetSession.status !== 'OPEN' ||
      targetSession.endsAt <= new Date() ||
      !targetSession.doctor.isActive ||
      targetSession.doctor.bookingMode !== 'TOKEN_QUEUE'
    ) {
      throw tokenQueueCapacityUnavailable();
    }
    const localDate = targetSession.localDate.toISOString().slice(0, 10);
    const effectiveSessions = await this.sessions.deriveWithClient(
      transaction,
      clinicId,
      appointment.doctorId,
      localDate,
    );
    if (
      !effectiveSessions.some(
        (session) =>
          session.startsAt.getTime() === targetSession.startsAt.getTime() &&
          session.endsAt.getTime() === targetSession.endsAt.getTime(),
      )
    ) {
      throw tokenQueueCapacityUnavailable();
    }
    const capacity = await this.appointments.listValidatedCapacityInTransaction(
      transaction,
      clinicId,
      patientId,
      appointment.doctorId,
      appointment.serviceId ?? undefined,
      localDate,
      appointmentId,
    );
    const selected = capacity.find(
      (slot) =>
        slot.startAt >= targetSession.startsAt &&
        slot.endAt <= targetSession.endsAt,
    );
    if (selected === undefined) throw tokenQueueCapacityUnavailable();
    const newTokenNumber = targetSession.nextTokenNumber;
    await transaction.tokenQueueSession.update({
      data: { nextTokenNumber: { increment: 1 } },
      where: { id: targetSession.id },
    });
    await transaction.appointment.update({
      data: {
        endAt: selected.endAt,
        startAt: selected.startAt,
        timezone: targetSession.timezone,
      },
      where: { id: appointment.id },
    });
    const movedEntry = await transaction.tokenQueueEntry.update({
      data: {
        calledAt: null,
        completedAt: null,
        queueSessionId: targetSession.id,
        status: 'WAITING',
        tokenNumber: newTokenNumber,
      },
      where: { id: lockedEntry.id },
    });
    await transaction.appointmentEvent.create({
      data: {
        actorType: 'PATIENT',
        appointmentId,
        clinicId,
        eventType: 'APPOINTMENT_RESCHEDULED',
        metadataJson: {
          fromEndAt: appointment.endAt.toISOString(),
          fromQueueSessionId: lockedEntry.queueSessionId,
          fromStartAt: appointment.startAt.toISOString(),
          fromTokenNumber: lockedEntry.tokenNumber,
          toEndAt: selected.endAt.toISOString(),
          toQueueSessionId: targetSession.id,
          toStartAt: selected.startAt.toISOString(),
          toTokenNumber: newTokenNumber,
        },
      },
    });
    await this.reminders.syncForAppointment(
      transaction,
      clinicId,
      appointmentId,
    );
    await this.audit.record(transaction, {
      action: 'APPOINTMENT_RESCHEDULED',
      actorType: 'PATIENT',
      after: {
        endAt: selected.endAt.toISOString(),
        queueSessionId: targetSession.id,
        startAt: selected.startAt.toISOString(),
        tokenNumber: movedEntry.tokenNumber,
      },
      before: {
        endAt: appointment.endAt.toISOString(),
        queueSessionId: lockedEntry.queueSessionId,
        startAt: appointment.startAt.toISOString(),
        tokenNumber: lockedEntry.tokenNumber,
      },
      clinicId,
      entityId: appointmentId,
      entityType: 'APPOINTMENT',
      requestId: currentRequestId(),
    });
  }

  callFirst(
    clinicId: string,
    queueSessionId: string,
    actorUserId: string,
    expectedDoctorId?: string,
  ): Promise<TokenQueueEntryResult | null> {
    return this.database.client.$transaction(async (transaction) => {
      const session = await this.requireOpenLockedSession(
        transaction,
        clinicId,
        queueSessionId,
        expectedDoctorId,
      );
      const current = await transaction.tokenQueueEntry.findFirst({
        where: { clinicId, queueSessionId, status: 'CURRENT' },
      });
      if (current !== null) return this.entryResult(current);
      const waiting = await this.firstWaiting(
        transaction,
        clinicId,
        queueSessionId,
      );
      if (waiting === null) return null;
      const called = await this.markCurrent(
        transaction,
        clinicId,
        waiting,
        actorUserId,
      );
      await this.auditSessionAction(
        transaction,
        clinicId,
        session.id,
        actorUserId,
        'TOKEN_QUEUE_CALLED_FIRST',
        { currentEntryId: called.id, tokenNumber: called.tokenNumber },
      );
      return this.entryResult(called);
    });
  }

  completeAndNext(
    clinicId: string,
    queueSessionId: string,
    expectedCurrentEntryId: string,
    actorUserId: string,
    expectedDoctorId?: string,
  ): Promise<TokenQueueAdvanceResult> {
    return this.finishAndNext(
      clinicId,
      queueSessionId,
      expectedCurrentEntryId,
      actorUserId,
      'COMPLETED',
      expectedDoctorId,
    );
  }

  noShowAndNext(
    clinicId: string,
    queueSessionId: string,
    expectedCurrentEntryId: string,
    actorUserId: string,
    expectedDoctorId?: string,
  ): Promise<TokenQueueAdvanceResult> {
    return this.finishAndNext(
      clinicId,
      queueSessionId,
      expectedCurrentEntryId,
      actorUserId,
      'NO_SHOW',
      expectedDoctorId,
    );
  }

  closeSession(
    clinicId: string,
    queueSessionId: string,
    actorUserId: string,
    expectedDoctorId?: string,
  ) {
    return this.database.client.$transaction(async (transaction) => {
      const session = await this.requireOpenLockedSession(
        transaction,
        clinicId,
        queueSessionId,
        expectedDoctorId,
      );
      const active = await transaction.tokenQueueEntry.count({
        where: {
          clinicId,
          queueSessionId,
          status: { in: ['WAITING', 'CURRENT'] },
        },
      });
      if (active > 0) throw tokenQueueHasActiveEntries();
      const closed = await transaction.tokenQueueSession.update({
        data: { closedAt: new Date(), status: 'CLOSED' },
        where: { id: session.id },
      });
      await this.auditSessionAction(
        transaction,
        clinicId,
        session.id,
        actorUserId,
        'TOKEN_QUEUE_SESSION_CLOSED',
        { status: closed.status },
      );
      return closed;
    });
  }

  async closeSessionForStaff(
    clinicId: string,
    queueSessionId: string,
    actorUserId: string,
    expectedDoctorId?: string,
  ): Promise<TokenQueueSession> {
    const session = await this.closeSession(
      clinicId,
      queueSessionId,
      actorUserId,
      expectedDoctorId,
    );
    return this.sessionResult(session);
  }

  private async finishAndNext(
    clinicId: string,
    queueSessionId: string,
    expectedCurrentEntryId: string,
    actorUserId: string,
    target: 'COMPLETED' | 'NO_SHOW',
    expectedDoctorId?: string,
  ): Promise<TokenQueueAdvanceResult> {
    return this.database.client.$transaction(
      async (transaction) => {
        await this.requireOpenLockedSession(
          transaction,
          clinicId,
          queueSessionId,
          expectedDoctorId,
        );
        const current = await transaction.tokenQueueEntry.findFirst({
          where: { clinicId, queueSessionId, status: 'CURRENT' },
        });
        if (current?.id !== expectedCurrentEntryId) {
          throw tokenQueueCurrentChanged();
        }
        if (!canTransitionTokenQueueEntry(current.status, target)) {
          throw invalidTokenQueueTransition();
        }
        await this.appointments.transitionValidatedAppointmentInTransaction(
          transaction,
          clinicId,
          current.appointmentId,
          target,
          { actorType: 'USER', actorUserId },
          { allowTokenQueueTransition: true },
        );
        const finished = await transaction.tokenQueueEntry.update({
          data: { completedAt: new Date(), status: target },
          where: { id: current.id },
        });
        const waiting = await this.firstWaiting(
          transaction,
          clinicId,
          queueSessionId,
        );
        const next =
          waiting === null
            ? null
            : await this.markCurrent(
                transaction,
                clinicId,
                waiting,
                actorUserId,
              );
        await this.auditSessionAction(
          transaction,
          clinicId,
          queueSessionId,
          actorUserId,
          `TOKEN_QUEUE_${target}_AND_NEXT`,
          {
            finishedEntryId: finished.id,
            nextEntryId: next?.id ?? null,
          },
        );
        return {
          current: next === null ? null : this.entryResult(next),
          finished: this.entryResult(finished),
        };
      },
      { maxWait: 20_000, timeout: 20_000 },
    );
  }

  private async markCurrent(
    transaction: Prisma.TransactionClient,
    clinicId: string,
    entry: TokenQueueEntryResult,
    actorUserId: string,
  ) {
    if (!canTransitionTokenQueueEntry(entry.status, 'CURRENT')) {
      throw invalidTokenQueueTransition();
    }
    const called = await transaction.tokenQueueEntry.update({
      data: { calledAt: new Date(), status: 'CURRENT' },
      where: { id: entry.id },
    });
    await transaction.appointmentEvent.create({
      data: {
        actorType: 'USER',
        actorUserId,
        appointmentId: entry.appointmentId,
        clinicId,
        eventType: 'TOKEN_QUEUE_CALLED',
        metadataJson: { tokenNumber: entry.tokenNumber },
      },
    });
    return called;
  }

  private firstWaiting(
    transaction: Prisma.TransactionClient,
    clinicId: string,
    queueSessionId: string,
  ) {
    return transaction.tokenQueueEntry.findFirst({
      orderBy: [{ tokenNumber: 'asc' }, { id: 'asc' }],
      where: { clinicId, queueSessionId, status: 'WAITING' },
    });
  }

  private async requireOpenLockedSession(
    transaction: Prisma.TransactionClient,
    clinicId: string,
    queueSessionId: string,
    expectedDoctorId?: string,
  ) {
    await this.lockSession(transaction, clinicId, queueSessionId);
    const session = await transaction.tokenQueueSession.findFirst({
      where: {
        clinicId,
        id: queueSessionId,
        ...(expectedDoctorId === undefined
          ? {}
          : { doctorId: expectedDoctorId }),
      },
    });
    if (session === null) throw tokenQueueResourceNotFound();
    if (session.status !== 'OPEN') throw tokenQueueClosed();
    return session;
  }

  private async lockSession(
    transaction: Prisma.TransactionClient,
    clinicId: string,
    queueSessionId: string,
  ): Promise<void> {
    await transaction.$queryRaw`
      SELECT "id"
      FROM "token_queue_sessions"
      WHERE "clinic_id" = ${clinicId}::uuid
        AND "id" = ${queueSessionId}::uuid
      FOR UPDATE
    `;
  }

  private auditSessionAction(
    transaction: Prisma.TransactionClient,
    clinicId: string,
    queueSessionId: string,
    actorUserId: string,
    action: string,
    after: Prisma.InputJsonObject,
  ): Promise<void> {
    return this.audit.record(transaction, {
      action,
      actorType: 'USER',
      actorUserId,
      after,
      before: {},
      clinicId,
      entityId: queueSessionId,
      entityType: 'TOKEN_QUEUE_SESSION',
      requestId: currentRequestId(),
    });
  }

  private entryResult(entry: TokenQueueEntryResult): TokenQueueEntryResult {
    return {
      appointmentId: entry.appointmentId,
      calledAt: entry.calledAt,
      completedAt: entry.completedAt,
      id: entry.id,
      queueSessionId: entry.queueSessionId,
      status: entry.status,
      tokenNumber: entry.tokenNumber,
    };
  }

  private serializeEntry(entry: TokenQueueEntryResult): TokenQueueEntry {
    return {
      appointmentId: entry.appointmentId,
      calledAt: entry.calledAt?.toISOString() ?? null,
      completedAt: entry.completedAt?.toISOString() ?? null,
      id: entry.id,
      queueSessionId: entry.queueSessionId,
      status: entry.status,
      tokenNumber: entry.tokenNumber,
    };
  }

  private sessionResult(session: {
    closedAt: Date | null;
    doctorId: string;
    endsAt: Date;
    id: string;
    localDate: Date;
    nextTokenNumber: number;
    startsAt: Date;
    status: 'OPEN' | 'CLOSED';
    timezone: string;
  }): TokenQueueSession {
    return {
      closedAt: session.closedAt?.toISOString() ?? null,
      doctorId: session.doctorId,
      endsAt: session.endsAt.toISOString(),
      id: session.id,
      localDate: session.localDate.toISOString().slice(0, 10),
      nextTokenNumber: session.nextTokenNumber,
      startsAt: session.startsAt.toISOString(),
      status: session.status,
      timezone: session.timezone,
    };
  }

  async materializeSessionsInTransaction(
    transaction: Prisma.TransactionClient,
    clinicId: string,
    doctorId: string,
    localDate: string,
  ) {
    const derived = await this.sessions.deriveWithClient(
      transaction,
      clinicId,
      doctorId,
      localDate,
    );
    const records = [];
    for (const session of derived) {
      records.push(
        await transaction.tokenQueueSession.upsert({
          create: {
            clinicId,
            doctorId,
            endsAt: session.endsAt,
            localDate: new Date(`${localDate}T00:00:00.000Z`),
            startsAt: session.startsAt,
            timezone: session.timezone,
          },
          update: {},
          where: {
            clinicId_doctorId_startsAt_endsAt: {
              clinicId,
              doctorId,
              endsAt: session.endsAt,
              startsAt: session.startsAt,
            },
          },
        }),
      );
    }
    return records;
  }

  private parse<T>(
    result:
      | { success: true; data: T }
      | { success: false; error: { issues: readonly unknown[] } },
  ): T {
    if (result.success) return result.data;
    throw invalidTokenQueueInput();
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
