import { randomBytes } from 'node:crypto';

import { Injectable } from '@nestjs/common';
import { DateTime } from 'luxon';

import type {
  Appointment,
  AppointmentStatus,
  CreateAppointment,
  RescheduleAppointment,
} from '@clinic/contracts';
import type { Prisma } from '@clinic/database';

import { AuditService } from '../audit/audit.service.js';
import {
  EffectiveBookingPolicyService,
  type EffectiveClinicBookingSettings,
} from '../booking-rules/effective-booking-policy.service.js';
import { currentRequestId } from '../common/request-context.js';
import { ReminderPolicyService } from '../reminders/reminder-policy.service.js';
import { AppointmentNotificationStager } from '../patient-portal/appointment-notification-stager.service.js';
import {
  canRescheduleAppointment,
  canTransitionAppointment,
} from './appointment-state-machine.js';
import {
  appointmentNotFound,
  appointmentResourceNotFound,
  appointmentSelfServiceWindowClosed,
  bookingTermsChanged,
  invalidAppointmentInput,
  invalidAppointmentTransition,
  slotUnavailable,
  tokenQueueActionRequired,
} from './appointment.errors.js';
import {
  appointmentSnapshot,
  loadAppointment,
  serializeAppointment,
  type AppointmentRecord,
} from './appointment-record.js';

export interface ExpectedBookingTerms {
  currency: string;
  durationMinutes: number;
  feeMinor: number;
}

export interface AppointmentCapacitySlot {
  currency: string;
  endAt: Date;
  feeMinor: number;
  startAt: Date;
  timezone: string;
}

export type AppointmentMutationActor =
  | { actorType: 'PATIENT'; patientId: string }
  | { actorType: 'USER'; actorUserId: string };

export type ValidatedAppointmentCreation =
  | {
      actor: { actorType: 'PATIENT' };
      bookingMode?: 'TIME_SLOT' | 'TOKEN_QUEUE';
      expectedTerms?: ExpectedBookingTerms;
      input: CreateAppointment;
      source: 'WHATSAPP_BOT';
    }
  | {
      actor: { actorType: 'USER'; actorUserId: string };
      bookingMode?: 'TIME_SLOT' | 'TOKEN_QUEUE';
      expectedTerms?: ExpectedBookingTerms;
      input: CreateAppointment;
      source: 'ADMIN' | 'WHATSAPP_HUMAN';
    };

/**
 * The transaction-aware scheduling core. Callers own the transaction and must
 * validate transport input before entering it. All slot checks are repeated
 * under the doctor/day advisory lock immediately before persistence.
 */
@Injectable()
export class AppointmentTransactionService {
  constructor(
    private readonly audit: AuditService,
    private readonly bookingPolicy: EffectiveBookingPolicyService,
    private readonly reminders: ReminderPolicyService,
    private readonly notifications: AppointmentNotificationStager,
  ) {}

