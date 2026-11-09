import { randomUUID } from 'node:crypto';

import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { authResponseSchema, clinicProfileSchema } from '@clinic/contracts';

import { AppModule } from '../src/app.module.js';
import { configureApplication } from '../src/app.setup.js';
import { PasswordHasher } from '../src/auth/password-hasher.service.js';
import { DatabaseService } from '../src/database/database.service.js';

if (process.env.DATABASE_URL === undefined) {
  throw new Error('DATABASE_URL is required for clinic integration tests.');
}
process.env.AUTH_SECRET = 'test-only-auth-secret-at-least-32-characters';

describe('clinic settings', () => {
  let app: INestApplication;
  let database: DatabaseService;
  let clinicId: string;
  let ownerId: string;
  let receptionistId: string;
  let ownerToken: string;
  let receptionistToken: string;
  const suffix = randomUUID();
  const password = 'correct horse battery staple';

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
          name: 'Settings Integration Clinic',
          slug: `settings-${suffix}`,
          timezone: 'America/Los_Angeles',
        },
      });
      const owner = await transaction.user.create({
        data: {
          email: `settings-owner-${suffix}@example.test`,
          emailVerifiedAt: new Date(),
          name: 'Settings Owner',
          passwordHash,
        },
      });
      const receptionist = await transaction.user.create({
        data: {
          email: `settings-reception-${suffix}@example.test`,
          name: 'Settings Receptionist',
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
      return { clinic, owner, receptionist };
    });
    clinicId = created.clinic.id;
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
    await database.client.clinic.delete({ where: { id: clinicId } });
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

  it('updates and returns tenant-scoped profile settings with an audit event', async () => {
    const requestId = 'clinic-settings-correlation-test';
    const response = await request(app.getHttpServer())
      .patch('/api/v1/clinics/current')
      .set('Authorization', `Bearer ${ownerToken}`)
      .set('X-Clinic-Id', clinicId)
      .set('X-Request-Id', requestId)
      .send({
        addressLine1: '100 Main Street',
        city: 'Los Angeles',
        country: 'us',
        defaultBookingHorizonDays: 45,
        defaultLeadTimeMinutes: 120,
        email: 'frontdesk@example.test',
        latitude: 34.0522,
        longitude: -118.2437,
        name: 'Updated Integration Clinic',
        phone: '+12135550123',
        postalCode: '90012',
        reminder24HourEnabled: false,
        reminder2HourEnabled: true,
        state: 'CA',
        timezone: 'America/Los_Angeles',
      })
      .expect(200);
    const profile = clinicProfileSchema.parse(response.body);

    expect(profile).toMatchObject({
      city: 'Los Angeles',
      country: 'US',
      defaultBookingHorizonDays: 45,
      defaultLeadTimeMinutes: 120,
      name: 'Updated Integration Clinic',
      reminder24HourEnabled: false,
      reminder2HourEnabled: true,
    });
    expect(response.headers['x-request-id']).toBe(requestId);
    const audit = await database.client.auditLog.findFirst({
      where: { action: 'CLINIC_SETTINGS_UPDATED', clinicId },
    });
    expect(audit).toMatchObject({
      actorUserId: ownerId,
      entityId: clinicId,
      requestId,
    });
  });

  it('keeps doctor and service fees in the clinic currency', async () => {
    const doctor = await database.client.doctor.create({
      data: {
        clinicId,
        consultationFeeMinor: 2_000_00,
        currency: 'USD',
        defaultSlotDurationMinutes: 30,
        name: 'Currency Test Doctor',
      },
    });
    const service = await database.client.service.create({
      data: {
        clinicId,
        currency: 'USD',
        durationMinutes: 30,
        feeMinor: 1_000_00,
        name: 'Currency Test Service',
      },
    });

    await request(app.getHttpServer())
      .patch('/api/v1/clinics/current')
      .set('Authorization', `Bearer ${ownerToken}`)
      .set('X-Clinic-Id', clinicId)
      .send({ currency: 'INR' })
      .expect(200);

    const [persistedDoctor, persistedService] = await Promise.all([
      database.client.doctor.findUniqueOrThrow({ where: { id: doctor.id } }),
      database.client.service.findUniqueOrThrow({ where: { id: service.id } }),
    ]);
    expect(persistedDoctor.currency).toBe('INR');
    expect(persistedService.currency).toBe('INR');
  });

  it('rejects an unknown three-letter currency code', async () => {
    const response = await request(app.getHttpServer())
      .patch('/api/v1/clinics/current')
      .set('Authorization', `Bearer ${ownerToken}`)
      .set('X-Clinic-Id', clinicId)
      .send({ currency: 'IND' })
      .expect(400);

    expect(response.body).toMatchObject({ code: 'INVALID_CLINIC_SETTINGS' });
  });

  it('allows timezone changes only when no future appointments exist', async () => {
    await request(app.getHttpServer())
      .patch('/api/v1/clinics/current')
      .set('Authorization', `Bearer ${ownerToken}`)
      .set('X-Clinic-Id', clinicId)
      .send({ timezone: 'America/Phoenix' })
      .expect(200);

    const future = await database.client.$transaction(async (transaction) => {
      const doctor = await transaction.doctor.create({
        data: {
          clinicId,
          consultationFeeMinor: 10_000,
          currency: 'INR',
          defaultSlotDurationMinutes: 30,
          name: 'Timezone Policy Doctor',
        },
      });
      const patient = await transaction.patient.create({
        data: { clinicId, whatsappE164: '+12135550999' },
      });
      const appointment = await transaction.appointment.create({
        data: {
          bookingReference: `TZ-${suffix.slice(0, 8)}`,
          clinicId,
          currency: 'INR',
          doctorId: doctor.id,
          endAt: new Date(Date.now() + 25 * 60 * 60_000),
          feeMinor: 10_000,
          patientId: patient.id,
          source: 'ADMIN',
          startAt: new Date(Date.now() + 24 * 60 * 60_000),
          timezone: 'America/Phoenix',
        },
      });
      return { appointment, doctor, patient };
    });

    try {
      const blocked = await request(app.getHttpServer())
        .patch('/api/v1/clinics/current')
        .set('Authorization', `Bearer ${ownerToken}`)
        .set('X-Clinic-Id', clinicId)
        .send({ timezone: 'America/Los_Angeles' })
        .expect(409);
      expect(blocked.body).toMatchObject({
        code: 'CLINIC_TIMEZONE_CHANGE_BLOCKED',
      });
      expect(
        (
          await database.client.clinic.findUniqueOrThrow({
            where: { id: clinicId },
          })
        ).timezone,
      ).toBe('America/Phoenix');
    } finally {
      await database.client.appointment.delete({
        where: { id: future.appointment.id },
      });
      await database.client.patient.delete({
        where: { id: future.patient.id },
      });
      await database.client.doctor.delete({ where: { id: future.doctor.id } });
    }
  });

  it('atomically replaces non-overlapping opening hours', async () => {
    const response = await request(app.getHttpServer())
      .put('/api/v1/clinics/current/opening-hours')
      .set('Authorization', `Bearer ${ownerToken}`)
      .set('X-Clinic-Id', clinicId)
      .send({
        openingHours: [
          { endLocalTime: '12:00', startLocalTime: '09:00', weekday: 1 },
          { endLocalTime: '17:00', startLocalTime: '13:00', weekday: 1 },
        ],
      })
      .expect(200);
    const profile = clinicProfileSchema.parse(response.body);

    expect(profile.openingHours).toHaveLength(2);
    expect(profile.openingHours.map((range) => range.startLocalTime)).toEqual([
      '09:00',
      '13:00',
    ]);
  });

  it('rejects overlapping hours without replacing persisted settings', async () => {
    const response = await request(app.getHttpServer())
      .put('/api/v1/clinics/current/opening-hours')
      .set('Authorization', `Bearer ${ownerToken}`)
      .set('X-Clinic-Id', clinicId)
      .send({
        openingHours: [
          { endLocalTime: '12:00', startLocalTime: '09:00', weekday: 2 },
          { endLocalTime: '13:00', startLocalTime: '11:00', weekday: 2 },
        ],
      })
      .expect(400);
    expect(response.body).toMatchObject({ code: 'INVALID_CLINIC_SETTINGS' });

    const persisted = await database.client.clinicOpeningHour.findMany({
      where: { clinicId },
    });
    expect(persisted).toHaveLength(2);
  });

  it('allows receptionists to read but not update clinic settings', async () => {
    await request(app.getHttpServer())
      .get('/api/v1/clinics/current')
      .set('Authorization', `Bearer ${receptionistToken}`)
      .set('X-Clinic-Id', clinicId)
      .expect(200);
    const denied = await request(app.getHttpServer())
      .patch('/api/v1/clinics/current')
      .set('Authorization', `Bearer ${receptionistToken}`)
      .set('X-Clinic-Id', clinicId)
      .send({ name: 'Forbidden Rename' })
      .expect(403);

    expect(denied.body).toMatchObject({ code: 'FORBIDDEN' });
  });
});
