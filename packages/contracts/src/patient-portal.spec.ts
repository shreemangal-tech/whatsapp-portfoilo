import { randomBytes, randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';

import {
  appointmentNotificationStatusSchema,
  patientPortalAppointmentSchema,
  portalCancelPrepareSchema,
  portalCommitSchema,
  portalExchangeSchema,
  portalIdempotencyKeySchema,
  portalReschedulePrepareSchema,
  portalVerifyCodeSchema,
} from './patient-portal.js';
import { createAppointmentSchema } from './appointment.js';
import { createDoctorSchema } from './catalog.js';
import {
  patientQueueStatusSchema,
  tokenQueueEntryStatusSchema,
  tokenQueueSessionSchema,
} from './token-queue.js';

describe('patient portal foundation contracts', () => {
  it('distinguishes notification workflow state from WhatsApp delivery state', () => {
    expect(
      appointmentNotificationStatusSchema.parse({
        attempts: 1,
        deliveryStatus: 'DELIVERED',
        failureCode: null,
        notificationId: randomUUID(),
        status: 'SENT',
        updatedAt: new Date().toISOString(),
      }).deliveryStatus,
    ).toBe('DELIVERED');
  });

  it('accepts canonical 256-bit credentials and rejects weak or malformed values', () => {
    for (let index = 0; index < 20; index += 1) {
      expect(
        portalExchangeSchema.safeParse({
          portalToken: randomBytes(32).toString('base64url'),
        }).success,
      ).toBe(true);
    }
    for (const portalToken of [
      randomUUID(),
      'a'.repeat(42),
      'a'.repeat(44),
      'a'.repeat(43),
      `${'a'.repeat(42)}=`,
    ]) {
      expect(portalExchangeSchema.safeParse({ portalToken }).success).toBe(
        false,
      );
    }
  });

  it.each(['clinicId', 'patientId', 'appointmentId'])(
    'rejects client authority field %s',
    (field) => {
      expect(
        portalExchangeSchema.safeParse({
          portalToken: randomBytes(32).toString('base64url'),
          [field]: randomUUID(),
        }).success,
      ).toBe(false);
      expect(
        portalCancelPrepareSchema.safeParse({ [field]: randomUUID() }).success,
      ).toBe(false);
      expect(
        portalCommitSchema.safeParse({
          intentId: randomUUID(),
          [field]: randomUUID(),
        }).success,
      ).toBe(false);
    },
  );

  it('keeps codes as six-character strings and validates idempotency headers', () => {
    expect(
      portalVerifyCodeSchema.safeParse({
        challengeId: randomUUID(),
        code: '001234',
      }).success,
    ).toBe(true);
    for (const code of [123456, '12345', '1234567', 'abcdef']) {
      expect(
        portalVerifyCodeSchema.safeParse({ challengeId: randomUUID(), code })
          .success,
      ).toBe(false);
    }
    expect(portalIdempotencyKeySchema.safeParse(randomUUID()).success).toBe(
      true,
    );
    expect(portalIdempotencyKeySchema.safeParse('repeat').success).toBe(false);
  });

  it('requires exactly one mode-specific reschedule target', () => {
    const slot = {
      bookingMode: 'TIME_SLOT',
      startAt: '2026-09-10T09:00:00.000Z',
    };
    const queue = { bookingMode: 'TOKEN_QUEUE', queueSessionId: randomUUID() };
    for (const target of [slot, queue])
      expect(portalReschedulePrepareSchema.safeParse({ target }).success).toBe(
        true,
      );
    for (const target of [
      { bookingMode: 'TIME_SLOT' },
      { ...slot, queueSessionId: randomUUID() },
      { ...queue, startAt: slot.startAt },
    ]) {
      expect(portalReschedulePrepareSchema.safeParse({ target }).success).toBe(
        false,
      );
    }
  });

  it('does not expose booking mode writes through existing endpoints', () => {
    expect(createDoctorSchema.shape).not.toHaveProperty('bookingMode');
    expect(createAppointmentSchema.shape).not.toHaveProperty('bookingMode');
  });

  it('keeps patient reads minimal and consistent with the appointment mode', () => {
    const read = {
      appointment: {
        bookingReference: 'TEST',
        status: 'CONFIRMED',
        bookingMode: 'TIME_SLOT',
        localDate: '2026-09-10',
        timeSlot: { startLocalTime: '09:00', endLocalTime: '09:30' },
        tokenSession: null,
        token: null,
        service: null,
        doctor: { name: 'Test doctor', specialization: null },
        clinic: {
          name: 'Test clinic',
          phone: null,
          address: null,
          latitude: null,
          longitude: null,
        },
        patient: { displayName: 'Test P.', maskedWhatsapp: '••••••1234' },
      },
      capabilities: {
        canCancel: false,
        canReschedule: false,
        requiresStepUp: true,
      },
      lastUpdatedAt: '2026-09-10T09:00:00.000Z',
    };
    expect(patientPortalAppointmentSchema.safeParse(read).success).toBe(true);
    for (const patient of [
      { ...read.appointment.patient, whatsappE164: '+15555551234' },
      { ...read.appointment.patient, maskedWhatsapp: '+15555551234' },
    ]) {
      expect(
        patientPortalAppointmentSchema.safeParse({
          ...read,
          appointment: { ...read.appointment, patient },
        }).success,
      ).toBe(false);
    }
    expect(
      patientPortalAppointmentSchema.safeParse({
        ...read,
        appointment: { ...read.appointment, bookingMode: 'TOKEN_QUEUE' },
      }).success,
    ).toBe(false);
    const queueRead = {
      ...read,
      appointment: {
        ...read.appointment,
        bookingMode: 'TOKEN_QUEUE',
        timeSlot: null,
        tokenSession: read.appointment.timeSlot,
        token: {
          yourTokenNumber: 12,
          currentTokenNumber: 7,
          patientsAhead: 3,
          queueStatus: 'OPEN',
        },
      },
    };
    expect(patientPortalAppointmentSchema.safeParse(queueRead).success).toBe(
      true,
    );
  });

  it('validates queue counters, lifecycle vocabulary, and session ranges', () => {
    expect(tokenQueueEntryStatusSchema.safeParse('SKIPPED').success).toBe(
      false,
    );
    expect(
      patientQueueStatusSchema.safeParse({
        yourTokenNumber: 0,
        currentTokenNumber: null,
        patientsAhead: -1,
        queueStatus: 'OPEN',
      }).success,
    ).toBe(false);
    const session = {
      id: randomUUID(),
      doctorId: randomUUID(),
      localDate: '2026-09-10',
      timezone: 'Asia/Kolkata',
      startsAt: '2026-09-10T03:30:00.000Z',
      endsAt: '2026-09-10T07:30:00.000Z',
      nextTokenNumber: 1,
      status: 'OPEN',
      closedAt: null,
    };
    expect(tokenQueueSessionSchema.safeParse(session).success).toBe(true);
    expect(
      tokenQueueSessionSchema.safeParse({
        ...session,
        endsAt: session.startsAt,
      }).success,
    ).toBe(false);
    expect(
      tokenQueueSessionSchema.safeParse({
        ...session,
        endsAt: '2026-09-10T03:30:00Z',
      }).success,
    ).toBe(false);
  });
});