  async createValidatedAppointmentInTransaction(
    transaction: Prisma.TransactionClient,
    clinicId: string,
    request: ValidatedAppointmentCreation,
  ): Promise<Appointment> {
    const bookingReference = this.bookingReference();
    const bookingMode = request.bookingMode ?? 'TIME_SLOT';
    await this.requireDoctorBookingMode(
      transaction,
      clinicId,
      request.input.doctorId,
      bookingMode,
    );
    const slot = await this.validateTimeSlot(
      transaction,
      clinicId,
      request.input.patientId,
      request.input.doctorId,
      request.input.serviceId,
      new Date(request.input.startAt),
      undefined,
      request.expectedTerms,
    );
    const actorUserId =
      request.actor.actorType === 'USER' ? request.actor.actorUserId : null;
    const created = await transaction.appointment.create({
      data: {
        bookingReference,
        bookingMode,
        clinicId,
        createdByUserId: actorUserId,
        currency: slot.currency,
        doctorId: request.input.doctorId,
        endAt: slot.endAt,
        feeMinor: slot.feeMinor,
        patientId: request.input.patientId,
        serviceId: request.input.serviceId,
        source: request.source,
        startAt: slot.startAt,
        status: 'CONFIRMED',
        timezone: slot.timezone,
      },
    });
    await transaction.appointmentEvent.create({
      data: {
        actorType: request.actor.actorType,
        actorUserId,
        appointmentId: created.id,
        clinicId,
        eventType: 'APPOINTMENT_CREATED',
        metadataJson: { bookingReference, source: request.source },
      },
    });
    await this.reminders.syncForAppointment(transaction, clinicId, created.id);
    if (bookingMode === 'TIME_SLOT') {
      await this.notifications.stageInTransaction(
        transaction,
        clinicId,
        created.id,
        request.actor.actorType === 'USER'
          ? { actorType: 'USER', actorUserId: request.actor.actorUserId }
          : { actorType: 'SYSTEM' },
      );
    }
    const result = await this.requireAppointment(
      transaction,
      clinicId,
      created.id,
    );
    const serialized = serializeAppointment(result);
    await this.audit.record(transaction, {
      action: 'APPOINTMENT_CREATED',
      actorType: request.actor.actorType,
      ...(actorUserId === null ? {} : { actorUserId }),
      after: appointmentSnapshot(serialized),
      before: {},
      clinicId,
      entityId: created.id,
      entityType: 'APPOINTMENT',
      requestId: currentRequestId(),
    });
    return serialized;
  }

  async transitionValidatedAppointmentInTransaction(
    transaction: Prisma.TransactionClient,
    clinicId: string,
    appointmentId: string,
    target: Extract<AppointmentStatus, 'CONFIRMED' | 'COMPLETED' | 'NO_SHOW'>,
    actor: Extract<AppointmentMutationActor, { actorType: 'USER' }>,
    options: {
      allowTokenQueueTransition?: boolean;
      expectedDoctorId?: string;
    } = {},
  ): Promise<Appointment> {
    await this.lockAppointment(transaction, clinicId, appointmentId);
    const before = await this.requireAppointment(
      transaction,
      clinicId,
      appointmentId,
    );
    if (
      options.expectedDoctorId !== undefined &&
      before.doctorId !== options.expectedDoctorId
    ) {
      throw appointmentNotFound();
    }
    if (
      before.bookingMode === 'TOKEN_QUEUE' &&
      options.allowTokenQueueTransition !== true
    ) {
      throw tokenQueueActionRequired();
    }
    if (!canTransitionAppointment(before.status, target)) {
      throw invalidAppointmentTransition();
    }
    await transaction.appointment.update({
      data: { status: target },
      where: { id: appointmentId },
    });
    const action = `APPOINTMENT_${target}`;
    await transaction.appointmentEvent.create({
      data: {
        actorType: 'USER',
        actorUserId: actor.actorUserId,
        appointmentId,
        clinicId,
        eventType: action,
      },
    });
    await this.reminders.syncForAppointment(
      transaction,
      clinicId,
      appointmentId,
    );
    return this.finishMutation(transaction, clinicId, before, actor, action);
  }

