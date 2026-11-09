import { randomUUID } from 'node:crypto';

import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { DateTime } from 'luxon';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import {
  appointmentSchema,
  authResponseSchema,
  availabilityResponseSchema,
  earliestAvailabilityResponseSchema,
} from '@clinic/contracts';

import { AppModule } from '../src/app.module.js';
import { configureApplication } from '../src/app.setup.js';
import { PasswordHasher } from '../src/auth/password-hasher.service.js';
import { DatabaseService } from '../src/database/database.service.js';

if (process.env.DATABASE_URL === undefined) {
  throw new Error(
    'DATABASE_URL is required for availability integration tests.',
  );
}
process.env.AUTH_SECRET = 'test-only-auth-secret-at-least-32-characters';

describe('availability', () => {
  let app: INestApplication;
  let database: DatabaseService;
  let clinicId: string;
  let otherClinicId: string;
  let doctorId: string;
  let secondDoctorId: string;
  let otherDoctorId: string;
  let serviceId: string;
  let ownerId: string;
  let patientId: string;
  let accessToken: string;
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
          defaultBookingHorizonDays: 30,
          defaultLeadTimeMinutes: 0,
          name: 'Availability Clinic A',
          slug: `availability-a-${suffix}`,
          timezone: 'UTC',
        },
      });
      const otherClinic = await transaction.clinic.create({
        data: {
          currency: 'USD',
          entitlementMode: 'LEGACY_FULL_ACCESS',
          name: 'Availability Clinic B',
          slug: `availability-b-${suffix}`,
          timezone: 'UTC',
        },
      });
      const owner = await transaction.user.create({
        data: {
          email: `availability-owner-${suffix}@example.test`,
          emailVerifiedAt: new Date(),
          name: 'Availability Owner',
          passwordHash,
        },
      });
      await transaction.clinicUser.create({
        data: { clinicId: clinic.id, role: 'OWNER', userId: owner.id },
      });
      const service = await transaction.service.create({
        data: {
          clinicId: clinic.id,
          currency: 'USD',
          durationMinutes: 30,
          name: 'Availability Consultation',
        },
      });
      const doctor = await transaction.doctor.create({
        data: {
          clinicId: clinic.id,
          consultationFeeMinor: 10_000,
          currency: 'USD',
          defaultSlotDurationMinutes: 30,
          name: 'Doctor Beta',
          scheduleMode: 'CUSTOM',
        },
      });
      const secondDoctor = await transaction.doctor.create({
        data: {
          clinicId: clinic.id,
          consultationFeeMinor: 10_000,
          currency: 'USD',
          defaultSlotDurationMinutes: 30,
          name: 'Doctor Alpha',
          scheduleMode: 'CUSTOM',
        },
      });
      const otherDoctor = await transaction.doctor.create({
        data: {
          clinicId: otherClinic.id,
          consultationFeeMinor: 10_000,
          currency: 'USD',
          defaultSlotDurationMinutes: 30,
          name: 'Other Tenant Doctor',
          scheduleMode: 'CUSTOM',
        },
      });
      await transaction.doctorService.createMany({
        data: [
          {
            clinicId: clinic.id,
            doctorId: doctor.id,
            durationOverrideMinutes: 45,
            serviceId: service.id,
          },
          {
            clinicId: clinic.id,
            doctorId: secondDoctor.id,
            serviceId: service.id,
          },
        ],
      });
      await transaction.doctorWeeklySchedule.createMany({
        data: [
          {
            clinicId: clinic.id,
            doctorId: doctor.id,
            endLocalTime: new Date('1970-01-01T12:00:00.000Z'),
            startLocalTime: new Date('1970-01-01T09:00:00.000Z'),
            weekday,
          },
          {
            clinicId: clinic.id,
            doctorId: secondDoctor.id,
            endLocalTime: new Date('1970-01-01T10:00:00.000Z'),
            startLocalTime: new Date('1970-01-01T09:00:00.000Z'),
            weekday,
          },
        ],
      });
      const patient = await transaction.patient.create({
        data: {
          clinicId: clinic.id,
          whatsappE164: `+1555${suffix.slice(0, 7)}`,
        },
      });
      await transaction.appointment.createMany({
        data: [
          {
            bookingReference: `AVL-${suffix.slice(0, 8)}-A`,
            currency: 'USD',
            feeMinor: 5000,
            clinicId: clinic.id,
            doctorId: doctor.id,
            endAt: new Date(`${localDate}T09:45:00.000Z`),
            patientId: patient.id,
            serviceId: service.id,
            source: 'ADMIN',
            startAt: new Date(`${localDate}T09:00:00.000Z`),
            status: 'CONFIRMED',
            timezone: 'UTC',
          },
          {
            bookingReference: `AVL-${suffix.slice(0, 8)}-B`,
            currency: 'USD',
            feeMinor: 5000,
            clinicId: clinic.id,
            doctorId: doctor.id,
            endAt: new Date(`${localDate}T10:30:00.000Z`),
            patientId: patient.id,
            serviceId: service.id,
            source: 'ADMIN',
            startAt: new Date(`${localDate}T09:45:00.000Z`),
            status: 'CANCELLED',
            timezone: 'UTC',
          },
        ],
      });
      return {
        clinic,
        doctor,
        otherClinic,
        otherDoctor,
        owner,
        patient,
        secondDoctor,
        service,
      };
    });
    clinicId = created.clinic.id;
    otherClinicId = created.otherClinic.id;
    doctorId = created.doctor.id;
    secondDoctorId = created.secondDoctor.id;
    otherDoctorId = created.otherDoctor.id;
    serviceId = created.service.id;
    ownerId = created.owner.id;
    patientId = created.patient.id;

    const login = await request(app.getHttpServer())
      .post('/api/v1/auth/login')
      .send({ identifier: created.owner.email, password })
      .expect(200);
    accessToken = authResponseSchema.parse(login.body).accessToken;
  });

  afterAll(async () => {
    await database.client.auditLog.deleteMany({ where: { clinicId } });
    await database.client.appointment.deleteMany({ where: { clinicId } });
    await database.client.patient.delete({ where: { id: patientId } });
    await database.client.user.delete({ where: { id: ownerId } });
    await database.client.clinic.deleteMany({
      where: { id: { in: [clinicId, otherClinicId] } },
    });
    await app.close();
  });

  function get(path: string) {
    return request(app.getHttpServer())
      .get(path)
      .set('Authorization', `Bearer ${accessToken}`)
      .set('X-Clinic-Id', clinicId);
  }

  it('uses service duration overrides and current blocking appointments', async () => {
    const response = await get('/api/v1/availability')
      .query({ date: localDate, doctorId, serviceId })
      .expect(200);
    const availability = availabilityResponseSchema.parse(response.body);
    expect(availability.slots.map((slot) => slot.startLocalTime)).toEqual([
      '09:45',
      '10:30',
      '11:15',
    ]);
    expect(
      availability.slots.every((slot) => slot.durationMinutes === 45),
    ).toBe(true);
  });

  it('returns earliest service slots across assigned doctors in stable order', async () => {
    const response = await get('/api/v1/availability/earliest')
      .query({ dateFrom: localDate, serviceId })
      .expect(200);
    const availability = earliestAvailabilityResponseSchema.parse(
      response.body,
    );
    expect(availability.slots[0]).toMatchObject({
      doctorId: secondDoctorId,
      doctorName: 'Doctor Alpha',
      startLocalTime: '09:00',
    });
    expect(
      availability.slots.filter((slot) => slot.localDate === localDate),
    ).toHaveLength(5);
    expect(availability.slots).toHaveLength(20);
  });

  it('can return the next slot for one clinic doctor', async () => {
    const response = await get('/api/v1/availability/earliest')
      .query({ dateFrom: localDate, doctorId, serviceId })
      .expect(200);
    const availability = earliestAvailabilityResponseSchema.parse(
      response.body,
    );
    expect(availability.slots.length).toBeGreaterThan(0);
    expect(availability.slots.every((slot) => slot.doctorId === doctorId)).toBe(
      true,
    );
  });

  it('does not expose another clinic doctor through earliest availability', async () => {
    const response = await get('/api/v1/availability/earliest')
      .query({ dateFrom: localDate, doctorId: otherDoctorId, serviceId })
      .expect(200);
    expect(
      earliestAvailabilityResponseSchema.parse(response.body).slots,
    ).toEqual([]);
  });

  it('returns no service slots after service deactivation', async () => {
    await database.client.service.update({
      data: { isActive: false },
      where: { id: serviceId },
    });
    const direct = availabilityResponseSchema.parse(
      (
        await get('/api/v1/availability')
          .query({ date: localDate, doctorId, serviceId })
          .expect(200)
      ).body,
    );
    expect(direct.slots).toEqual([]);
    await database.client.service.update({
      data: { isActive: true },
      where: { id: serviceId },
    });
  });

  it('does not expose another clinic doctor through availability', async () => {
    const missing = await get('/api/v1/availability')
      .query({ date: localDate, doctorId: otherDoctorId })
      .expect(404);
    expect(missing.body).toMatchObject({ code: 'RESOURCE_NOT_FOUND' });
  });

  it('keeps displayed availability aligned with appointment fee, duration, and schedule validation', async () => {
    const response = await get('/api/v1/availability')
      .query({ date: localDate, doctorId, serviceId })
      .expect(200);
    const availability = availabilityResponseSchema.parse(response.body);
    const slot = availability.slots[0];
    if (slot === undefined) throw new Error('Expected an available slot.');

    const created = appointmentSchema.parse(
      (
        await request(app.getHttpServer())
          .post('/api/v1/appointments')
          .set('Authorization', `Bearer ${accessToken}`)
          .set('X-Clinic-Id', clinicId)
          .send({
            doctorId,
            patientId,
            serviceId,
            startAt: slot.startAt,
          })
          .expect(201)
      ).body,
    );
    try {
      expect(created.startAt).toBe(slot.startAt);
      expect(created.feeMinor).toBe(10_000);
      expect(
        DateTime.fromISO(created.endAt).diff(
          DateTime.fromISO(created.startAt),
          'minutes',
        ).minutes,
      ).toBe(slot.durationMinutes);
      expect(slot.durationMinutes).toBe(45);
    } finally {
      await database.client.appointment.delete({ where: { id: created.id } });
    }
  });

  it('uses service fee and duration consistently in availability and creation', async () => {
    await database.client.$transaction([
      database.client.service.update({
        data: { durationMinutes: 30, feeMinor: 6_500 },
        where: { id: serviceId },
      }),
      database.client.doctorService.update({
        data: { durationOverrideMinutes: null, feeOverrideMinor: null },
        where: { doctorId_serviceId: { doctorId, serviceId } },
      }),
    ]);
    let appointmentId: string | undefined;
    try {
      const availability = availabilityResponseSchema.parse(
        (
          await get('/api/v1/availability')
            .query({ date: localDate, doctorId, serviceId })
            .expect(200)
        ).body,
      );
      const slot = availability.slots[0];
      if (slot === undefined) throw new Error('Expected a service slot.');
      const appointment = await createFromSlot(slot.startAt);
      appointmentId = appointment.id;
      expect(slot.durationMinutes).toBe(30);
      expect(appointment.feeMinor).toBe(6_500);
      expect(appointmentDurationMinutes(appointment)).toBe(30);
    } finally {
      if (appointmentId !== undefined) {
        await database.client.appointment.delete({
          where: { id: appointmentId },
        });
      }
      await restoreTerms();
    }
  });

  it('uses doctor-service overrides consistently in availability and creation', async () => {
    await database.client.$transaction([
      database.client.service.update({
        data: { durationMinutes: 30, feeMinor: 6_500 },
        where: { id: serviceId },
      }),
      database.client.doctorService.update({
        data: { durationOverrideMinutes: 60, feeOverrideMinor: 7_200 },
        where: { doctorId_serviceId: { doctorId, serviceId } },
      }),
    ]);
    let appointmentId: string | undefined;
    try {
      const availability = availabilityResponseSchema.parse(
        (
          await get('/api/v1/availability')
            .query({ date: localDate, doctorId, serviceId })
            .expect(200)
        ).body,
      );
      const slot = availability.slots[0];
      if (slot === undefined) throw new Error('Expected an override slot.');
      const appointment = await createFromSlot(slot.startAt);
      appointmentId = appointment.id;
      expect(slot.durationMinutes).toBe(60);
      expect(appointment.feeMinor).toBe(7_200);
      expect(appointmentDurationMinutes(appointment)).toBe(60);
    } finally {
      if (appointmentId !== undefined) {
        await database.client.appointment.delete({
          where: { id: appointmentId },
        });
      }
      await restoreTerms();
    }
  });

  async function createFromSlot(startAt: string) {
    return appointmentSchema.parse(
      (
        await request(app.getHttpServer())
          .post('/api/v1/appointments')
          .set('Authorization', `Bearer ${accessToken}`)
          .set('X-Clinic-Id', clinicId)
          .send({ doctorId, patientId, serviceId, startAt })
          .expect(201)
      ).body,
    );
  }

  function appointmentDurationMinutes(
    appointment: ReturnType<typeof appointmentSchema.parse>,
  ) {
    return DateTime.fromISO(appointment.endAt).diff(
      DateTime.fromISO(appointment.startAt),
      'minutes',
    ).minutes;
  }

  async function restoreTerms() {
    await database.client.$transaction([
      database.client.service.update({
        data: { durationMinutes: 30, feeMinor: null },
        where: { id: serviceId },
      }),
      database.client.doctorService.update({
        data: { durationOverrideMinutes: 45, feeOverrideMinor: null },
        where: { doctorId_serviceId: { doctorId, serviceId } },
      }),
    ]);
  }
});
