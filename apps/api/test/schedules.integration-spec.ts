import { randomUUID } from 'node:crypto';

import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import {
  authResponseSchema,
  doctorScheduleSchema,
  scheduleExceptionSchema,
} from '@clinic/contracts';

import { AppModule } from '../src/app.module.js';
import { configureApplication } from '../src/app.setup.js';
import { PasswordHasher } from '../src/auth/password-hasher.service.js';
import { DatabaseService } from '../src/database/database.service.js';

if (process.env.DATABASE_URL === undefined) {
  throw new Error('DATABASE_URL is required for schedule integration tests.');
}
process.env.AUTH_SECRET = 'test-only-auth-secret-at-least-32-characters';

describe('doctor schedules', () => {
  let app: INestApplication;
  let database: DatabaseService;
  let clinicId: string;
  let otherClinicId: string;
  let doctorId: string;
  let otherDoctorId: string;
  let ownerId: string;
  let receptionistId: string;
  let ownerToken: string;
  let receptionistToken: string;
  let exceptionId: string;
  const password = 'correct horse battery staple';
  const suffix = randomUUID();

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();
    app = moduleRef.createNestApplication();
    configureApplication(app);
    await app.init();
    database = app.get(DatabaseService);
    const passwordHash = await new PasswordHasher().hash(password);
    const created = await database.client.$transaction(async (transaction) => {
      const clinic = await transaction.clinic.create({
        data: {
          currency: 'USD',
          entitlementMode: 'LEGACY_FULL_ACCESS',
          name: 'Schedule Clinic A',
          slug: `schedule-a-${suffix}`,
          timezone: 'America/Los_Angeles',
        },
      });
      const otherClinic = await transaction.clinic.create({
        data: {
          currency: 'USD',
          entitlementMode: 'LEGACY_FULL_ACCESS',
          name: 'Schedule Clinic B',
          slug: `schedule-b-${suffix}`,
          timezone: 'Asia/Kolkata',
        },
      });
      const owner = await transaction.user.create({
        data: {
          email: `schedule-owner-${suffix}@example.test`,
          emailVerifiedAt: new Date(),
          name: 'Schedule Owner',
          passwordHash,
        },
      });
      const receptionist = await transaction.user.create({
        data: {
          email: `schedule-reception-${suffix}@example.test`,
          name: 'Schedule Receptionist',
          passwordHash,
        },
      });
      await transaction.clinicUser.createMany({
        data: [
          { clinicId: clinic.id, role: 'OWNER', userId: owner.id },
          {
            clinicId: clinic.id,
            role: 'RECEPTIONIST',
            userId: receptionist.id,
          },
        ],
      });
      const doctor = await transaction.doctor.create({
        data: {
          clinicId: clinic.id,
          consultationFeeMinor: 10_000,
          currency: 'USD',
          defaultSlotDurationMinutes: 30,
          name: 'Schedule Doctor',
        },
      });
      const otherDoctor = await transaction.doctor.create({
        data: {
          clinicId: otherClinic.id,
          consultationFeeMinor: 12_000,
          currency: 'INR',
          defaultSlotDurationMinutes: 30,
          name: 'Other Schedule Doctor',
        },
      });
      return { clinic, doctor, otherClinic, otherDoctor, owner, receptionist };
    });
    clinicId = created.clinic.id;
    otherClinicId = created.otherClinic.id;
    doctorId = created.doctor.id;
    otherDoctorId = created.otherDoctor.id;
    ownerId = created.owner.id;
    receptionistId = created.receptionist.id;
    ownerToken = await login(requiredEmail(created.owner.email));
    receptionistToken = await login(requiredEmail(created.receptionist.email));
  });

  afterAll(async () => {
    await database.client.auditLog.deleteMany({ where: { clinicId } });
    await database.client.user.deleteMany({
      where: { id: { in: [ownerId, receptionistId] } },
    });
    await database.client.clinic.deleteMany({
      where: { id: { in: [clinicId, otherClinicId] } },
    });
    await app.close();
  });

  function requiredEmail(email: string | null): string {
    if (email === null) throw new Error('Expected an email-backed test user.');
    return email;
  }

  async function login(email: string): Promise<string> {
    const response = await request(app.getHttpServer())
      .post('/api/v1/auth/login')
      .send({ identifier: email, password })
      .expect(200);
    return authResponseSchema.parse(response.body).accessToken;
  }

  function api(
    token: string,
    method: 'delete' | 'get' | 'post' | 'put',
    path: string,
  ) {
    return request(app.getHttpServer())
      [method](path)
      .set('Authorization', `Bearer ${token}`)
      .set('X-Clinic-Id', clinicId);
  }

  it('atomically replaces multiple weekly ranges and contained breaks', async () => {
    const response = await api(
      ownerToken,
      'put',
      `/api/v1/doctors/${doctorId}/schedule`,
    )
      .send({
        scheduleMode: 'CUSTOM',
        weeklySchedules: [
          { endLocalTime: '12:00', startLocalTime: '09:00', weekday: 1 },
          { endLocalTime: '17:00', startLocalTime: '13:00', weekday: 1 },
        ],
        breaks: [
          { endLocalTime: '10:45', startLocalTime: '10:30', weekday: 1 },
        ],
      })
      .expect(200);
    const schedule = doctorScheduleSchema.parse(response.body);
    expect(schedule.timezone).toBe('America/Los_Angeles');
    expect(schedule.weeklySchedules).toHaveLength(2);
    expect(schedule.breaks).toEqual([
      expect.objectContaining({
        endLocalTime: '10:45',
        startLocalTime: '10:30',
        weekday: 1,
      }),
    ]);
  });

  it('rejects invalid replacement without losing persisted schedule', async () => {
    const denied = await api(
      ownerToken,
      'put',
      `/api/v1/doctors/${doctorId}/schedule`,
    )
      .send({
        scheduleMode: 'CUSTOM',
        weeklySchedules: [
          { endLocalTime: '12:00', startLocalTime: '09:00', weekday: 1 },
          { endLocalTime: '13:00', startLocalTime: '11:00', weekday: 1 },
        ],
        breaks: [],
      })
      .expect(400);
    expect(denied.body).toMatchObject({ code: 'INVALID_SCHEDULE' });

    const persisted = doctorScheduleSchema.parse(
      (
        await api(
          ownerToken,
          'get',
          `/api/v1/doctors/${doctorId}/schedule`,
        ).expect(200)
      ).body,
    );
    expect(persisted.weeklySchedules).toHaveLength(2);
  });

  it('creates closed and custom-hour exceptions with date-local semantics', async () => {
    const closed = scheduleExceptionSchema.parse(
      (
        await api(ownerToken, 'post', `/api/v1/doctors/${doctorId}/exceptions`)
          .send({
            localDate: '2026-12-25',
            reason: 'Clinic holiday',
            type: 'CLOSED',
          })
          .expect(201)
      ).body,
    );
    exceptionId = closed.id;
    expect(closed).toMatchObject({
      customEndLocalTime: null,
      customStartLocalTime: null,
      localDate: '2026-12-25',
      type: 'CLOSED',
    });

    const custom = scheduleExceptionSchema.parse(
      (
        await api(ownerToken, 'post', `/api/v1/doctors/${doctorId}/exceptions`)
          .send({
            customEndLocalTime: '14:00',
            customStartLocalTime: '10:00',
            localDate: '2026-12-26',
            type: 'CUSTOM_HOURS',
          })
          .expect(201)
      ).body,
    );
    expect(custom.customStartLocalTime).toBe('10:00');

    const duplicate = await api(
      ownerToken,
      'post',
      `/api/v1/doctors/${doctorId}/exceptions`,
    )
      .send({ localDate: '2026-12-25', type: 'CLOSED' })
      .expect(409);
    expect(duplicate.body).toMatchObject({
      code: 'SCHEDULE_EXCEPTION_CONFLICT',
    });
  });

  it('does not expose or mutate another clinic doctor schedule', async () => {
    const missing = await api(
      ownerToken,
      'get',
      `/api/v1/doctors/${otherDoctorId}/schedule`,
    ).expect(404);
    expect(missing.body).toMatchObject({ code: 'RESOURCE_NOT_FOUND' });

    await api(ownerToken, 'put', `/api/v1/doctors/${otherDoctorId}/schedule`)
      .send({ breaks: [], weeklySchedules: [] })
      .expect(404);
    expect(
      await database.client.doctorWeeklySchedule.count({
        where: { doctorId: otherDoctorId },
      }),
    ).toBe(0);
  });

  it('allows receptionist reads but denies writes', async () => {
    await api(
      receptionistToken,
      'get',
      `/api/v1/doctors/${doctorId}/schedule`,
    ).expect(200);
    const denied = await api(
      receptionistToken,
      'put',
      `/api/v1/doctors/${doctorId}/schedule`,
    )
      .send({ breaks: [], weeklySchedules: [] })
      .expect(403);
    expect(denied.body).toMatchObject({ code: 'FORBIDDEN' });
  });

  it('deletes a scoped exception and audits schedule mutations', async () => {
    await api(
      ownerToken,
      'delete',
      `/api/v1/doctors/${doctorId}/exceptions/${exceptionId}`,
    ).expect(204);
    expect(
      await database.client.doctorScheduleException.findUnique({
        where: { id: exceptionId },
      }),
    ).toBeNull();
    const actions = await database.client.auditLog.findMany({
      select: { action: true },
      where: { clinicId },
    });
    expect(actions.map((event) => event.action)).toEqual(
      expect.arrayContaining([
        'DOCTOR_SCHEDULE_UPDATED',
        'DOCTOR_SCHEDULE_EXCEPTION_CREATED',
        'DOCTOR_SCHEDULE_EXCEPTION_DELETED',
      ]),
    );
  });
});
