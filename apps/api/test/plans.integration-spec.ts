import { randomUUID } from 'node:crypto';

import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import {
  authResponseSchema,
  clinicContextSchema,
  missingPlanFeatures,
  platformPlanSchema,
} from '@clinic/contracts';

import { AppModule } from '../src/app.module.js';
import { configureApplication } from '../src/app.setup.js';
import { PasswordHasher } from '../src/auth/password-hasher.service.js';
import { DatabaseService } from '../src/database/database.service.js';

if (process.env.DATABASE_URL === undefined) {
  throw new Error('DATABASE_URL is required for plan integration tests.');
}
process.env.AUTH_SECRET = 'test-only-auth-secret-at-least-32-characters';

describe('SAAS-007 plans and feature entitlements', () => {
  let app: INestApplication;
  let database: DatabaseService;
  let clinicId: string;
  let ownerId: string;
  let platformOwnerId: string;
  let ownerToken: string;
  let platformToken: string;
  let planId = '';
  let replacementPlanId = '';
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
          currency: 'INR',
          entitlementMode: 'LEGACY_FULL_ACCESS',
          name: 'Entitlement Integration Clinic',
          slug: `entitlement-${suffix}`,
          timezone: 'Asia/Kolkata',
        },
      });
      const owner = await transaction.user.create({
        data: {
          email: `entitlement-owner-${suffix}@example.test`,
          emailVerifiedAt: new Date(),
          name: 'Entitlement Owner',
          passwordHash,
        },
      });
      const platformOwner = await transaction.user.create({
        data: {
          email: `entitlement-platform-${suffix}@example.test`,
          emailVerifiedAt: new Date(),
          name: 'Entitlement Platform Owner',
          passwordHash,
          platformRole: 'PLATFORM_OWNER',
        },
      });
      await transaction.clinicUser.create({
        data: { clinicId: clinic.id, role: 'OWNER', userId: owner.id },
      });
      return { clinic, owner, platformOwner };
    });

    clinicId = created.clinic.id;
    ownerId = created.owner.id;
    platformOwnerId = created.platformOwner.id;
    ownerToken = await login(requiredEmail(created.owner.email));
    platformToken = await login(requiredEmail(created.platformOwner.email));
  });

  afterAll(async () => {
    const planIds = [planId, replacementPlanId].filter((id) => id !== '');
    if (planIds.length > 0) {
      await database.client.$executeRaw`
        DELETE FROM platform_audit_logs WHERE entity_id = ANY(${planIds}::uuid[])
      `;
    }
    await database.client.clinicSubscription.deleteMany({
      where: { clinicId },
    });
    if (planIds.length > 0) {
      await database.client.plan.deleteMany({ where: { id: { in: planIds } } });
    }
    await database.client.auditLog.deleteMany({ where: { clinicId } });
    await database.client.appointment.deleteMany({ where: { clinicId } });
    await database.client.user.deleteMany({
      where: { id: { in: [ownerId, platformOwnerId] } },
    });
    await database.client.clinic.delete({ where: { id: clinicId } });
    await app.close();
  });

  function requiredEmail(email: string | null): string {
    if (email === null) throw new Error('Expected an email-backed test user.');
    return email;
  }

  async function login(identifier: string): Promise<string> {
    const response = await request(app.getHttpServer())
      .post('/api/v1/auth/login')
      .send({ identifier, password })
      .expect(200);
    return authResponseSchema.parse(response.body).accessToken;
  }

  it('preserves legacy full access before a clinic has a subscription', async () => {
    const response = await request(app.getHttpServer())
      .get('/api/v1/tenancy/context')
      .set('Authorization', `Bearer ${ownerToken}`)
      .set('X-Clinic-Id', clinicId)
      .expect(200);
    const context = clinicContextSchema.parse(response.body);

    expect(context.entitlement.source).toBe('LEGACY_FULL_ACCESS');
    expect(context.entitlement.doctorLimit).toBeNull();
    expect(context.entitlement.features).toContain('appointments');
  });

  it('restricts plan administration to Platform Owner', async () => {
    await request(app.getHttpServer())
      .post('/api/v1/platform/plans')
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({
        billingPeriod: 'MONTHLY',
        code: `OWNER_DENIED_${suffix.replaceAll('-', '_')}`,
        currency: 'INR',
        doctorLimit: 1,
        features: ['appointments'],
        name: 'Owner denied',
        priceMinor: 99900,
        receptionistLimit: 1,
      })
      .expect(403);
  });

  it('rejects incomplete appointment plans without persisting them', async () => {
    const code = `INCOMPLETE_${suffix.replaceAll('-', '_').toUpperCase()}`;
    const response = await request(app.getHttpServer())
      .post('/api/v1/platform/plans')
      .set('Authorization', `Bearer ${platformToken}`)
      .send({
        billingPeriod: 'MONTHLY',
        code,
        currency: 'INR',
        doctorLimit: 2,
        features: ['appointments'],
        name: 'Incomplete appointment plan',
        priceMinor: 120000,
        receptionistLimit: 2,
      })
      .expect(400);
    expect(response.body).toMatchObject({
      code: 'PLAN_FEATURE_DEPENDENCIES_MISSING',
      missingFeatures: missingPlanFeatures(['appointments']),
    });
    expect(
      await database.client.plan.findUnique({ where: { code } }),
    ).toBeNull();
  });

  it('creates a plan, enforces features, requires versioning, and keeps archived assignments effective', async () => {
    const createdResponse = await request(app.getHttpServer())
      .post('/api/v1/platform/plans')
      .set('Authorization', `Bearer ${platformToken}`)
      .set('X-Request-Id', 'saas-007-create-plan')
      .send({
        billingPeriod: 'MONTHLY',
        code: `growth_${suffix.replaceAll('-', '_')}`,
        currency: 'INR',
        doctorLimit: 3,
        features: ['patients'],
        name: 'Growth Integration',
        priceMinor: 250000,
        receptionistLimit: 1,
      })
      .expect(201);
    const createdPlan = platformPlanSchema.parse(createdResponse.body);
    planId = createdPlan.id;
    expect(createdPlan.code).toBe(
      `GROWTH_${suffix.replaceAll('-', '_').toUpperCase()}`,
    );

    const now = new Date();
    const legacyPatient = await database.client.patient.create({
      data: { clinicId, whatsappE164: `+1666${suffix.slice(0, 7)}` },
    });
    const legacyConversation = await database.client.conversation.create({
      data: {
        clinicId,
        patientId: legacyPatient.id,
        whatsappPhoneNumberId: `legacy-assignment-${suffix}`,
      },
    });
    const queuedBeforeAssignment = await database.client.message.create({
      data: {
        clinicId,
        conversationId: legacyConversation.id,
        direction: 'OUTBOUND',
        messageType: 'TEXT',
        senderType: 'BOT',
        status: 'QUEUED',
        textBody: 'Queued while the clinic still had legacy access',
      },
    });
    await request(app.getHttpServer())
      .post(`/api/v1/platform/clinics/${clinicId}/subscription`)
      .set('Authorization', `Bearer ${platformToken}`)
      .send({
        endsAt: new Date(
          now.getTime() + 30 * 24 * 60 * 60 * 1_000,
        ).toISOString(),
        planId,
        startsAt: now.toISOString(),
        status: 'ACTIVE',
      })
      .expect(201);
    await expect(
      database.client.message.findUniqueOrThrow({
        where: { id: queuedBeforeAssignment.id },
      }),
    ).resolves.toMatchObject({
      failureCode: 'PLAN_FEATURE_NOT_AVAILABLE',
      status: 'FAILED',
    });

    const contextResponse = await request(app.getHttpServer())
      .get('/api/v1/tenancy/context')
      .set('Authorization', `Bearer ${ownerToken}`)
      .set('X-Clinic-Id', clinicId)
      .expect(200);
    const context = clinicContextSchema.parse(contextResponse.body);
    expect(context.entitlement).toMatchObject({
      doctorLimit: 3,
      features: ['patients'],
      receptionistLimit: 1,
      source: 'SUBSCRIPTION',
    });

    const denied = await request(app.getHttpServer())
      .get('/api/v1/appointments')
      .set('Authorization', `Bearer ${ownerToken}`)
      .set('X-Clinic-Id', clinicId)
      .expect(403);
    expect(denied.body).toMatchObject({
      code: 'PLAN_FEATURE_NOT_AVAILABLE',
      feature: 'appointments',
    });

    const immutableResponse = await request(app.getHttpServer())
      .patch(`/api/v1/platform/plans/${planId}`)
      .set('Authorization', `Bearer ${platformToken}`)
      .set('X-Request-Id', 'saas-007-update-plan')
      .send({ features: ['appointments', 'patients'] })
      .expect(409);
    expect(immutableResponse.body).toMatchObject({
      code: 'PLAN_IMMUTABLE',
      reason: 'ASSIGNED',
    });

    const replacementResponse = await request(app.getHttpServer())
      .post('/api/v1/platform/plans')
      .set('Authorization', `Bearer ${platformToken}`)
      .set('X-Request-Id', 'saas-007-create-plan-v2')
      .send({
        billingPeriod: 'MONTHLY',
        code: `growth_v2_${suffix.replaceAll('-', '_')}`,
        currency: 'INR',
        doctorLimit: 3,
        features: [
          'appointments',
          'patients',
          'doctor_availability',
          'services',
        ],
        name: 'Growth Integration V2',
        priceMinor: 250000,
        receptionistLimit: 1,
      })
      .expect(201);
    const replacementPlan = platformPlanSchema.parse(replacementResponse.body);
    replacementPlanId = replacementPlan.id;
    const pendingWork = await database.client.$transaction(
      async (transaction) => {
        const patient = await transaction.patient.create({
          data: { clinicId, whatsappE164: `+1555${suffix.slice(0, 7)}` },
        });
        const doctor = await transaction.doctor.create({
          data: {
            clinicId,
            consultationFeeMinor: 1_000,
            currency: 'INR',
            defaultSlotDurationMinutes: 30,
            name: 'Entitlement reconciliation Doctor',
          },
        });
        const appointment = await transaction.appointment.create({
          data: {
            bookingReference: `ENT-${suffix.slice(0, 8)}`,
            clinicId,
            currency: 'INR',
            doctorId: doctor.id,
            endAt: new Date(Date.now() + 86_400_000 + 1_800_000),
            feeMinor: 1_000,
            patientId: patient.id,
            source: 'ADMIN',
            startAt: new Date(Date.now() + 86_400_000),
            status: 'CONFIRMED',
            timezone: 'Asia/Kolkata',
          },
        });
        const conversation = await transaction.conversation.create({
          data: {
            clinicId,
            patientId: patient.id,
            whatsappPhoneNumberId: `entitlement-${suffix}`,
          },
        });
        const message = await transaction.message.create({
          data: {
            clinicId,
            conversationId: conversation.id,
            direction: 'OUTBOUND',
            messageType: 'TEXT',
            senderType: 'BOT',
            status: 'QUEUED',
            textBody: 'Queued automation before downgrade',
          },
        });
        const reminder = await transaction.reminderRecord.create({
          data: {
            appointmentId: appointment.id,
            clinicId,
            reminderType: 'DOWNGRADE_RECONCILIATION',
            scheduledFor: new Date(Date.now() + 43_200_000),
          },
        });
        return { message, reminder };
      },
    );
    await request(app.getHttpServer())
      .patch(`/api/v1/platform/clinics/${clinicId}/subscription`)
      .set('Authorization', `Bearer ${platformToken}`)
      .send({ planId: replacementPlanId })
      .expect(200);
    await expect(
      database.client.message.findUniqueOrThrow({
        where: { id: pendingWork.message.id },
      }),
    ).resolves.toMatchObject({
      failureCode: 'PLAN_FEATURE_NOT_AVAILABLE',
      status: 'FAILED',
    });
    await expect(
      database.client.reminderRecord.findUniqueOrThrow({
        where: { id: pendingWork.reminder.id },
      }),
    ).resolves.toMatchObject({
      lastError: 'PLAN_FEATURE_NOT_AVAILABLE',
      status: 'CANCELLED',
    });

    await request(app.getHttpServer())
      .get('/api/v1/appointments')
      .set('Authorization', `Bearer ${ownerToken}`)
      .set('X-Clinic-Id', clinicId)
      .expect(200);

    const archivedResponse = await request(app.getHttpServer())
      .post(`/api/v1/platform/plans/${replacementPlanId}/archive`)
      .set('Authorization', `Bearer ${platformToken}`)
      .set('X-Request-Id', 'saas-007-archive-plan')
      .expect(201);
    expect(platformPlanSchema.parse(archivedResponse.body).isActive).toBe(
      false,
    );

    await request(app.getHttpServer())
      .get('/api/v1/appointments')
      .set('Authorization', `Bearer ${ownerToken}`)
      .set('X-Clinic-Id', clinicId)
      .expect(200);

    const audits = await database.client.$queryRaw<
      { action: string; request_id: string }[]
    >`
      SELECT action, request_id
      FROM platform_audit_logs
      WHERE entity_id = ANY(${[planId, replacementPlanId]}::uuid[])
      ORDER BY created_at ASC
    `;
    expect(audits.map(({ action }) => action)).toEqual([
      'PLATFORM_PLAN_CREATED',
      'PLATFORM_PLAN_CREATED',
      'PLATFORM_PLAN_UPDATED',
    ]);
    expect(audits.map(({ request_id }) => request_id)).toEqual([
      'saas-007-create-plan',
      'saas-007-create-plan-v2',
      'saas-007-archive-plan',
    ]);
  });
});