  async listValidatedCapacityInTransaction(
    transaction: Prisma.TransactionClient,
    clinicId: string,
    patientId: string,
    doctorId: string,
    serviceId: string | undefined,
    localDate: string,
    excludingAppointmentId?: string,
  ): Promise<AppointmentCapacitySlot[]> {
    await transaction.$queryRaw`SELECT id FROM clinics WHERE id = ${clinicId}::uuid FOR SHARE`;
    const accessibleClinic = await transaction.clinic.findFirst({
      where: { id: clinicId, deletedAt: null, status: 'ACTIVE' },
      select: { id: true },
    });
    if (accessibleClinic === null) throw appointmentResourceNotFound();
    const clinic = await this.loadClinic(transaction, clinicId);
    const requestedDay = DateTime.fromISO(localDate, { zone: clinic.timezone });
    if (!requestedDay.isValid || requestedDay.toISODate() !== localDate) {
      throw invalidAppointmentInput();
    }
    await this.lockDoctorDay(transaction, doctorId, localDate);
    await transaction.$queryRaw`SELECT id FROM patients WHERE clinic_id = ${clinicId}::uuid AND id = ${patientId}::uuid FOR UPDATE`;
    const patient = await transaction.patient.findFirst({
      where: { clinicId, deletedAt: null, id: patientId, status: 'ACTIVE' },
    });
    const doctor = await this.bookingPolicy.resolveDoctor(transaction, clinic, {
      doctorId,
      ...(serviceId === undefined ? {} : { serviceId }),
    });
    if (patient === null || doctor?.isBookable !== true) {
      throw appointmentResourceNotFound();
    }
    const dayStart = this.localDay(localDate, clinic.timezone);
    const appointments = await transaction.appointment.findMany({
      select: { endAt: true, startAt: true, status: true },
      where: {
        clinicId,
        doctorId,
        endAt: { gt: dayStart.toJSDate() },
        startAt: { lt: dayStart.plus({ days: 1 }).toJSDate() },
        status: { in: ['HELD', 'CONFIRMED'] },
        ...(excludingAppointmentId === undefined
          ? {}
          : { id: { not: excludingAppointmentId } }),
      },
    });
    return this.bookingPolicy
      .generate(doctor, localDate, new Date(), appointments)
      .map((slot) => ({
        currency: doctor.terms.currency,
        endAt: slot.endAt,
        feeMinor: doctor.terms.feeMinor,
        startAt: slot.startAt,
        timezone: clinic.timezone,
      }));
  }

  async rescheduleValidatedAppointmentInTransaction(
    transaction: Prisma.TransactionClient,
    clinicId: string,
    appointmentId: string,
    input: RescheduleAppointment,
    actor: AppointmentMutationActor,
  ): Promise<Appointment> {
    await this.lockAppointment(transaction, clinicId, appointmentId);
    const before = await this.requireAppointment(
      transaction,
      clinicId,
      appointmentId,
    );
    this.assertPatientOwnership(before, actor);
    this.assertPatientSelfServiceWindow(before.startAt, actor);
    if (!canRescheduleAppointment(before.status)) {
      throw invalidAppointmentTransition();
    }
    if (before.bookingMode === 'TOKEN_QUEUE') throw tokenQueueActionRequired();
    await this.requireDoctorBookingMode(
      transaction,
      clinicId,
      before.doctor.id,
      before.bookingMode,
    );
    const slot = await this.validateTimeSlot(
      transaction,
      clinicId,
      before.patient.id,
      before.doctor.id,
      before.service?.id,
      new Date(input.startAt),
      appointmentId,
    );
    await transaction.appointment.update({
      data: { endAt: slot.endAt, startAt: slot.startAt },
      where: { id: appointmentId },
    });
    await transaction.appointmentEvent.create({
      data: {
        actorType: actor.actorType,
        actorUserId: actor.actorType === 'USER' ? actor.actorUserId : null,
        appointmentId,
        clinicId,
        eventType: 'APPOINTMENT_RESCHEDULED',
        metadataJson: {
          fromEndAt: before.endAt.toISOString(),
          fromStartAt: before.startAt.toISOString(),
          toEndAt: slot.endAt.toISOString(),
          toStartAt: slot.startAt.toISOString(),
        },
      },
    });
    await this.reminders.syncForAppointment(
      transaction,
      clinicId,
      appointmentId,
    );
    return this.finishMutation(transaction, clinicId, before, actor);
  }

