import { randomUUID } from 'node:crypto';

import { HttpException } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { DateTime } from 'luxon';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { outboundMessageContentSchema } from '../src/whatsapp/outbound/outbound-message.types.js';
import { AppModule } from '../src/app.module.js';
import { createConversationContext } from '../src/automation/conversation-state.js';
import { ConversationAutomationService } from '../src/automation/conversation-automation.service.js';
import { InteractionPayloadCodec } from '../src/automation/interaction-payload.codec.js';
import { AppointmentsService } from '../src/appointments/appointments.service.js';
import { AppointmentTransactionService } from '../src/appointments/appointment-transaction.service.js';
import { DatabaseService } from '../src/database/database.service.js';

if (process.env.DATABASE_URL === undefined) {
  throw new Error('DATABASE_URL is required for booking integration tests.');
}
process.env.AUTH_SECRET = 'test-only-auth-secret-at-least-32-characters';
process.env.TOKEN_ENCRYPTION_KEY = Buffer.alloc(32, 17).toString('base64url');
process.env.TOKEN_ENCRYPTION_KEY_VERSION = '1';

describe('deterministic WhatsApp booking flow', () => {
  let appointments: AppointmentsService;
  let appointmentTransactions: AppointmentTransactionService;
  let automation: ConversationAutomationService;
  let codec: InteractionPayloadCodec;
  let database: DatabaseService;
  let clinicId: string;
  let conversationId: string;
  let doctorId: string;
  let otherClinicId: string;
  let otherServiceId: string;
  let patientId: string;
  let serviceId: string;
  const now = new Date();
  const currentUtcDayHasAvailability =
    DateTime.fromJSDate(now, { zone: 'UTC' }) <=
    DateTime.fromJSDate(now, { zone: 'UTC' })
      .startOf('day')
      .plus({ hours: 16, minutes: 30 });
  const unavailableCurrentDayOffset = currentUtcDayHasAvailability ? 0 : 1;

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();
    database = moduleRef.get(DatabaseService);
    appointments = moduleRef.get(AppointmentsService);
    appointmentTransactions = moduleRef.get(AppointmentTransactionService);
    automation = moduleRef.get(ConversationAutomationService);
    codec = moduleRef.get(InteractionPayloadCodec);
    const suffix = randomUUID();
    const records = await database.client.$transaction(async (transaction) => {
      const clinic = await transaction.clinic.create({
        data: {
          currency: 'USD',
          entitlementMode: 'LEGACY_FULL_ACCESS',
          defaultBookingHorizonDays: 30,
          defaultLeadTimeMinutes: 0,
          name: 'Booking Flow Clinic',
          slug: `booking-${suffix}`,
          timezone: 'UTC',
        },
      });
      const otherClinic = await transaction.clinic.create({
        data: {
          currency: 'USD',
          entitlementMode: 'LEGACY_FULL_ACCESS',
          name: 'Other Booking Clinic',
          slug: `booking-other-${suffix}`,
          timezone: 'UTC',
        },
      });
      const service = await transaction.service.create({
        data: {
          clinicId: clinic.id,
          currency: 'USD',
          durationMinutes: 30,
          feeMinor: 7500,
          name: 'Initial Consultation',
        },
      });
      const otherService = await transaction.service.create({
        data: {
          clinicId: otherClinic.id,
          currency: 'USD',
          durationMinutes: 30,
          name: 'Other Tenant Service',
        },
      });
      const doctor = await transaction.doctor.create({
        data: {
          clinicId: clinic.id,
          consultationFeeMinor: 7500,
          currency: 'USD',
          defaultSlotDurationMinutes: 30,
          leadTimeMinutes: 0,
          name: 'Dr. Booking',
          scheduleMode: 'CUSTOM',
        },
      });
      await transaction.doctorService.create({
        data: {
          clinicId: clinic.id,
          doctorId: doctor.id,
          serviceId: service.id,
        },
      });
      await transaction.doctorWeeklySchedule.createMany({
        data: Array.from({ length: 7 }, (_, weekday) => ({
          clinicId: clinic.id,
          doctorId: doctor.id,
          endLocalTime: new Date('1970-01-01T17:00:00.000Z'),
          startLocalTime: new Date('1970-01-01T09:00:00.000Z'),
          weekday,
        })),
      });
      const patient = await transaction.patient.create({
        data: { clinicId: clinic.id, whatsappE164: '+14155550901' },
      });
      const conversation = await transaction.conversation.create({
        data: {
          botContextJson: createConversationContext(now),
          botState: 'ROOT_MENU',
          clinicId: clinic.id,
          lastInboundAt: now,
          patientId: patient.id,
          whatsappPhoneNumberId: '900000000001',
        },
      });
      return {
        clinic,
        conversation,
        doctor,
        otherClinic,
        otherService,
        patient,
        service,
      };
    });
    clinicId = records.clinic.id;
    otherClinicId = records.otherClinic.id;
    conversationId = records.conversation.id;
    doctorId = records.doctor.id;
    otherServiceId = records.otherService.id;
    patientId = records.patient.id;
    serviceId = records.service.id;
  });

  afterAll(async () => {
    await database.client.auditLog.deleteMany({
      where: { clinicId: { in: [clinicId, otherClinicId] } },
    });
    await database.client.appointment.deleteMany({ where: { clinicId } });
    await database.client.clinic.deleteMany({
      where: { id: { in: [clinicId, otherClinicId] } },
    });
    await database.client.$disconnect();
  });

  it('revalidates tenant IDs, recovers from a stale slot, and creates once', async () => {
    const servicePrompt = await advance({
      text: 'Book Appointment',
      type: 'TEXT',
    });
    expect((await state()).botState).toBe('BOOK_SERVICE');
    expect(listRows(servicePrompt)[0]?.description).toBe(
      'Price and details shown before confirmation',
    );

    const crossTenantToken = codec.encode({
      action: 'book:service',
      clinicId,
      conversationId,
      entityId: otherServiceId,
      expiresAt: new Date(now.getTime() + 30 * 60_000),
    });
    const rejected = await advance({
      id: crossTenantToken,
      title: 'Other Tenant Service',
      type: 'LIST_REPLY',
    });
    expect((await state()).botState).toBe('BOOK_SERVICE');
    expect(interactive(rejected).body).toContain('no longer available');

    const selectedService = rowByEntity(servicePrompt, serviceId);
    const doctorPrompt = await advance({
      id: selectedService.id,
      title: selectedService.title,
      type: 'LIST_REPLY',
    });
    expect((await state()).botState).toBe('BOOK_DOCTOR');

    const selectedDoctor = rowByEntity(doctorPrompt, doctorId);
    const datePrompt = await advance({
      id: selectedDoctor.id,
      title: selectedDoctor.title,
      type: 'LIST_REPLY',
    });
    const dateRows = listRows(datePrompt);
    expect(dateRows).toHaveLength(10);
    const moreDates = rowByAction(datePrompt, 'book:date:page');
    const laterDates = await advance({
      id: moreDates.id,
      title: moreDates.title,
      type: 'LIST_REPLY',
    });
    const laterDate = listRows(laterDates)[0];
    if (laterDate === undefined)
      throw new Error('Expected a booking date beyond the first page.');
    const slotPrompt = await advance({
      id: laterDate.id,
      title: laterDate.title,
      type: 'LIST_REPLY',
    });
    expect((await state()).botState).toBe('BOOK_SLOT');

    const firstSlot = listRows(slotPrompt)[0];
    if (firstSlot === undefined) throw new Error('Expected an available slot.');
    const confirmPrompt = await advance({
      id: firstSlot.id,
      title: firstSlot.title,
      type: 'LIST_REPLY',
    });
    expect((await state()).botState).toBe('BOOK_CONFIRM');
    const selectedStart = bookingContext(await state()).bookingDraft.slotStart;
    if (selectedStart === null) throw new Error('Expected a selected slot.');

    const competingPatient = await database.client.patient.create({
      data: { clinicId, whatsappE164: '+14155550902' },
    });
    await appointments.createForPatient(clinicId, {
      doctorId,
      patientId: competingPatient.id,
      serviceId,
      startAt: selectedStart,
    });

    const confirmButton = buttons(confirmPrompt)[0];
    if (confirmButton === undefined) throw new Error('Expected confirmation.');
    const replacementSlots = await advance({
      id: confirmButton.id,
      title: confirmButton.title,
      type: 'BUTTON_REPLY',
    });
    expect(interactive(replacementSlots).body).toContain('just booked');
    expect((await state()).botState).toBe('BOOK_SLOT');
    expect(
      await database.client.appointment.count({
        where: { clinicId, patientId },
      }),
    ).toBe(0);

    const replacement = listRows(replacementSlots)[0];
    if (replacement === undefined)
      throw new Error('Expected a replacement slot.');
    const finalPrompt = await advance({
      id: replacement.id,
      title: replacement.title,
      type: 'LIST_REPLY',
    });
    const finalButton = buttons(finalPrompt)[0];
    if (finalButton === undefined)
      throw new Error('Expected final confirmation.');
    const confirmation = await advance({
      id: finalButton.id,
      title: finalButton.title,
      type: 'BUTTON_REPLY',
    });

    expect(confirmation).toMatchObject({
      deliveryMode: 'TEXT',
      type: 'APPOINTMENT_CONFIRMATION',
    });
    expect((await state()).botState).toBe('ROOT_MENU');
    const appointment = await database.client.appointment.findFirstOrThrow({
      include: { events: true },
      where: { clinicId, patientId },
    });
    expect(appointment).toMatchObject({
      createdByUserId: null,
      source: 'WHATSAPP_BOT',
      status: 'CONFIRMED',
    });
    expect(appointment.events[0]).toMatchObject({
      actorType: 'PATIENT',
      actorUserId: null,
      eventType: 'APPOINTMENT_CREATED',
    });
    const notification =
      await database.client.appointmentNotification.findFirstOrThrow({
        where: { appointmentId: appointment.id, clinicId },
      });
    expect(confirmation).toMatchObject({ notificationId: notification.id });
  });

  it('enforces patient ownership and atomically reschedules then cancels', async () => {
    const ownAppointment = await database.client.appointment.findFirstOrThrow({
      where: { clinicId, patientId },
    });
    const anotherPatientsAppointment =
      await database.client.appointment.findFirstOrThrow({
        where: { clinicId, patientId: { not: patientId } },
      });
    let ownershipError: unknown;
    try {
      await database.client.$transaction((transaction) =>
        appointments.cancelForPatientInTransaction(
          transaction,
          clinicId,
          patientId,
          anotherPatientsAppointment.id,
          {},
        ),
      );
    } catch (error: unknown) {
      ownershipError = error;
    }
    expect(ownershipError).toBeInstanceOf(HttpException);
    if (!(ownershipError instanceof HttpException)) {
      throw new Error('Expected a patient-ownership error.');
    }
    expect(ownershipError.getResponse()).toMatchObject({
      code: 'APPOINTMENT_NOT_FOUND',
    });
    const appointmentPrompt = await advance({
      text: 'My Appointment',
      type: 'TEXT',
    });
    expect((await state()).botState).toBe('MY_APPOINTMENTS');

    const forgedOwnershipToken = codec.encode({
      action: 'apt:select',
      clinicId,
      conversationId,
      entityId: anotherPatientsAppointment.id,
      expiresAt: new Date(now.getTime() + 30 * 60_000),
    });
    const rejected = await advance({
      id: forgedOwnershipToken,
      title: 'Another appointment',
      type: 'LIST_REPLY',
    });
    expect(interactive(rejected).body).toContain('no longer available');
    expect((await state()).botState).toBe('MY_APPOINTMENTS');

    const ownRow = rowByEntity(appointmentPrompt, ownAppointment.id);
    const actionPrompt = await advance({
      id: ownRow.id,
      title: ownRow.title,
      type: 'LIST_REPLY',
    });
    const reschedule = buttonByAction(actionPrompt, 'apt:reschedule');
    const dates = await advance({
      id: reschedule.id,
      title: reschedule.title,
      type: 'BUTTON_REPLY',
    });
    expect((await state()).botState).toBe('RESCHEDULE_DATE');
    expect(listRows(dates)).toHaveLength(10);
    const moreDates = rowByAction(dates, 'apt:date:page');
    const laterDates = await advance({
      id: moreDates.id,
      title: moreDates.title,
      type: 'LIST_REPLY',
    });
    const targetDate = listRows(laterDates)[1];
    if (targetDate === undefined)
      throw new Error('Expected a reschedule date.');
    const availableSlots = await advance({
      id: targetDate.id,
      title: targetDate.title,
      type: 'LIST_REPLY',
    });
    const targetSlot = listRows(availableSlots)[0];
    if (targetSlot === undefined)
      throw new Error('Expected a reschedule slot.');
    const rescheduleConfirmation = await advance({
      id: targetSlot.id,
      title: targetSlot.title,
      type: 'LIST_REPLY',
    });
    const selectedStart = bookingContext(await state()).bookingDraft.slotStart;
    if (selectedStart === null) throw new Error('Expected a reschedule slot.');

    const competingPatient = await database.client.patient.create({
      data: { clinicId, whatsappE164: '+14155550903' },
    });
    await appointments.createForPatient(clinicId, {
      doctorId,
      patientId: competingPatient.id,
      serviceId,
      startAt: selectedStart,
    });
    const rescheduleConfirm = buttonByAction(
      rescheduleConfirmation,
      'apt:reschedule:confirm',
    );
    const replacements = await advance({
      id: rescheduleConfirm.id,
      title: rescheduleConfirm.title,
      type: 'BUTTON_REPLY',
    });
    expect(interactive(replacements).body).toContain('just booked');
    expect((await state()).botState).toBe('RESCHEDULE_SLOT');

    const replacement = listRows(replacements)[0];
    if (replacement === undefined) throw new Error('Expected a replacement.');
    const finalReschedulePrompt = await advance({
      id: replacement.id,
      title: replacement.title,
      type: 'LIST_REPLY',
    });
    const finalReschedule = buttonByAction(
      finalReschedulePrompt,
      'apt:reschedule:confirm',
    );
    const rescheduled = await advance({
      id: finalReschedule.id,
      title: finalReschedule.title,
      type: 'BUTTON_REPLY',
    });
    expect(rescheduled.type === 'TEXT' ? rescheduled.text : '').toContain(
      'has been rescheduled',
    );
    const afterReschedule = await database.client.appointment.findUniqueOrThrow(
      {
        include: { events: { orderBy: { createdAt: 'asc' } } },
        where: { id: ownAppointment.id },
      },
    );
    expect(afterReschedule.startAt.toISOString()).not.toBe(
      ownAppointment.startAt.toISOString(),
    );
    expect(afterReschedule.events.at(-1)).toMatchObject({
      actorType: 'PATIENT',
      eventType: 'APPOINTMENT_RESCHEDULED',
    });

    const refreshedAppointments = await advance({
      text: 'My Appointment',
      type: 'TEXT',
    });
    const refreshedOwn = rowByEntity(refreshedAppointments, ownAppointment.id);
    const refreshedActions = await advance({
      id: refreshedOwn.id,
      title: refreshedOwn.title,
      type: 'LIST_REPLY',
    });
    const cancel = buttonByAction(refreshedActions, 'apt:cancel');
    const cancelPrompt = await advance({
      id: cancel.id,
      title: cancel.title,
      type: 'BUTTON_REPLY',
    });
    const cancelConfirm = buttonByAction(cancelPrompt, 'apt:cancel:confirm');
    const cancelled = await advance({
      id: cancelConfirm.id,
      title: cancelConfirm.title,
      type: 'BUTTON_REPLY',
    });
    expect(cancelled.type === 'TEXT' ? cancelled.text : '').toContain(
      'has been cancelled',
    );
    const afterCancel = await database.client.appointment.findUniqueOrThrow({
      include: { events: { orderBy: { createdAt: 'asc' } } },
      where: { id: ownAppointment.id },
    });
    expect(afterCancel).toMatchObject({
      cancellationReason: 'Cancelled by patient via WhatsApp',
      status: 'CANCELLED',
    });
    expect(
      afterCancel.events.some(
        (event) =>
          event.actorType === 'PATIENT' &&
          event.eventType === 'APPOINTMENT_CANCELLED',
      ),
    ).toBe(true);
  });

  it('enforces the patient future-time boundary inside the locked mutation', async () => {
    const startAt = new Date(Date.now() - 60_000);
    const appointment = await database.client.appointment.create({
      data: {
        bookingReference: `PAST-${randomUUID()}`,
        clinicId,
        currency: 'USD',
        doctorId,
        endAt: new Date(startAt.getTime() + 30 * 60_000),
        feeMinor: 7500,
        patientId,
        serviceId,
        source: 'WHATSAPP_BOT',
        startAt,
        status: 'CONFIRMED',
        timezone: 'UTC',
      },
    });
    try {
      let received: unknown;
      try {
        await database.client.$transaction((transaction) =>
          appointments.cancelForPatientInTransaction(
            transaction,
            clinicId,
            patientId,
            appointment.id,
            {},
          ),
        );
      } catch (error: unknown) {
        received = error;
      }
      expect(received).toBeInstanceOf(HttpException);
      if (!(received instanceof HttpException)) {
        throw new Error('Expected a patient self-service boundary error.');
      }
      expect(received.getResponse()).toMatchObject({
        code: 'APPOINTMENT_SELF_SERVICE_WINDOW_CLOSED',
      });
      expect(
        await database.client.appointment.findUniqueOrThrow({
          where: { id: appointment.id },
        }),
      ).toMatchObject({ status: 'CONFIRMED' });
    } finally {
      await database.client.appointment.delete({
        where: { id: appointment.id },
      });
    }
  });

  it('shows the persisted doctor fee fallback in the WhatsApp confirmation prompt', async () => {
    let createdAppointmentId: string | undefined;
    await database.client.$transaction([
      database.client.service.update({
        data: { feeMinor: null },
        where: { id: serviceId },
      }),
      database.client.doctor.update({
        data: { consultationFeeMinor: 8_700 },
        where: { id: doctorId },
      }),
      database.client.doctorService.update({
        data: { feeOverrideMinor: null },
        where: { doctorId_serviceId: { doctorId, serviceId } },
      }),
    ]);
    try {
      const datePrompt = await startBookingForDoctor();
      const date = actionRows(datePrompt, 'book:date')[2];
      if (date === undefined) throw new Error('Expected a booking date.');
      const slotPrompt = await advance({
        id: date.row.id,
        title: date.row.title,
        type: 'LIST_REPLY',
      });
      const slot = listRows(slotPrompt)[0];
      if (slot === undefined) throw new Error('Expected a booking slot.');
      const confirmationPrompt = await advance({
        id: slot.id,
        title: slot.title,
        type: 'LIST_REPLY',
      });
      const confirm = buttonByAction(confirmationPrompt, 'book:confirm');
      await advance({
        id: confirm.id,
        title: confirm.title,
        type: 'BUTTON_REPLY',
      });
      const appointment = await database.client.appointment.findFirstOrThrow({
        orderBy: { createdAt: 'desc' },
        where: { clinicId, patientId, status: 'CONFIRMED' },
      });
      createdAppointmentId = appointment.id;

      expect(appointment.feeMinor).toBe(8_700);
      expect(interactive(confirmationPrompt).body).toContain('Fee: $87.00');
    } finally {
      if (createdAppointmentId !== undefined) {
        await database.client.appointment.delete({
          where: { id: createdAppointmentId },
        });
      }
      await database.client.$transaction([
        database.client.service.update({
          data: { feeMinor: 7_500 },
          where: { id: serviceId },
        }),
        database.client.doctor.update({
          data: { consultationFeeMinor: 7_500 },
          where: { id: doctorId },
        }),
      ]);
      await resetConversation();
    }
  });

  it('stores the displayed quote and creates exactly one appointment when terms are unchanged', async () => {
    let appointmentId: string | undefined;
    try {
      const confirmationPrompt = await reachBookingConfirmation();
      expect(interactive(confirmationPrompt).body).toContain(
        'Duration: 30 minutes',
      );
      expect(bookingContext(await state()).bookingDraft).toMatchObject({
        quotedCurrency: 'USD',
        quotedDurationMinutes: 30,
        quotedFeeMinor: 7_500,
      });

      const confirmation = await confirmBooking(confirmationPrompt);
      expect(confirmation).toMatchObject({
        deliveryMode: 'TEXT',
        type: 'APPOINTMENT_CONFIRMATION',
      });
      const created = await database.client.appointment.findMany({
        where: { clinicId, patientId, status: 'CONFIRMED' },
      });
      expect(created).toHaveLength(1);
      expect(created[0]).toMatchObject({ currency: 'USD', feeMinor: 7_500 });
      appointmentId = created[0]?.id;
      expect((await state()).botState).toBe('ROOT_MENU');
    } finally {
      if (appointmentId !== undefined) {
        await database.client.appointment.delete({
          where: { id: appointmentId },
        });
      }
      await resetConversation();
    }
  });

  it('requires a second confirmation when the Service fee changes after quote', async () => {
    let appointmentId: string | undefined;
    try {
      const originalPrompt = await reachBookingConfirmation();
      expect(interactive(originalPrompt).body).toContain('Fee: $75.00');
      await database.client.service.update({
        data: { feeMinor: 9_100 },
        where: { id: serviceId },
      });

      const refreshedPrompt = await confirmBooking(originalPrompt);
      expect(interactive(refreshedPrompt).body).toContain(
        'appointment details have changed',
      );
      expect(interactive(refreshedPrompt).body).toContain('Fee: $91.00');
      expect(await patientAppointmentCount()).toBe(0);
      expect((await state()).botState).toBe('BOOK_CONFIRM');

      await confirmBooking(refreshedPrompt);
      const appointment = await latestPatientAppointment();
      appointmentId = appointment.id;
      expect(appointment.feeMinor).toBe(9_100);
      expect(await patientAppointmentCount()).toBe(1);
    } finally {
      if (appointmentId !== undefined) {
        await database.client.appointment.delete({
          where: { id: appointmentId },
        });
      }
      await database.client.service.update({
        data: { feeMinor: 7_500 },
        where: { id: serviceId },
      });
      await resetConversation();
    }
  });

  it('requires a second confirmation when the DoctorService fee override changes', async () => {
    let appointmentId: string | undefined;
    await database.client.doctorService.update({
      data: { feeOverrideMinor: 8_200 },
      where: { doctorId_serviceId: { doctorId, serviceId } },
    });
    try {
      const originalPrompt = await reachBookingConfirmation();
      expect(interactive(originalPrompt).body).toContain('Fee: $82.00');
      await database.client.doctorService.update({
        data: { feeOverrideMinor: 9_300 },
        where: { doctorId_serviceId: { doctorId, serviceId } },
      });

      const refreshedPrompt = await confirmBooking(originalPrompt);
      expect(interactive(refreshedPrompt).body).toContain('Fee: $93.00');
      expect(await patientAppointmentCount()).toBe(0);
      await confirmBooking(refreshedPrompt);
      const appointment = await latestPatientAppointment();
      appointmentId = appointment.id;
      expect(appointment.feeMinor).toBe(9_300);
    } finally {
      if (appointmentId !== undefined) {
        await database.client.appointment.delete({
          where: { id: appointmentId },
        });
      }
      await database.client.doctorService.update({
        data: { feeOverrideMinor: null },
        where: { doctorId_serviceId: { doctorId, serviceId } },
      });
      await resetConversation();
    }
  });

  it('requires a second confirmation when the Doctor fallback fee changes', async () => {
    let appointmentId: string | undefined;
    await database.client.$transaction([
      database.client.service.update({
        data: { feeMinor: null },
        where: { id: serviceId },
      }),
      database.client.doctor.update({
        data: { consultationFeeMinor: 8_700 },
        where: { id: doctorId },
      }),
    ]);
    try {
      const originalPrompt = await reachBookingConfirmation();
      expect(interactive(originalPrompt).body).toContain('Fee: $87.00');
      await database.client.doctor.update({
        data: { consultationFeeMinor: 9_600 },
        where: { id: doctorId },
      });

      const refreshedPrompt = await confirmBooking(originalPrompt);
      expect(interactive(refreshedPrompt).body).toContain('Fee: $96.00');
      expect(await patientAppointmentCount()).toBe(0);
      await confirmBooking(refreshedPrompt);
      const appointment = await latestPatientAppointment();
      appointmentId = appointment.id;
      expect(appointment.feeMinor).toBe(9_600);
    } finally {
      if (appointmentId !== undefined) {
        await database.client.appointment.delete({
          where: { id: appointmentId },
        });
      }
      await database.client.$transaction([
        database.client.service.update({
          data: { feeMinor: 7_500 },
          where: { id: serviceId },
        }),
        database.client.doctor.update({
          data: { consultationFeeMinor: 7_500 },
          where: { id: doctorId },
        }),
      ]);
      await resetConversation();
    }
  });

  it('requires a second confirmation when duration changes and snapshots the new duration', async () => {
    let appointmentId: string | undefined;
    try {
      const originalPrompt = await reachBookingConfirmation();
      await database.client.service.update({
        data: { durationMinutes: 45 },
        where: { id: serviceId },
      });

      const refreshedPrompt = await confirmBooking(originalPrompt);
      expect(interactive(refreshedPrompt).body).toContain(
        'Duration: 45 minutes',
      );
      expect(await patientAppointmentCount()).toBe(0);
      await confirmBooking(refreshedPrompt);
      const appointment = await latestPatientAppointment();
      appointmentId = appointment.id;
      expect(appointment.endAt.getTime() - appointment.startAt.getTime()).toBe(
        45 * 60_000,
      );
    } finally {
      if (appointmentId !== undefined) {
        await database.client.appointment.delete({
          where: { id: appointmentId },
        });
      }
      await database.client.service.update({
        data: { durationMinutes: 30 },
        where: { id: serviceId },
      });
      await resetConversation();
    }
  });

  it('uses stale-slot recovery without creating when terms and availability both change', async () => {
    let competingAppointmentId: string | undefined;
    let competingPatientId: string | undefined;
    try {
      const originalPrompt = await reachBookingConfirmation();
      const selectedStart = bookingContext(await state()).bookingDraft
        .slotStart;
      if (selectedStart === null) throw new Error('Expected a selected slot.');
      await database.client.service.update({
        data: { feeMinor: 8_800 },
        where: { id: serviceId },
      });
      const competingPatient = await database.client.patient.create({
        data: {
          clinicId,
          whatsappE164: `+1${Date.now().toString().slice(-10)}`,
        },
      });
      competingPatientId = competingPatient.id;
      const competing = await appointments.createForPatient(clinicId, {
        doctorId,
        patientId: competingPatient.id,
        serviceId,
        startAt: selectedStart,
      });
      competingAppointmentId = competing.id;

      const recovery = await confirmBooking(originalPrompt);
      expect(interactive(recovery).body).toContain('just booked');
      expect(['BOOK_DATE', 'BOOK_SLOT']).toContain((await state()).botState);
      expect(await patientAppointmentCount()).toBe(0);
    } finally {
      if (competingAppointmentId !== undefined) {
        await database.client.appointment.delete({
          where: { id: competingAppointmentId },
        });
      }
      if (competingPatientId !== undefined) {
        await database.client.patient.delete({
          where: { id: competingPatientId },
        });
      }
      await database.client.service.update({
        data: { feeMinor: 7_500 },
        where: { id: serviceId },
      });
      await resetConversation();
    }
  });

  it('returns to Service selection when the selected Doctor becomes unavailable and no alternative exists', async () => {
    const datePrompt = await startBookingForDoctor();
    const date = actionRows(datePrompt, 'book:date')[2];
    if (date === undefined) throw new Error('Expected a booking date.');
    await database.client.doctorService.delete({
      where: { doctorId_serviceId: { doctorId, serviceId } },
    });
    try {
      const response = await advance({
        id: date.row.id,
        title: date.row.title,
        type: 'LIST_REPLY',
      });
      expect(messageText(response)).toContain(
        'no longer available for online booking',
      );
      await expectAnyDoctorServiceRecovery();
    } finally {
      await database.client.doctorService.create({
        data: { clinicId, doctorId, serviceId },
      });
      await resetConversation();
    }
  });

  it('returns to Service selection when an Any-Doctor Service is deactivated', async () => {
    const datePrompt = await startBookingForAnyDoctor();
    const moreDates = actionRows(datePrompt, 'book:date:page')[0];
    if (moreDates === undefined)
      throw new Error('Expected more booking dates.');
    await database.client.service.update({
      data: { isActive: false },
      where: { id: serviceId },
    });
    try {
      const response = await advance({
        id: moreDates.row.id,
        title: moreDates.row.title,
        type: 'LIST_REPLY',
      });
      expect(messageText(response)).toContain(
        'no longer available for online booking',
      );
      await expectAnyDoctorServiceRecovery();
    } finally {
      await database.client.service.update({
        data: { isActive: true },
        where: { id: serviceId },
      });
      await resetConversation();
    }
  });

  it('returns to Service selection when an Any-Doctor Service loses its last assignment', async () => {
    const datePrompt = await startBookingForAnyDoctor();
    const date = actionRows(datePrompt, 'book:date')[2];
    if (date === undefined) throw new Error('Expected a booking date.');
    await database.client.doctorService.delete({
      where: { doctorId_serviceId: { doctorId, serviceId } },
    });
    try {
      const response = await advance({
        id: date.row.id,
        title: date.row.title,
        type: 'LIST_REPLY',
      });
      expect(messageText(response)).toContain(
        'no longer available for online booking',
      );
      await expectAnyDoctorServiceRecovery();
    } finally {
      await database.client.doctorService.create({
        data: { clinicId, doctorId, serviceId },
      });
      await resetConversation();
    }
  });

  it('returns to Service selection when every Doctor for an Any-Doctor Service is deactivated', async () => {
    const datePrompt = await startBookingForAnyDoctor();
    const date = actionRows(datePrompt, 'book:date')[2];
    if (date === undefined) throw new Error('Expected a booking date.');
    await database.client.doctor.update({
      data: { isActive: false },
      where: { id: doctorId },
    });
    try {
      const response = await advance({
        id: date.row.id,
        title: date.row.title,
        type: 'LIST_REPLY',
      });
      expect(messageText(response)).toContain(
        'no longer available for online booking',
      );
      await expectAnyDoctorServiceRecovery();
    } finally {
      await database.client.doctor.update({
        data: { isActive: true },
        where: { id: doctorId },
      });
      await resetConversation();
    }
  });

  it('returns to Service selection when every Doctor for an Any-Doctor Service loses a usable schedule', async () => {
    const datePrompt = await startBookingForAnyDoctor();
    const date = actionRows(datePrompt, 'book:date')[2];
    if (date === undefined) throw new Error('Expected a booking date.');
    const slotPrompt = await advance({
      id: date.row.id,
      title: date.row.title,
      type: 'LIST_REPLY',
    });
    const slot = listRows(slotPrompt)[0];
    if (slot === undefined) throw new Error('Expected a booking slot.');
    await database.client.doctorWeeklySchedule.updateMany({
      data: { isActive: false },
      where: { clinicId, doctorId },
    });
    try {
      const response = await advance({
        id: slot.id,
        title: slot.title,
        type: 'LIST_REPLY',
      });
      expect(messageText(response)).toContain(
        'no longer available for online booking',
      );
      await expectAnyDoctorServiceRecovery();
    } finally {
      await database.client.doctorWeeklySchedule.updateMany({
        data: { isActive: true },
        where: { clinicId, doctorId },
      });
      await resetConversation();
    }
  });

  it('returns to Service selection when the selected Doctor loses all weekly schedules and no alternative exists', async () => {
    const datePrompt = await startBookingForDoctor();
    const date = actionRows(datePrompt, 'book:date')[2];
    if (date === undefined) throw new Error('Expected a booking date.');
    await database.client.doctorWeeklySchedule.deleteMany({
      where: { clinicId, doctorId },
    });
    try {
      const response = await advance({
        id: date.row.id,
        title: date.row.title,
        type: 'LIST_REPLY',
      });
      expect(messageText(response)).toContain(
        'no longer available for online booking',
      );
      await expectAnyDoctorServiceRecovery();
    } finally {
      await restoreDoctorSchedules();
      await resetConversation();
    }
  });

  it('returns to Service selection when every selected-Doctor weekly period is disabled and no alternative exists', async () => {
    const datePrompt = await startBookingForDoctor();
    const date = actionRows(datePrompt, 'book:date')[2];
    if (date === undefined) throw new Error('Expected a booking date.');
    await database.client.doctorWeeklySchedule.updateMany({
      data: { isActive: false },
      where: { clinicId, doctorId },
    });
    try {
      const response = await advance({
        id: date.row.id,
        title: date.row.title,
        type: 'LIST_REPLY',
      });
      expect(messageText(response)).toContain(
        'no longer available for online booking',
      );
      await expectAnyDoctorServiceRecovery();
    } finally {
      await database.client.doctorWeeklySchedule.updateMany({
        data: { isActive: true },
        where: { clinicId, doctorId },
      });
      await resetConversation();
    }
  });

  it('limits booking date choices to a doctor horizon shorter than the clinic horizon', async () => {
    await database.client.$transaction([
      database.client.clinic.update({
        data: { defaultBookingHorizonDays: 30 },
        where: { id: clinicId },
      }),
      database.client.doctor.update({
        data: { bookingHorizonDays: 5 },
        where: { id: doctorId },
      }),
    ]);
    try {
      const prompt = await startBookingForDoctor();
      expect(actionRows(prompt, 'book:date')).toHaveLength(
        6 - unavailableCurrentDayOffset,
      );
      expect(actionRows(prompt, 'book:date:page')).toHaveLength(0);
    } finally {
      await restoreBookingHorizons();
    }
  });

  it('extends booking date choices to a doctor horizon longer than the clinic horizon', async () => {
    await database.client.$transaction([
      database.client.clinic.update({
        data: { defaultBookingHorizonDays: 5 },
        where: { id: clinicId },
      }),
      database.client.doctor.update({
        data: { bookingHorizonDays: 14 },
        where: { id: doctorId },
      }),
    ]);
    try {
      const firstPage = await startBookingForDoctor();
      expect(actionRows(firstPage, 'book:date')).toHaveLength(9);
      const more = actionRows(firstPage, 'book:date:page')[0];
      if (more === undefined) throw new Error('Expected more booking dates.');
      const secondPage = await advance({
        id: more.row.id,
        title: more.row.title,
        type: 'LIST_REPLY',
      });
      expect(actionRows(secondPage, 'book:date')).toHaveLength(
        6 - unavailableCurrentDayOffset,
      );
    } finally {
      await restoreBookingHorizons();
    }
  });

  it('uses the longest eligible doctor horizon for any-doctor booking', async () => {
    const longerHorizonDoctor = await database.client.doctor.create({
      data: {
        bookingHorizonDays: 14,
        clinicId,
        consultationFeeMinor: 7_500,
        currency: 'USD',
        scheduleMode: 'CUSTOM',
        defaultSlotDurationMinutes: 30,
        leadTimeMinutes: 0,
        name: 'Dr. Longer Horizon',
        services: {
          create: { clinicId, serviceId },
        },
        schedules: {
          createMany: {
            data: Array.from({ length: 7 }, (_, weekday) => ({
              clinicId,
              endLocalTime: new Date('1970-01-01T17:00:00.000Z'),
              startLocalTime: new Date('1970-01-01T09:00:00.000Z'),
              weekday,
            })),
          },
        },
      },
    });
    await database.client.$transaction([
      database.client.clinic.update({
        data: { defaultBookingHorizonDays: 5 },
        where: { id: clinicId },
      }),
      database.client.doctor.update({
        data: { bookingHorizonDays: 3 },
        where: { id: doctorId },
      }),
    ]);
    try {
      const firstPage = await startBookingForAnyDoctor();
      expect(actionRows(firstPage, 'book:date')).toHaveLength(9);
      const more = actionRows(firstPage, 'book:date:page')[0];
      if (more === undefined) throw new Error('Expected more booking dates.');
      const secondPage = await advance({
        id: more.row.id,
        title: more.row.title,
        type: 'LIST_REPLY',
      });
      expect(actionRows(secondPage, 'book:date')).toHaveLength(
        6 - unavailableCurrentDayOffset,
      );
    } finally {
      await database.client.doctor.delete({
        where: { id: longerHorizonDoctor.id },
      });
      await restoreBookingHorizons();
    }
  });

  it('does not extend the any-doctor horizon for a Doctor without a usable schedule', async () => {
    const schedulelessDoctor = await database.client.doctor.create({
      data: {
        bookingHorizonDays: 90,
        clinicId,
        consultationFeeMinor: 7_500,
        currency: 'USD',
        scheduleMode: 'CUSTOM',
        defaultSlotDurationMinutes: 30,
        leadTimeMinutes: 0,
        name: 'Dr. No Schedule',
        services: { create: { clinicId, serviceId } },
      },
    });
    await database.client.$transaction([
      database.client.clinic.update({
        data: { defaultBookingHorizonDays: 30 },
        where: { id: clinicId },
      }),
      database.client.doctor.update({
        data: { bookingHorizonDays: 5 },
        where: { id: doctorId },
      }),
    ]);
    try {
      const prompt = await startBookingForAnyDoctor();
      expect(actionRows(prompt, 'book:date')).toHaveLength(
        6 - unavailableCurrentDayOffset,
      );
      expect(actionRows(prompt, 'book:date:page')).toHaveLength(0);
    } finally {
      await database.client.doctor.delete({
        where: { id: schedulelessDoctor.id },
      });
      await restoreBookingHorizons();
    }
  });

  it("uses the appointment doctor's effective horizon for reschedule dates", async () => {
    const startAt = DateTime.fromJSDate(now, { zone: 'UTC' })
      .plus({ days: 2 })
      .startOf('day')
      .plus({ hours: 15 });
    const appointment = await database.client.appointment.create({
      data: {
        bookingReference: `HORIZON-${randomUUID().slice(0, 12)}`,
        clinicId,
        currency: 'USD',
        doctorId,
        endAt: startAt.plus({ minutes: 30 }).toJSDate(),
        feeMinor: 7_500,
        patientId,
        serviceId,
        source: 'WHATSAPP_BOT',
        startAt: startAt.toJSDate(),
        status: 'CONFIRMED',
        timezone: 'UTC',
      },
    });
    await database.client.$transaction([
      database.client.clinic.update({
        data: { defaultBookingHorizonDays: 30 },
        where: { id: clinicId },
      }),
      database.client.doctor.update({
        data: { bookingHorizonDays: 4 },
        where: { id: doctorId },
      }),
    ]);
    try {
      await resetConversation();
      const appointmentsPrompt = await advance({
        text: 'My Appointment',
        type: 'TEXT',
      });
      const selected = rowByEntity(appointmentsPrompt, appointment.id);
      const actionPrompt = await advance({
        id: selected.id,
        title: selected.title,
        type: 'LIST_REPLY',
      });
      const reschedule = buttonByAction(actionPrompt, 'apt:reschedule');
      const datePrompt = await advance({
        id: reschedule.id,
        title: reschedule.title,
        type: 'BUTTON_REPLY',
      });
      expect(actionRows(datePrompt, 'apt:date')).toHaveLength(
        5 - unavailableCurrentDayOffset,
      );
      expect(actionRows(datePrompt, 'apt:date:page')).toHaveLength(0);
    } finally {
      await database.client.appointment.delete({
        where: { id: appointment.id },
      });
      await restoreBookingHorizons();
    }
  });

  it('keeps reusable create and reschedule work inside the caller transaction', async () => {
    const day = 24 * 60 * 60_000;
    const originalDate = new Date(now.getTime() + 26 * day)
      .toISOString()
      .slice(0, 10);
    const targetDate = new Date(now.getTime() + 27 * day)
      .toISOString()
      .slice(0, 10);
    const originalStartAt = `${originalDate}T14:00:00.000Z`;
    let rolledBackAppointmentId: string | undefined;

    await expect(
      database.client.$transaction(async (transaction) => {
        const created =
          await appointmentTransactions.createValidatedAppointmentInTransaction(
            transaction,
            clinicId,
            {
              actor: { actorType: 'PATIENT' },
              input: {
                doctorId,
                patientId,
                serviceId,
                startAt: originalStartAt,
              },
              source: 'WHATSAPP_BOT',
            },
          );
        rolledBackAppointmentId = created.id;
        throw new Error('ROLLBACK_CREATE_TEST');
      }),
    ).rejects.toThrow('ROLLBACK_CREATE_TEST');
    expect(rolledBackAppointmentId).toBeDefined();
    if (rolledBackAppointmentId === undefined) {
      throw new Error('Expected the rolled-back appointment identifier.');
    }
    expect(
      await database.client.appointment.count({
        where: { id: rolledBackAppointmentId },
      }),
    ).toBe(0);
    expect(
      await database.client.auditLog.count({
        where: { entityId: rolledBackAppointmentId },
      }),
    ).toBe(0);

    const persisted = await appointments.createForPatient(clinicId, {
      doctorId,
      patientId,
      serviceId,
      startAt: originalStartAt,
    });
    const eventCount = await database.client.appointmentEvent.count({
      where: { appointmentId: persisted.id },
    });
    const reminderCount = await database.client.reminderRecord.count({
      where: { appointmentId: persisted.id },
    });

    await expect(
      database.client.$transaction(async (transaction) => {
        await appointmentTransactions.rescheduleValidatedAppointmentInTransaction(
          transaction,
          clinicId,
          persisted.id,
          { startAt: `${targetDate}T14:00:00.000Z` },
          { actorType: 'PATIENT', patientId },
        );
        throw new Error('ROLLBACK_RESCHEDULE_TEST');
      }),
    ).rejects.toThrow('ROLLBACK_RESCHEDULE_TEST');

    const unchanged = await database.client.appointment.findUniqueOrThrow({
      where: { id: persisted.id },
    });
    expect(unchanged.startAt.toISOString()).toBe(originalStartAt);
    expect(
      await database.client.appointmentEvent.count({
        where: { appointmentId: persisted.id },
      }),
    ).toBe(eventCount);
    expect(
      await database.client.reminderRecord.count({
        where: { appointmentId: persisted.id },
      }),
    ).toBe(reminderCount);
  });

  it('renders the root menu and information only from live clinic data', async () => {
    const menu = await advance({ text: 'menu', type: 'TEXT' });
    expect(interactive(menu).body).toContain('Booking Flow Clinic');
    expect(listRows(menu).map((row) => row.id)).toEqual([
      'menu:book',
      'menu:my_appointments',
      'menu:timings',
      'menu:fees',
      'menu:services',
      'menu:address',
      'menu:handoff',
    ]);

    const timingsChoice = listRows(menu).find(
      (row) => row.id === 'menu:timings',
    );
    if (timingsChoice === undefined)
      throw new Error('Expected timings choice.');
    const doctors = await advance({
      id: timingsChoice.id,
      title: timingsChoice.title,
      type: 'LIST_REPLY',
    });
    const doctor = rowByEntity(doctors, doctorId);
    const timings = await advance({
      id: doctor.id,
      title: doctor.title,
      type: 'LIST_REPLY',
    });
    expect(timings.type === 'TEXT' ? timings.text : '').toContain(
      'Dr. Booking',
    );
    expect(timings.type === 'TEXT' ? timings.text : '').toContain(
      'Monday: 09:00–17:00',
    );

    const fees = await advance({ text: 'Consultation Fee', type: 'TEXT' });
    expect(fees.type === 'TEXT' ? fees.text : '').toContain(
      'Initial Consultation: $75.00',
    );
    const services = await advance({ text: 'Services', type: 'TEXT' });
    expect(services.type === 'TEXT' ? services.text : '').toContain(
      'Initial Consultation (30 min)',
    );
    const address = await advance({ text: 'Clinic Address', type: 'TEXT' });
    expect(address.type === 'TEXT' ? address.text : '').toContain(
      'address is not configured',
    );
    expect((await state()).botState).toBe('ROOT_MENU');
  });

  it('fails safely when the clinic has no bookable services', async () => {
    await database.client.service.update({
      data: { isActive: false },
      where: { id: serviceId },
    });
    try {
      const response = await advance({
        text: 'Book Appointment',
        type: 'TEXT',
      });
      expect(response).toMatchObject({ type: 'TEXT' });
      expect(response.type === 'TEXT' ? response.text : '').toContain(
        'Type agent',
      );
    } finally {
      await database.client.service.update({
        data: { isActive: true },
        where: { id: serviceId },
      });
    }
  });

  it('reaches services beyond the first WhatsApp list page', async () => {
    await resetConversation();
    const services = await database.client.$transaction(async (transaction) =>
      Promise.all(
        Array.from({ length: 15 }, async (_, index) => {
          const service = await transaction.service.create({
            data: {
              clinicId,
              currency: 'USD',
              durationMinutes: 30,
              feeMinor: 5_000,
              name: `Paged Service ${String(index + 1).padStart(2, '0')}`,
            },
          });
          await transaction.doctorService.create({
            data: { clinicId, doctorId, serviceId: service.id },
          });
          return service;
        }),
      ),
    );
    try {
      const firstPage = await advance({
        text: 'Book Appointment',
        type: 'TEXT',
      });
      const more = rowByAction(firstPage, 'book:service:page');
      const secondPage = await advance({
        id: more.id,
        title: more.title,
        type: 'LIST_REPLY',
      });
      const firstPageEntityIds = listRows(firstPage).flatMap((row) => {
        const entityId = codec.decode(row.id, {
          clinicId,
          conversationId,
          now,
        })?.entityId;
        return entityId === undefined ? [] : [entityId];
      });
      const secondPageEntityIds = listRows(secondPage).flatMap((row) => {
        const entityId = codec.decode(row.id, {
          clinicId,
          conversationId,
          now,
        })?.entityId;
        return entityId === undefined ? [] : [entityId];
      });
      expect(
        firstPageEntityIds.filter((id) => secondPageEntityIds.includes(id)),
      ).toEqual([]);
      const previous = rowByAction(secondPage, 'book:service:page');
      const returnedFirstPage = await advance({
        id: previous.id,
        title: previous.title,
        type: 'LIST_REPLY',
      });
      expect(
        listRows(returnedFirstPage).flatMap((row) => {
          const entityId = codec.decode(row.id, {
            clinicId,
            conversationId,
            now,
          })?.entityId;
          return entityId === undefined ? [] : [entityId];
        }),
      ).toEqual(firstPageEntityIds);
      const moreAgain = rowByAction(returnedFirstPage, 'book:service:page');
      const restoredSecondPage = await advance({
        id: moreAgain.id,
        title: moreAgain.title,
        type: 'LIST_REPLY',
      });
      const eleventhService = services[10];
      if (eleventhService === undefined)
        throw new Error('Expected the eleventh paged service.');
      const selected = rowByEntity(restoredSecondPage, eleventhService.id);
      await advance({
        id: selected.id,
        title: selected.title,
        type: 'LIST_REPLY',
      });
      expect((await state()).botState).toBe('BOOK_DOCTOR');
    } finally {
      await database.client.service.deleteMany({
        where: { id: { in: services.map(({ id }) => id) } },
      });
      await resetConversation();
    }
  });

  it('checks every eligible doctor for any-doctor availability', async () => {
    await resetConversation();
    const doctors = await database.client.$transaction(async (transaction) => {
      const created = [];
      for (let index = 0; index < 10; index += 1) {
        const doctor = await transaction.doctor.create({
          data: {
            clinicId,
            consultationFeeMinor: 7_500,
            currency: 'USD',
            scheduleMode: 'CUSTOM',
            defaultSlotDurationMinutes: 30,
            leadTimeMinutes: 0,
            name: `Any Doctor ${String(index + 1).padStart(2, '0')}`,
          },
        });
        await transaction.doctorService.create({
          data: { clinicId, doctorId: doctor.id, serviceId },
        });
        created.push(doctor);
      }
      const last = created.at(-1);
      if (last === undefined) throw new Error('Expected doctors.');
      await transaction.doctorWeeklySchedule.createMany({
        data: Array.from({ length: 7 }, (_, weekday) => ({
          clinicId,
          doctorId: last.id,
          endLocalTime: new Date('1970-01-01T17:00:00.000Z'),
          startLocalTime: new Date('1970-01-01T09:00:00.000Z'),
          weekday,
        })),
      });
      await transaction.doctor.update({
        data: { isActive: false },
        where: { id: doctorId },
      });
      return created;
    });
    try {
      const servicePrompt = await advance({
        text: 'Book Appointment',
        type: 'TEXT',
      });
      const selectedService = rowByEntity(servicePrompt, serviceId);
      const doctorPrompt = await advance({
        id: selectedService.id,
        title: selectedService.title,
        type: 'LIST_REPLY',
      });
      const anyDoctor = rowByAction(doctorPrompt, 'book:doctor');
      const datePrompt = await advance({
        id: anyDoctor.id,
        title: anyDoctor.title,
        type: 'LIST_REPLY',
      });
      const selectedDate = listRows(datePrompt)[1];
      if (selectedDate === undefined) throw new Error('Expected a date.');
      const slots = await advance({
        id: selectedDate.id,
        title: selectedDate.title,
        type: 'LIST_REPLY',
      });
      expect(listRows(slots)[0]?.description).toBe('Any Doctor 10');
    } finally {
      await database.client.doctor.deleteMany({
        where: { id: { in: doctors.map(({ id }) => id) } },
      });
      await database.client.doctor.update({
        data: { isActive: true },
        where: { id: doctorId },
      });
      await resetConversation();
    }
  });

  it('books a token session once and provides a rotated portal link from My Appointment', async () => {
    await resetConversation();
    const tokenDoctor = await database.client.$transaction(
      async (transaction) => {
        const doctor = await transaction.doctor.create({
          data: {
            bookingMode: 'TOKEN_QUEUE',
            clinicId,
            consultationFeeMinor: 7_500,
            currency: 'USD',
            defaultSlotDurationMinutes: 30,
            leadTimeMinutes: 0,
            name: 'Dr. Queue',
            scheduleMode: 'CUSTOM',
          },
        });
        await transaction.doctorService.create({
          data: { clinicId, doctorId: doctor.id, serviceId },
        });
        await transaction.doctorWeeklySchedule.createMany({
          data: Array.from({ length: 7 }, (_, weekday) => ({
            clinicId,
            doctorId: doctor.id,
            endLocalTime: new Date('1970-01-01T12:00:00.000Z'),
            startLocalTime: new Date('1970-01-01T09:00:00.000Z'),
            weekday,
          })),
        });
        return doctor;
      },
    );

    const servicePrompt = await advance({
      text: 'Book Appointment',
      type: 'TEXT',
    });
    const doctorPrompt = await advance({
      ...rowByEntity(servicePrompt, serviceId),
      type: 'LIST_REPLY',
    });
    const datePrompt = await advance({
      ...rowByEntity(doctorPrompt, tokenDoctor.id),
      type: 'LIST_REPLY',
    });
    const selectedDate = listRows(datePrompt)[1];
    if (selectedDate === undefined) throw new Error('Expected a queue date.');
    const sessionPrompt = await advance({
      ...selectedDate,
      type: 'LIST_REPLY',
    });
    expect((await state()).botState).toBe('BOOK_SESSION');
    expect(interactive(sessionPrompt).body).toContain('token number');
    const selectedSession = listRows(sessionPrompt)[0];
    if (selectedSession === undefined)
      throw new Error('Expected an available queue session.');
    const confirmationPrompt = await advance({
      ...selectedSession,
      type: 'LIST_REPLY',
    });
    expect((await state()).botState).toBe('BOOK_CONFIRM');
    expect(interactive(confirmationPrompt).body).toContain('queue appointment');
    const confirm = buttonByAction(confirmationPrompt, 'book:confirm');
    const confirmation = await advance({
      ...confirm,
      type: 'BUTTON_REPLY',
    });
    expect(confirmation).toMatchObject({
      deliveryMode: 'TEXT',
      type: 'APPOINTMENT_CONFIRMATION',
    });
    const appointment = await database.client.appointment.findFirstOrThrow({
      include: {
        tokenQueueEntry: { include: { queueSession: true } },
      },
      where: {
        clinicId,
        doctorId: tokenDoctor.id,
        patientId,
        source: 'WHATSAPP_BOT',
      },
    });
    expect(appointment).toMatchObject({
      bookingMode: 'TOKEN_QUEUE',
      status: 'CONFIRMED',
      tokenQueueEntry: { status: 'WAITING', tokenNumber: 1 },
    });

    const replay = await advance({
      ...confirm,
      type: 'BUTTON_REPLY',
    });
    expect(replay.type).toBe('INTERACTIVE');
    expect(
      await database.client.appointment.count({
        where: { clinicId, doctorId: tokenDoctor.id, patientId },
      }),
    ).toBe(1);

    const appointmentPrompt = await advance({
      text: 'My Appointment',
      type: 'TEXT',
    });
    const actionPrompt = await advance({
      ...rowByEntity(appointmentPrompt, appointment.id),
      type: 'LIST_REPLY',
    });
    expect(interactive(actionPrompt).body).toContain('Queue session:');
    expect(interactive(actionPrompt).body).toContain('Token: #1');
    expect(
      buttons(actionPrompt).some(
        (button) =>
          codec.decode(button.id, { clinicId, conversationId, now })?.action ===
          'apt:reschedule',
      ),
    ).toBe(false);
    const hiddenTime = DateTime.fromJSDate(appointment.startAt, {
      zone: appointment.timezone,
    }).toFormat('hh:mm a');
    const sessionStartTime = DateTime.fromJSDate(
      appointment.tokenQueueEntry?.queueSession.startsAt ?? appointment.startAt,
      { zone: appointment.timezone },
    ).toFormat('hh:mm a');
    if (hiddenTime !== sessionStartTime) {
      expect(interactive(actionPrompt).body).not.toContain(hiddenTime);
    }
    const priorGrant =
      await database.client.appointmentPortalGrant.findFirstOrThrow({
        where: { appointmentId: appointment.id, clinicId, status: 'ACTIVE' },
      });
    const portalLink = await advance({
      ...buttonByAction(actionPrompt, 'apt:portal'),
      type: 'BUTTON_REPLY',
    });
    expect(portalLink).toMatchObject({
      deliveryMode: 'TEXT',
      type: 'APPOINTMENT_CONFIRMATION',
    });
    expect(
      await database.client.appointmentPortalGrant.findUniqueOrThrow({
        where: { id: priorGrant.id },
      }),
    ).toMatchObject({ status: 'REVOKED' });
  });

  it('acknowledges handoff once and strictly bypasses automation in HUMAN mode', async () => {
    const acknowledgement = await advance({ text: 'human', type: 'TEXT' });
    expect(acknowledgement.type).toBe('TEXT');
    expect(
      acknowledgement.type === 'TEXT' ? acknowledgement.text : '',
    ).toContain('receptionist has been requested');
    const handedOff = await state();
    expect(handedOff).toMatchObject({
      botState: 'HANDOFF',
      mode: 'HUMAN',
    });
    expect(handedOff.handoffRequestedAt).not.toBeNull();

    const bypassed = await database.client.$transaction(async (transaction) => {
      const conversation = await transaction.conversation.findUniqueOrThrow({
        where: { id: conversationId },
      });
      return automation.processInbound(
        transaction,
        conversation,
        { text: 'menu', type: 'TEXT' },
        new Date(now.getTime() + 1_000),
      );
    });
    expect(bypassed).toEqual({ status: 'BYPASSED_HUMAN' });
    expect(
      await database.client.auditLog.count({
        where: {
          action: 'CONVERSATION_HANDOFF_REQUESTED',
          clinicId,
          entityId: conversationId,
        },
      }),
    ).toBe(1);
  });

  async function advance(
    content:
      | { id: string; title: string; type: 'BUTTON_REPLY' | 'LIST_REPLY' }
      | { text: string; type: 'TEXT' },
  ) {
    const result = await database.client.$transaction(async (transaction) => {
      const conversation = await transaction.conversation.findUniqueOrThrow({
        where: { id: conversationId },
      });
      return automation.processInbound(transaction, conversation, content, now);
    });
    if (result.response === undefined)
      throw new Error('Expected a bot response.');
    return outboundMessageContentSchema.parse(result.response);
  }

  async function startBookingForDoctor() {
    await resetConversation();
    const services = await advance({ text: 'Book Appointment', type: 'TEXT' });
    const service = rowByEntity(services, serviceId);
    const doctors = await advance({
      id: service.id,
      title: service.title,
      type: 'LIST_REPLY',
    });
    const doctor = rowByEntity(doctors, doctorId);
    return advance({
      id: doctor.id,
      title: doctor.title,
      type: 'LIST_REPLY',
    });
  }

  async function startBookingForAnyDoctor() {
    await resetConversation();
    const services = await advance({ text: 'Book Appointment', type: 'TEXT' });
    const service = rowByEntity(services, serviceId);
    const doctors = await advance({
      id: service.id,
      title: service.title,
      type: 'LIST_REPLY',
    });
    const anyDoctor = actionRows(doctors, 'book:doctor').find(
      ({ payload }) => payload.value === 'any',
    );
    if (anyDoctor === undefined) throw new Error('Expected any doctor choice.');
    return advance({
      id: anyDoctor.row.id,
      title: anyDoctor.row.title,
      type: 'LIST_REPLY',
    });
  }

  async function reachBookingConfirmation() {
    const datePrompt = await startBookingForDoctor();
    const date = actionRows(datePrompt, 'book:date')[3];
    if (date === undefined) throw new Error('Expected a booking date.');
    const slotPrompt = await advance({
      id: date.row.id,
      title: date.row.title,
      type: 'LIST_REPLY',
    });
    const slot = listRows(slotPrompt)[0];
    if (slot === undefined) throw new Error('Expected a booking slot.');
    return advance({ id: slot.id, title: slot.title, type: 'LIST_REPLY' });
  }

  function confirmBooking(
    prompt: ReturnType<typeof outboundMessageContentSchema.parse>,
  ) {
    const confirm = buttonByAction(prompt, 'book:confirm');
    return advance({
      id: confirm.id,
      title: confirm.title,
      type: 'BUTTON_REPLY',
    });
  }

  function patientAppointmentCount() {
    return database.client.appointment.count({
      where: { clinicId, patientId, status: 'CONFIRMED' },
    });
  }

  async function expectAnyDoctorServiceRecovery() {
    expect(await patientAppointmentCount()).toBe(0);
    expect((await state()).botState).toBe('BOOK_SERVICE');
    expect(bookingContext(await state()).bookingDraft).toEqual({
      date: null,
      doctorId: null,
      queueSessionId: null,
      quotedCurrency: null,
      quotedDurationMinutes: null,
      quotedFeeMinor: null,
      serviceId: null,
      slotStart: null,
    });
  }

  function restoreDoctorSchedules() {
    return database.client.doctorWeeklySchedule.createMany({
      data: Array.from({ length: 7 }, (_, weekday) => ({
        clinicId,
        doctorId,
        endLocalTime: new Date('1970-01-01T17:00:00.000Z'),
        startLocalTime: new Date('1970-01-01T09:00:00.000Z'),
        weekday,
      })),
    });
  }

  function latestPatientAppointment() {
    return database.client.appointment.findFirstOrThrow({
      orderBy: { createdAt: 'desc' },
      where: { clinicId, patientId, status: 'CONFIRMED' },
    });
  }

  function actionRows(
    content: ReturnType<typeof outboundMessageContentSchema.parse>,
    action: string,
  ) {
    return listRows(content).flatMap((row) => {
      const payload = codec.decode(row.id, { clinicId, conversationId, now });
      return payload?.action === action ? [{ payload, row }] : [];
    });
  }

  async function restoreBookingHorizons() {
    await database.client.$transaction([
      database.client.clinic.update({
        data: { defaultBookingHorizonDays: 30 },
        where: { id: clinicId },
      }),
      database.client.doctor.update({
        data: { bookingHorizonDays: null },
        where: { id: doctorId },
      }),
    ]);
    await resetConversation();
  }

  function rowByEntity(
    content: ReturnType<typeof outboundMessageContentSchema.parse>,
    entityId: string,
  ) {
    const row = listRows(content).find(
      (candidate) =>
        codec.decode(candidate.id, { clinicId, conversationId, now })
          ?.entityId === entityId,
    );
    if (row === undefined) throw new Error(`Expected row for ${entityId}.`);
    return row;
  }

  function buttonByAction(
    content: ReturnType<typeof outboundMessageContentSchema.parse>,
    action: string,
  ) {
    const button = buttons(content).find(
      (candidate) =>
        codec.decode(candidate.id, { clinicId, conversationId, now })
          ?.action === action,
    );
    if (button === undefined) throw new Error(`Expected button ${action}.`);
    return button;
  }

  function rowByAction(
    content: ReturnType<typeof outboundMessageContentSchema.parse>,
    action: string,
  ) {
    const row = listRows(content).find(
      (candidate) =>
        codec.decode(candidate.id, { clinicId, conversationId, now })
          ?.action === action,
    );
    if (row === undefined) throw new Error(`Expected row action ${action}.`);
    return row;
  }

  async function resetConversation(): Promise<void> {
    await database.client.conversation.update({
      data: {
        botContextJson: createConversationContext(now),
        botState: 'ROOT_MENU',
        mode: 'BOT',
      },
      where: { id: conversationId },
    });
  }

  function state() {
    return database.client.conversation.findUniqueOrThrow({
      where: { id: conversationId },
    });
  }
});

