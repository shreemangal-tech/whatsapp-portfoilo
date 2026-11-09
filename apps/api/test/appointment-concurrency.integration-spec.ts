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
    'DATABASE_URL is required for appointment concurrency integration tests.',
  );
}
process.env.AUTH_SECRET = 'test-only-auth-secret-at-least-32-characters';

describe('appointment scheduling concurrency', () => {
  let app: INestApplication;
  let secondApp: INestApplication;
  let database: DatabaseService;
  let clinicId: string;
  let doctorId: string;
  let serviceId: string;
  let ownerId: string;
  let accessToken: string;
  let patientIds: string[];
  const suffix = randomUUID();
  const localDate = DateTime.utc().plus({ days: 3 }).toISODate();

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();
    app = moduleRef.createNestApplication();
    configureApplication(app);
    await app.init();
    database = app.get(DatabaseService);
    const secondModuleRef = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();
    secondApp = secondModuleRef.createNestApplication();
    configureApplication(secondApp);
    await secondApp.init();

    const password = 'correct horse battery staple';
    const passwordHash = await new PasswordHasher().hash(password);
    const weekday = DateTime.fromISO(localDate, { zone: 'UTC' }).weekday % 7;
    const created = await database.client.$transaction(async (transaction) => {
      const clinic = await transaction.clinic.create({
        data: {
          currency: 'USD',
          entitlementMode: 'LEGACY_FULL_ACCESS',
          defaultLeadTimeMinutes: 0,
          name: 'Concurrency Clinic',
          slug: `concurrency-${suffix}`,
          timezone: 'UTC',
        },
      });
      const owner = await transaction.user.create({
        data: {
          email: `concurrency-owner-${suffix}@example.test`,
          emailVerifiedAt: new Date(),
          name: 'Concurrency Owner',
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
          name: 'Concurrency Doctor',
          scheduleMode: 'CUSTOM',
        },
      });
      const service = await transaction.service.create({
        data: {
          clinicId: clinic.id,
          currency: 'USD',
          durationMinutes: 30,
          name: 'Concurrency Consultation',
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
          endLocalTime: new Date('1970-01-01T13:00:00.000Z'),
          startLocalTime: new Date('1970-01-01T09:00:00.000Z'),
          weekday,
        },
      });
      const patients = [];
      for (const index of Array.from({ length: 50 }, (_, value) => value)) {
        patients.push(
          await transaction.patient.create({
            data: {
              clinicId: clinic.id,
              name: `Concurrency Patient ${(index + 1).toString()}`,
              whatsappE164: `+1555${index.toString().padStart(3, '0')}${suffix.slice(0, 4)}`,
            },
          }),
        );
      }
      return { clinic, doctor, owner, patients, service };
    });

    clinicId = created.clinic.id;
    doctorId = created.doctor.id;
    serviceId = created.service.id;
    ownerId = created.owner.id;
    patientIds = created.patients.map((patient) => patient.id);
    const login = await request(app.getHttpServer())
      .post('/api/v1/auth/login')
      .send({ identifier: created.owner.email, password })
      .expect(200);
    accessToken = authResponseSchema.parse(login.body).accessToken;
  });

  afterAll(async () => {
    await database.client.auditLog.deleteMany({ where: { clinicId } });
    await database.client.appointment.deleteMany({ where: { clinicId } });
    await database.client.patient.deleteMany({ where: { clinicId } });
    await database.client.user.delete({ where: { id: ownerId } });
    await database.client.clinic.delete({ where: { id: clinicId } });
    await secondApp.close();
    await app.close();
  });

  function post(path: string, targetApp = app) {
    return request(targetApp.getHttpServer())
      .post(path)
      .set('Authorization', `Bearer ${accessToken}`)
      .set('X-Clinic-Id', clinicId);
  }

  async function createAt(
    startLocalTime: string,
    patientId: string,
    targetApp = app,
  ) {
    return post('/api/v1/appointments', targetApp).send({
      doctorId,
      patientId,
      serviceId,
      startAt: `${localDate}T${startLocalTime}:00.000Z`,
    });
  }

  it('allows exactly one of many simultaneous claims for the same slot', async () => {
    const responses = await Promise.all(
      patientIds.map((patientId, index) =>
        createAt('09:00', patientId, index % 2 === 0 ? app : secondApp),
      ),
    );
    const statusCounts = Object.fromEntries(
      [...new Set(responses.map(({ status }) => status))].map((status) => [
        status,
        responses.filter((response) => response.status === status).length,
      ]),
    );
    expect(
      responses.filter(({ status }) => status === 201),
      JSON.stringify(statusCounts),
    ).toHaveLength(1);
    expect(
      responses.filter(({ status }) => status === 409),
      JSON.stringify(statusCounts),
    ).toHaveLength(49);
    for (const response of responses.filter(({ status }) => status === 409)) {
      expect(response.body).toMatchObject({ code: 'SLOT_UNAVAILABLE' });
    }

    const persisted = await database.client.appointment.findMany({
      where: {
        clinicId,
        doctorId,
        startAt: new Date(`${localDate}T09:00:00.000Z`),
        status: { in: ['HELD', 'CONFIRMED'] },
      },
    });
    expect(persisted).toHaveLength(1);
  });

  it('allows only one competing reschedule into a shared target slot', async () => {
    const firstPatientId = patientIds.at(0);
    const secondPatientId = patientIds.at(1);
    if (firstPatientId === undefined || secondPatientId === undefined) {
      throw new Error('Concurrency test patients were not created.');
    }
    const first = appointmentSchema.parse(
      (await createAt('10:00', firstPatientId)).body,
    );
    const second = appointmentSchema.parse(
      (await createAt('11:00', secondPatientId)).body,
    );
    const targetStartAt = `${localDate}T12:00:00.000Z`;

    const responses = await Promise.all(
      [first.id, second.id].map((appointmentId) =>
        post(`/api/v1/appointments/${appointmentId}/reschedule`).send({
          startAt: targetStartAt,
        }),
      ),
    );
    expect(responses.filter(({ status }) => status === 201)).toHaveLength(1);
    expect(responses.filter(({ status }) => status === 409)).toHaveLength(1);
    expect(responses.find(({ status }) => status === 409)?.body).toMatchObject({
      code: 'SLOT_UNAVAILABLE',
    });

    const persisted = await database.client.appointment.findMany({
      orderBy: { startAt: 'asc' },
      where: { clinicId, id: { in: [first.id, second.id] } },
    });
    expect(
      persisted.filter(
        ({ startAt }) => startAt.toISOString() === targetStartAt,
      ),
    ).toHaveLength(1);
    expect(
      persisted.filter(({ startAt }) =>
        [`${localDate}T10:00:00.000Z`, `${localDate}T11:00:00.000Z`].includes(
          startAt.toISOString(),
        ),
      ),
    ).toHaveLength(1);
  });
});
