import { randomUUID } from 'node:crypto';

import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { DateTime } from 'luxon';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { appointmentSchema, authResponseSchema } from '@clinic/contracts';

import { AppModule } from '../src/app.module.js';
import { configureApplication } from '../src/app.setup.js';
import { PasswordHasher } from '../src/auth/password-hasher.service.js';
import { DatabaseService } from '../src/database/database.service.js';

if (process.env.DATABASE_URL === undefined) {
  throw new Error(
    'DATABASE_URL is required for appointment integration tests.',
  );
}
process.env.AUTH_SECRET = 'test-only-auth-secret-at-least-32-characters';

describe('appointment lifecycle', () => {
  let app: INestApplication;
  let database: DatabaseService;
  let clinicId: string;
  let otherClinicId: string;
  let doctorId: string;
  let otherDoctorId: string;
  let serviceId: string;
  let patientId: string;
  let secondPatientId: string;
  let otherPatientId: string;
  let ownerId: string;
  let accessToken: string;
  let firstAppointmentId: string;
  let secondAppointmentId: string;
  let replacementAppointmentId: string;
  const suffix = randomUUID();
  const localDate = DateTime.utc().plus({ days: 2 }).toISODate();

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();
    app = moduleRef.createNestApplication();
    configureApplication(app);
    await app.init();
    database = app.get(DatabaseService);
    const password = 'correct horse battery staple';
    const passwordHash = await new PasswordHasher().hash(password);
    const weekday = DateTime.fromISO(localDate, { zone: 'UTC' }).weekday % 7;
    const created = await database.client.$transaction(async (transaction) => {
      const clinic = await transaction.clinic.create({
        data: {
          currency: 'USD',
          entitlementMode: 'LEGACY_FULL_ACCESS',
          defaultLeadTimeMinutes: 0,
          name: 'Appointment Clinic A',
          slug: `appointment-a-${suffix}`,
          timezone: 'UTC',
        },
      });
      const otherClinic = await transaction.clinic.create({
        data: {
          currency: 'USD',
          entitlementMode: 'LEGACY_FULL_ACCESS',
          name: 'Appointment Clinic B',
          slug: `appointment-b-${suffix}`,
          timezone: 'UTC',
        },
      });
      const owner = await transaction.user.create({
        data: {
          email: `appointment-owner-${suffix}@example.test`,
          emailVerifiedAt: new Date(),
          name: 'Appointment Owner',
          passwordHash,
        },
      });
      await transaction.clinicUser.create({
        data: { clinicId: clinic.id, role: 'OWNER', userId: owner.id },
      });
      const doctor = await transaction.doctor.create({
        data: {
          clinicId: clinic.id,
          consultationFeeMinor: 10_000,
          currency: 'USD',
          defaultSlotDurationMinutes: 30,
          name: 'Appointment Doctor',
          scheduleMode: 'CUSTOM',
        },
      });
      const otherDoctor = await transaction.doctor.create({
        data: {
          clinicId: otherClinic.id,
          consultationFeeMinor: 10_000,
          currency: 'USD',
          defaultSlotDurationMinutes: 30,
          name: 'Other Appointment Doctor',
          scheduleMode: 'CUSTOM',
        },
      });
      const service = await transaction.service.create({
        data: {
          clinicId: clinic.id,
          currency: 'USD',
          durationMinutes: 30,
          name: 'Appointment Consultation',
        },
      });
      await transaction.doctorService.create({
        data: {
          clinicId: clinic.id,
          doctorId: doctor.id,
          serviceId: service.id,
        },
      });
      await transaction.doctorWeeklySchedule.create({
        data: {
          clinicId: clinic.id,
          doctorId: doctor.id,
          endLocalTime: new Date('1970-01-01T12:00:00.000Z'),
          startLocalTime: new Date('1970-01-01T09:00:00.000Z'),
          weekday,
        },
      });
      const patient = await transaction.patient.create({
        data: {
          clinicId: clinic.id,
          whatsappE164: `+1666${suffix.slice(0, 7)}`,
        },
      });
      const secondPatient = await transaction.patient.create({
        data: {
          clinicId: clinic.id,
          whatsappE164: `+1777${suffix.slice(0, 7)}`,
        },
      });
      const otherPatient = await transaction.patient.create({
        data: {
          clinicId: otherClinic.id,
          whatsappE164: `+1888${suffix.slice(0, 7)}`,
        },
      });
      return {
        clinic,
        doctor,
        otherClinic,
        otherDoctor,
        otherPatient,
        owner,
        patient,
        secondPatient,
        service,
      };
    });
    clinicId = created.clinic.id;
    otherClinicId = created.otherClinic.id;
    doctorId = created.doctor.id;
    otherDoctorId = created.otherDoctor.id;
    serviceId = created.service.id;
    patientId = created.patient.id;
    secondPatientId = created.secondPatient.id;
    otherPatientId = created.otherPatient.id;
    ownerId = created.owner.id;
    const login = await request(app.getHttpServer())
      .post('/api/v1/auth/login')
      .send({ identifier: created.owner.email, password })
      .expect(200);
    accessToken = authResponseSchema.parse(login.body).accessToken;
  });

  afterAll(async () => {
    await database.client.auditLog.deleteMany({ where: { clinicId } });
    await database.client.appointment.deleteMany({ where: { clinicId } });
    await database.client.patient.deleteMany({
      where: { id: { in: [patientId, secondPatientId] } },
    });
    await database.client.user.delete({ where: { id: ownerId } });
    await database.client.clinic.deleteMany({
      where: { id: { in: [clinicId, otherClinicId] } },
    });
    await app.close();
  });

  function api(method: 'get' | 'post', path: string) {
    return request(app.getHttpServer())
      [method](path)
      .set('Authorization', `Bearer ${accessToken}`)
      .set('X-Clinic-Id', clinicId);
  }

  async function createAt(
    startLocalTime: string,
    selectedPatientId = patientId,
  ) {
    const response = await api('post', '/api/v1/appointments')
      .send({
        doctorId,
        patientId: selectedPatientId,
        serviceId,
        startAt: `${localDate}T${startLocalTime}:00.000Z`,
      })
      .expect(201);
    return appointmentSchema.parse(response.body);
  }

  it('filters the appointment board by booking reference and patient mobile', async () => {
    const markerId = randomUUID();
    const bookingReference = `SEARCH-${suffix}`;
    await database.client.appointment.create({
      data: {
        bookingReference,
        clinicId,
        currency: 'USD',
        doctorId,
        endAt: new Date(`${localDate}T15:30:00.000Z`),
        feeMinor: 10_000,
        id: markerId,
        patientId: secondPatientId,
        serviceId,
        source: 'ADMIN',
        startAt: new Date(`${localDate}T15:00:00.000Z`),
        status: 'CANCELLED',
        timezone: 'UTC',
      },
    });
    const patient = await database.client.patient.findUniqueOrThrow({
      where: { id: secondPatientId },
    });

    for (const search of [
      bookingReference.toLowerCase(),
      patient.whatsappE164,
    ]) {
      const response = await api('get', '/api/v1/appointments')
        .query({ dateFrom: localDate, dateTo: localDate, search })
        .expect(200);
      const records = appointmentSchema.array().parse(response.body);
      expect(records.map(({ id }) => id)).toContain(markerId);
    }

    const noMatch = await api('get', '/api/v1/appointments')
      .query({
        dateFrom: localDate,
        dateTo: localDate,
        search: 'definitely-not-present',
      })
      .expect(200);
    expect(appointmentSchema.array().parse(noMatch.body)).toEqual([]);
  });
  it('retrieves appointments beyond the former 500-row cap', async () => {
    const pageDate = '2035-01-15';
    const markerId = randomUUID();
    const appointments = Array.from({ length: 501 }, (_, index) => ({
      bookingReference: `PAGE-${suffix}-${String(index).padStart(3, '0')}`,
      clinicId,
      currency: 'USD',
      doctorId,
      endAt: new Date(`${pageDate}T10:30:00.000Z`),
      feeMinor: 10_000,
      id: index === 500 ? markerId : randomUUID(),
      patientId,
      serviceId,
      source: 'ADMIN' as const,
      startAt: new Date(`${pageDate}T10:00:00.000Z`),
      status: 'CANCELLED' as const,
      timezone: 'UTC',
    }));
    await database.client.appointment.createMany({ data: appointments });

    const retrieved: string[] = [];
    let cursor: string | undefined;
    do {
      const query = new URLSearchParams({
        dateFrom: pageDate,
        dateTo: pageDate,
        limit: '100',
      });
      if (cursor !== undefined) query.set('cursor', cursor);
      const page = appointmentSchema
        .array()
        .parse(
          (
            await api('get', `/api/v1/appointments?${query.toString()}`).expect(
              200,
            )
          ).body,
        );
      retrieved.push(...page.map(({ id }) => id));
      cursor = page.length === 100 ? page.at(-1)?.id : undefined;
    } while (cursor !== undefined);

    expect(retrieved).toHaveLength(501);
    expect(retrieved).toContain(markerId);
  });

  it('rejects appointment creation when the service is missing', async () => {
    const response = await api('post', '/api/v1/appointments')
      .send({
        doctorId,
        patientId,
        startAt: `${localDate}T09:30:00.000Z`,
      })
      .expect(400);
    expect(response.body).toMatchObject({
      code: 'INVALID_APPOINTMENT_INPUT',
      message: 'Appointment data is invalid.',
    });
  });

  it('creates confirmed appointments only from freshly validated slots', async () => {
    const first = await createAt('09:00');
    const second = await createAt('10:00', secondPatientId);
    firstAppointmentId = first.id;
    secondAppointmentId = second.id;
    expect(first).toMatchObject({
      createdByUserId: ownerId,
      doctor: { id: doctorId },
      patient: { id: patientId },
      source: 'ADMIN',
      status: 'CONFIRMED',
    });
    expect(first.bookingReference).toMatch(/^APT-\d{8}-[A-F0-9]{10}$/);
    expect(first.events.map((event) => event.eventType)).toEqual([
      'APPOINTMENT_CREATED',
    ]);
    expect(
      await database.client.reminderRecord.findMany({
        where: { appointmentId: first.id },
      }),
    ).toEqual([
      expect.objectContaining({
        clinicId,
        reminderType: '24_HOUR',
        status: 'SCHEDULED',
      }),
    ]);
  });

  it('rejects a stale or overlapping slot and cross-clinic resources', async () => {
    const unavailable = await api('post', '/api/v1/appointments')
      .send({
        doctorId,
        patientId: secondPatientId,
        serviceId,
        startAt: `${localDate}T09:00:00.000Z`,
      })
      .expect(409);
    expect(unavailable.body).toMatchObject({ code: 'SLOT_UNAVAILABLE' });

    const crossTenant = await api('post', '/api/v1/appointments')
      .send({
        doctorId,
        patientId: otherPatientId,
        serviceId,
        startAt: `${localDate}T10:30:00.000Z`,
      })
      .expect(404);
    expect(crossTenant.body).toMatchObject({ code: 'RESOURCE_NOT_FOUND' });
  });

  it('reschedules atomically and releases the previous slot', async () => {
    const rescheduled = appointmentSchema.parse(
      (
        await api(
          'post',
          `/api/v1/appointments/${secondAppointmentId}/reschedule`,
        )
          .send({ startAt: `${localDate}T10:30:00.000Z` })
          .expect(201)
      ).body,
    );
    expect(rescheduled.startAt).toBe(`${localDate}T10:30:00.000Z`);
    expect(rescheduled.events.map((event) => event.eventType)).toContain(
      'APPOINTMENT_RESCHEDULED',
    );
    const rescheduledReminders = await database.client.reminderRecord.findMany({
      orderBy: { scheduledFor: 'asc' },
      where: { appointmentId: secondAppointmentId },
    });
    expect(rescheduledReminders.map((reminder) => reminder.status)).toEqual([
      'CANCELLED',
      'SCHEDULED',
    ]);
    const replacement = await createAt('10:00');
    replacementAppointmentId = replacement.id;
  });

  it('cancels, reopens the slot, and enforces terminal transitions', async () => {
    const cancelled = appointmentSchema.parse(
      (
        await api('post', `/api/v1/appointments/${firstAppointmentId}/cancel`)
          .send({ reason: 'Patient requested cancellation' })
          .expect(201)
      ).body,
    );
    expect(cancelled).toMatchObject({
      cancellationReason: 'Patient requested cancellation',
      status: 'CANCELLED',
    });
    expect(cancelled.cancelledAt).not.toBeNull();
    expect(
      await database.client.reminderRecord.count({
        where: { appointmentId: firstAppointmentId, status: 'SCHEDULED' },
      }),
    ).toBe(0);

    const reopened = await createAt('09:00', secondPatientId);
    const completed = appointmentSchema.parse(
      (
        await api(
          'post',
          `/api/v1/appointments/${reopened.id}/complete`,
        ).expect(201)
      ).body,
    );
    expect(completed.status).toBe('COMPLETED');
    const denied = await api(
      'post',
      `/api/v1/appointments/${reopened.id}/cancel`,
    )
      .send({})
      .expect(409);
    expect(denied.body).toMatchObject({
      code: 'INVALID_APPOINTMENT_TRANSITION',
    });
  });

  it('lists scoped history and hides another clinic appointment identifiers', async () => {
    const list = await api('get', '/api/v1/appointments')
      .query({ dateFrom: localDate, dateTo: localDate, doctorId })
      .expect(200);
    const appointments = appointmentSchema.array().parse(list.body);
    expect(appointments.map((appointment) => appointment.id)).toEqual(
      expect.arrayContaining([
        firstAppointmentId,
        secondAppointmentId,
        replacementAppointmentId,
      ]),
    );
    const missing = await api(
      'get',
      `/api/v1/appointments/${otherDoctorId}`,
    ).expect(404);
    expect(missing.body).toMatchObject({ code: 'APPOINTMENT_NOT_FOUND' });

    const auditActions = await database.client.auditLog.findMany({
      select: { action: true },
      where: { clinicId },
    });
    expect(auditActions.map((event) => event.action)).toEqual(
      expect.arrayContaining([
        'APPOINTMENT_CREATED',
        'APPOINTMENT_RESCHEDULED',
        'APPOINTMENT_CANCELLED',
        'APPOINTMENT_COMPLETED',
      ]),
    );
  });
});