function interactive(
  content: ReturnType<typeof outboundMessageContentSchema.parse>,
) {
  if (content.type !== 'INTERACTIVE')
    throw new Error('Expected interactive content.');
  return content;
}

function listRows(
  content: ReturnType<typeof outboundMessageContentSchema.parse>,
) {
  const parsed = interactive(content);
  if (parsed.action.type !== 'LIST') throw new Error('Expected a list.');
  return parsed.action.sections.flatMap((section) => section.rows);
}

function buttons(
  content: ReturnType<typeof outboundMessageContentSchema.parse>,
) {
  const parsed = interactive(content);
  if (parsed.action.type !== 'BUTTONS') throw new Error('Expected buttons.');
  return parsed.action.buttons;
}

function messageText(
  content: ReturnType<typeof outboundMessageContentSchema.parse>,
) {
  if (content.type === 'TEXT') return content.text;
  if (content.type === 'INTERACTIVE') return content.body;
  throw new Error('Expected patient-visible text content.');
}

function bookingContext(conversation: { botContextJson: unknown }) {
  const parsed = conversation.botContextJson as {
    bookingDraft: {
      date: string | null;
      doctorId: string | null;
      quotedCurrency: string | null;
      quotedDurationMinutes: number | null;
      quotedFeeMinor: number | null;
      serviceId: string | null;
      slotStart: string | null;
    };
  };
  return parsed;
}
