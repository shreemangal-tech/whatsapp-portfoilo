import { randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  auditLogExportSchema,
  auditLogListSchema,
  authResponseSchema,
} from '@clinic/contracts';
import { AppModule } from '../src/app.module.js';
import { configureApplication } from '../src/app.setup.js';
import { PasswordHasher } from '../src/auth/password-hasher.service.js';
import { DatabaseService } from '../src/database/database.service.js';

process.env.AUTH_SECRET = 'test-only-auth-secret-at-least-32-characters';

describe('permission audit: plan, role, field and tenant boundaries', () => {
  let app: INestApplication;
  let database: DatabaseService;
  let clinicId = '';
  let otherClinicId = '';
  let userId = '';
  let databaseReady = false;
  let membershipId: string;
  let doctorId: string;
  let otherDoctorId: string;
  let serviceId: string;
  let token: string;
  const suffix = randomUUID();

  beforeAll(async () => {
    const module = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();
    app = module.createNestApplication();
    configureApplication(app);
    await app.init();
    database = app.get(DatabaseService);
    databaseReady = true;
    const password = 'permission audit test password';
    const clinic = await database.client.clinic.create({
      data: {
        name: 'Permission test',
        slug: `permission-${suffix}`,
        entitlementMode: 'LEGACY_FULL_ACCESS',
        currency: 'INR',
        timezone: 'Asia/Kolkata',
      },
    });
    clinicId = clinic.id;
    otherClinicId = (
      await database.client.clinic.create({
        data: {
          name: 'Other tenant',
          slug: `other-permission-${suffix}`,
          entitlementMode: 'LEGACY_FULL_ACCESS',
          currency: 'INR',
          timezone: 'Asia/Kolkata',
        },
      })
    ).id;
    userId = (
      await database.client.user.create({
        data: {
          email: `permission-${suffix}@example.test`,
          name: 'Restricted staff',
          emailVerifiedAt: new Date(),
          passwordHash: await new PasswordHasher().hash(password),
        },
      })
    ).id;
    membershipId = (
      await database.client.clinicUser.create({
        data: { clinicId, userId, role: 'RECEPTIONIST' },
      })
    ).id;
    doctorId = (
      await database.client.doctor.create({
        data: {
          clinicId,
          name: 'Own doctor',
          currency: 'INR',
          consultationFeeMinor: 10000,
          defaultSlotDurationMinutes: 30,
        },
      })
    ).id;
    otherDoctorId = (
      await database.client.doctor.create({
        data: {
          clinicId: otherClinicId,
          name: 'Other doctor',
          currency: 'INR',
          consultationFeeMinor: 10000,
          defaultSlotDurationMinutes: 30,
        },
      })
    ).id;
    serviceId = (
      await database.client.service.create({
        data: {
          clinicId,
          currency: 'INR',
          durationMinutes: 30,
          name: 'Permission test service',
        },
      })
    ).id;
    for (const [permissionKey, allowed] of [
      ['DOCTOR_WRITE', true],
      ['APPOINTMENT_WRITE', false],
      ['PATIENT_WRITE', false],
      ['CONVERSATION_WRITE', false],
      ['TOKEN_QUEUE_WRITE', true],
      ['AUDIT_READ', true],
    ] as const) {
      await database.client.staffPermission.create({
        data: { clinicId, clinicUserId: membershipId, permissionKey, allowed },
      });
    }
    const login = await request(app.getHttpServer())
      .post('/api/v1/auth/login')
      .send({ identifier: `permission-${suffix}@example.test`, password })
      .expect(200);
    token = authResponseSchema.parse(login.body).accessToken;
  }, 30_000);

  afterAll(async () => {
    if (databaseReady) {
      await database.client.auditLog.deleteMany({
        where: { clinicId: { in: [clinicId, otherClinicId].filter(Boolean) } },
      });
      if (userId !== '')
        await database.client.user.deleteMany({ where: { id: userId } });
      await database.client.clinic.deleteMany({
        where: { id: { in: [clinicId, otherClinicId].filter(Boolean) } },
      });
    }
    await app.close();
  });

  function api(
    method: 'get' | 'post' | 'patch' | 'put',
    path: string,
    tenant = clinicId,
  ) {
    return request(app.getHttpServer())
      [method](`/api/v1${path}`)
      .set('Authorization', `Bearer ${token}`)
      .set('X-Clinic-Id', tenant);
  }

  it('keeps allowed reads available while denying writes before body validation', async () => {
    for (const path of [
      '/appointments',
      '/patients',
      '/conversations',
      '/doctors',
    ])
      await api('get', path).expect(200);
    for (const path of [
      '/appointments',
      '/patients',
      `/conversations/${randomUUID()}/messages`,
      '/token-queue/bookings',
    ]) {
      const response = await api('post', path).send({}).expect(403);
      expect(response.body).toMatchObject({ code: 'FORBIDDEN' });
    }
  });

  it('allows profile edits but rejects schedule changes without a separate grant', async () => {
    await api('post', '/doctors')
      .send({ name: 'Forbidden custom schedule', scheduleMode: 'CUSTOM' })
      .expect(403);
    await api('post', '/doctors')
      .send({ name: 'Forbidden service link', serviceIds: [serviceId] })
      .expect(403);
    await api('patch', `/doctors/${doctorId}`)
      .send({ name: 'Updated own doctor' })
      .expect(200);
    await api('patch', `/doctors/${doctorId}`)
      .send({ scheduleMode: 'CUSTOM' })
      .expect(403);
    expect(
      (
        await database.client.doctor.findUniqueOrThrow({
          where: { id: doctorId },
        })
      ).scheduleMode,
    ).toBe('INHERIT_CLINIC');
    await database.client.staffPermission.create({
      data: {
        clinicId,
        clinicUserId: membershipId,
        permissionKey: 'SCHEDULE_WRITE',
        allowed: true,
      },
    });
    await api('patch', `/doctors/${doctorId}`)
      .send({ scheduleMode: 'CUSTOM' })
      .expect(200);
    await api('put', `/doctors/${doctorId}/services`)
      .send({ serviceIds: [serviceId] })
      .expect(403);
  });

  it('does not let explicit editing grants cross the clinic boundary', async () => {
    await api('patch', `/doctors/${otherDoctorId}`)
      .send({ name: 'Forbidden edit' })
      .expect(404);
    await api('get', '/doctors', otherClinicId).expect(403);
    expect(
      (
        await database.client.doctor.findUniqueOrThrow({
          where: { id: otherDoctorId },
        })
      ).name,
    ).toBe('Other doctor');
  });

  it('keeps basic and advanced audit reports tenant scoped', async () => {
    await database.client.auditLog.createMany({
      data: [
        {
          action: 'PERMISSION_REPORT_OWN',
          actorType: 'USER',
          actorUserId: userId,
          afterJson: {},
          beforeJson: {},
          clinicId,
          entityId: doctorId,
          entityType: 'DOCTOR',
          requestId: 'permission-report-own',
        },
        {
          action: 'PERMISSION_REPORT_OTHER',
          actorType: 'USER',
          actorUserId: userId,
          afterJson: {},
          beforeJson: {},
          clinicId: otherClinicId,
          entityId: otherDoctorId,
          entityType: 'DOCTOR',
          requestId: 'permission-report-other',
        },
      ],
    });

    const basic = auditLogListSchema.parse(
      (
        await api('get', '/reports/audit?action=PERMISSION_REPORT_OWN').expect(
          200,
        )
      ).body,
    );
    expect(basic.items).toHaveLength(1);
    expect(basic.items[0]).toMatchObject({
      action: 'PERMISSION_REPORT_OWN',
    });
    expect(basic.items[0]).not.toHaveProperty('after');

    const advanced = auditLogExportSchema.parse(
      (
        await api(
          'get',
          '/reports/audit/export?action=PERMISSION_REPORT_OWN',
        ).expect(200)
      ).body,
    );
    expect(advanced.items).toHaveLength(1);
    expect(advanced.items[0]).toMatchObject({
      action: 'PERMISSION_REPORT_OWN',
      after: {},
      before: {},
    });
  });

  it('rechecks revoked grants and disabled memberships on the same access token', async () => {
    await database.client.staffPermission.update({
      where: {
        clinicUserId_permissionKey: {
          clinicUserId: membershipId,
          permissionKey: 'DOCTOR_WRITE',
        },
      },
      data: { allowed: false },
    });
    await api('patch', `/doctors/${doctorId}`)
      .send({ name: 'Denied' })
      .expect(403);
    await api('put', `/doctors/${doctorId}/schedule`)
      .send({
        breaks: [],
        scheduleMode: 'INHERIT_CLINIC',
        weeklySchedules: [],
      })
      .expect(403);
    await api('put', `/doctors/${doctorId}/schedule`)
      .send({ breaks: [], weeklySchedules: [] })
      .expect(200);
    await database.client.clinicUser.update({
      where: { id: membershipId },
      data: { status: 'DISABLED' },
    });
    await api('get', '/doctors').expect(401);
  });
});