  private async validateTimeSlot(
    transaction: Prisma.TransactionClient,
    clinicId: string,
    patientId: string,
    doctorId: string,
    serviceId: string | undefined,
    requestedStartAt: Date,
    excludingAppointmentId?: string,
    expectedTerms?: ExpectedBookingTerms,
  ): Promise<AppointmentCapacitySlot> {
    const clinic = await this.loadClinic(transaction, clinicId);
    const requestedStart = DateTime.fromJSDate(requestedStartAt, {
      zone: clinic.timezone,
    });
    const localDate = requestedStart.toISODate();
    if (!requestedStart.isValid || localDate === null) {
      throw invalidAppointmentInput();
    }
    const slots = await this.listValidatedCapacityInTransaction(
      transaction,
      clinicId,
      patientId,
      doctorId,
      serviceId,
      localDate,
      excludingAppointmentId,
    );
    const selected = slots.find(
      (slot) => slot.startAt.getTime() === requestedStartAt.getTime(),
    );
    if (selected === undefined) throw slotUnavailable();
    const durationMinutes = Math.round(
      (selected.endAt.getTime() - selected.startAt.getTime()) / 60_000,
    );
    if (
      expectedTerms !== undefined &&
      (selected.currency !== expectedTerms.currency ||
        selected.feeMinor !== expectedTerms.feeMinor ||
        durationMinutes !== expectedTerms.durationMinutes)
    ) {
      throw bookingTermsChanged();
    }
    return selected;
  }

  private async finishMutation(
    transaction: Prisma.TransactionClient,
    clinicId: string,
    before: AppointmentRecord,
    actor: AppointmentMutationActor,
    action = 'APPOINTMENT_RESCHEDULED',
  ): Promise<Appointment> {
    const updated = await this.requireAppointment(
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

  private async requireDoctorBookingMode(
    transaction: Prisma.TransactionClient,
    clinicId: string,
    doctorId: string,
    bookingMode: 'TIME_SLOT' | 'TOKEN_QUEUE',
  ): Promise<void> {
    await transaction.$queryRaw`
      SELECT "id"
      FROM "doctors"
      WHERE "clinic_id" = ${clinicId}::uuid
        AND "id" = ${doctorId}::uuid
        AND "is_active" = true
      FOR SHARE
    `;
    const doctor = await transaction.doctor.findFirst({
      select: { bookingMode: true },
      where: { clinicId, id: doctorId, isActive: true },
    });
    if (doctor === null) throw appointmentResourceNotFound();
    if (doctor.bookingMode !== bookingMode) {
      if (doctor.bookingMode === 'TOKEN_QUEUE')
        throw tokenQueueActionRequired();
      throw appointmentResourceNotFound();
    }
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

  private async requireAppointment(
    transaction: Prisma.TransactionClient,
    clinicId: string,
    appointmentId: string,
  ): Promise<AppointmentRecord> {
    const appointment = await loadAppointment(
      transaction,
      clinicId,
      appointmentId,
    );
    if (appointment === null) throw appointmentNotFound();
    return appointment;
  }

  private async loadClinic(
    transaction: Prisma.TransactionClient,
    clinicId: string,
  ): Promise<EffectiveClinicBookingSettings> {
    const clinic = await this.bookingPolicy.loadClinic(transaction, clinicId);
    if (clinic === null) throw appointmentResourceNotFound();
    return clinic;
  }

  private async lockDoctorDay(
    transaction: Prisma.TransactionClient,
    doctorId: string,
    localDate: string,
  ): Promise<void> {
    await transaction.$queryRaw`
      SELECT pg_advisory_xact_lock(
        hashtextextended(${`${doctorId}:${localDate}`}, 0)
      )::text AS locked
    `;
  }

  private async lockAppointment(
    transaction: Prisma.TransactionClient,
    clinicId: string,
    appointmentId: string,
  ): Promise<void> {
    await transaction.$queryRaw`
      SELECT "id"
      FROM "appointments"
      WHERE "clinic_id" = ${clinicId}::uuid AND "id" = ${appointmentId}::uuid
      FOR UPDATE
    `;
  }

  private bookingReference(): string {
    const date = DateTime.utc().toFormat('yyyyLLdd');
    return `APT-${date}-${randomBytes(5).toString('hex').toUpperCase()}`;
  }

  private localDay(value: string, timezone: string): DateTime {
    return DateTime.fromISO(value, { zone: timezone }).startOf('day');
  }
}
