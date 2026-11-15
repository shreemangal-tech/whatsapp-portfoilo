import { randomUUID } from 'node:crypto';

import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import {
  authResponseSchema,
  businessProfileSchema,
  clinicContextSchema,
  clinicMembershipSchema,
} from '@clinic/contracts';

import { AppModule } from '../src/app.module.js';
import { configureApplication } from '../src/app.setup.js';
import { PasswordHasher } from '../src/auth/password-hasher.service.js';
import { MailService } from '../src/mail/mail.service.js';
import { DatabaseService } from '../src/database/database.service.js';
import { PortfolioMeetingsService } from '../src/portfolio/portfolio-meetings.service.js';

if (process.env.DATABASE_URL === undefined) {
  throw new Error('DATABASE_URL is required for tenancy integration tests.');
}
process.env.AUTH_SECRET = 'test-only-auth-secret-at-least-32-characters';

describe('tenant context isolation', () => {
  let app: INestApplication;
  let database: DatabaseService;
  let accessToken: string;
  let ownerToken: string;
  let ownerId: string;
  let ownClinicId: string;
  let otherClinicId: string;
  const suffix = randomUUID();
  const email = `receptionist-${suffix}@example.test`;
  const password = 'correct horse battery staple';
  const createdUserIds: string[] = [];
  const createdClinicIds: string[] = [];
  const verificationTokens = new Map<string, string>();

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [AppModule],
    })
      .overrideProvider(MailService)
      .useValue({
        sendOwnerActivation: ({
          email,
          token,
        }: {
          email: string;
          token: string;
        }) => {
          verificationTokens.set(email, token);
          return Promise.resolve();
        },
      })
      .compile();
    app = moduleRef.createNestApplication();
    configureApplication(app);
    database = app.get(DatabaseService);
    await app.init();
    const passwordHash = await new PasswordHasher().hash(password);
    const created = await database.client.$transaction(async (transaction) => {
      const user = await transaction.user.create({
        data: { email, name: 'Clinic A Receptionist', passwordHash },
      });
      const otherUser = await transaction.user.create({
        data: {
          email: `owner-${suffix}@example.test`,
          name: 'Clinic B Owner',
          emailVerifiedAt: new Date(),
          passwordHash,
        },
      });
      const ownClinic = await transaction.clinic.create({
        data: {
          currency: 'USD',
          entitlementMode: 'LEGACY_FULL_ACCESS',
          name: 'Isolation Clinic A',
          slug: `isolation-a-${suffix}`,
          timezone: 'America/Los_Angeles',
        },
      });
      const otherClinic = await transaction.clinic.create({
        data: {
          currency: 'USD',
          entitlementMode: 'LEGACY_FULL_ACCESS',
          name: 'Isolation Clinic B',
          slug: `isolation-b-${suffix}`,
          timezone: 'America/New_York',
        },
      });
      await transaction.clinicUser.createMany({
        data: [
          { clinicId: ownClinic.id, role: 'RECEPTIONIST', userId: user.id },
          { clinicId: otherClinic.id, role: 'OWNER', userId: otherUser.id },
        ],
      });
      return { otherClinic, otherUser, ownClinic, user };
    });
    ownClinicId = created.ownClinic.id;
    otherClinicId = created.otherClinic.id;
    createdClinicIds.push(ownClinicId, otherClinicId);
    createdUserIds.push(created.user.id, created.otherUser.id);

    const login = await request(app.getHttpServer())
      .post('/api/v1/auth/login')
      .send({ identifier: email, password })
      .expect(200);
    accessToken = authResponseSchema.parse(login.body).accessToken;
    const ownerLogin = await request(app.getHttpServer())
      .post('/api/v1/auth/login')
      .send({ identifier: created.otherUser.email, password })
      .expect(200);
    ownerToken = authResponseSchema.parse(ownerLogin.body).accessToken;
    ownerId = created.otherUser.id;
  });

  afterAll(async () => {
    await database.client.auditLog.deleteMany({
      where: {
        OR: [
          { clinicId: { in: createdClinicIds } },
          { actorUserId: { in: createdUserIds } },
        ],
      },
    });
    await database.client.user.deleteMany({
      where: { id: { in: createdUserIds } },
    });
    await database.client.clinic.deleteMany({
      where: { id: { in: createdClinicIds } },
    });
    await app.close();
  });

  it('lists only memberships derived from the authenticated user', async () => {
    const response = await request(app.getHttpServer())
      .get('/api/v1/tenancy/memberships')
      .set('Authorization', `Bearer ${accessToken}`)
      .expect(200);
    const memberships = clinicMembershipSchema.array().parse(response.body);

    expect(memberships).toHaveLength(1);
    expect(memberships[0]?.clinic.id).toBe(ownClinicId);
  });

  it('resolves an owned clinic and its receptionist permissions', async () => {
    const response = await request(app.getHttpServer())
      .get('/api/v1/tenancy/context')
      .set('Authorization', `Bearer ${accessToken}`)
      .set('X-Clinic-Id', ownClinicId)
      .expect(200);
    const context = clinicContextSchema.parse(response.body);

    expect(context).toMatchObject({
      clinicId: ownClinicId,
      role: 'RECEPTIONIST',
      timezone: 'America/Los_Angeles',
    });
    expect(context.permissions).toContain('APPOINTMENT_WRITE');
    expect(context.permissions).not.toContain('TEAM_MANAGE');
  });

  it('rejects a valid clinic ID owned by another tenant', async () => {
    const response = await request(app.getHttpServer())
      .get('/api/v1/tenancy/context')
      .set('Authorization', `Bearer ${accessToken}`)
      .set('X-Clinic-Id', otherClinicId)
      .expect(403);

    expect(response.body).toMatchObject({ code: 'TENANT_MISMATCH' });
  });

  it('requires an explicit clinic selection for tenant-owned routes', async () => {
    const response = await request(app.getHttpServer())
      .get('/api/v1/tenancy/context')
      .set('Authorization', `Bearer ${accessToken}`)
      .expect(400);

    expect(response.body).toMatchObject({ code: 'CLINIC_CONTEXT_REQUIRED' });
  });

  it('registers without an invitation, requires verification and allows one business per account', async () => {
    const api = request(app.getHttpServer());
    const email = `self-${suffix}@example.test`;
    const registration = { name: 'Independent Owner', email };
    await api
      .post('/api/v1/auth/business/register')
      .send(registration)
      .expect(202);
    const pending = await database.client.user.findUniqueOrThrow({
      where: { email },
    });
    createdUserIds.push(pending.id);
    expect(pending.status).toBe('PENDING_VERIFICATION');
    await api
      .post('/api/v1/auth/login')
      .send({ identifier: email, password })
      .expect(401);
    await api
      .post('/api/v1/auth/owner/activate/confirm')
      .send({
        token: verificationTokens.get(email),
        password,
      })
      .expect(200);
    const signedIn = await api
      .post('/api/v1/auth/login')
      .send({ identifier: email, password })
      .expect(200);
    const { accessToken: token } = authResponseSchema.parse(signedIn.body);
    const headers = { Authorization: `Bearer ${token}` };
    const body = {
      name: 'Independent Studio',
      timezone: 'America/New_York',
      currency: 'USD',
    };
    const created = await api
      .post('/api/v1/business/workspaces')
      .set(headers)
      .send(body)
      .expect(201);
    const membership = clinicMembershipSchema.parse(created.body);
    createdClinicIds.push(membership.clinic.id);
    expect(membership.role).toBe('OWNER');
    await api
      .post('/api/v1/business/workspaces')
      .set(headers)
      .send(body)
      .expect(409);

    const adminEmail = `platform-${suffix}@example.test`;
    const admin = await database.client.user.create({
      data: {
        email: adminEmail,
        name: 'Platform Admin',
        passwordHash: await new PasswordHasher().hash(password),
        platformRole: 'PLATFORM_OWNER',
      },
    });
    createdUserIds.push(admin.id);
    const adminLogin = await api
      .post('/api/v1/auth/login')
      .send({ identifier: adminEmail, password })
      .expect(200);
    const supportHeaders = {
      Authorization: `Bearer ${authResponseSchema.parse(adminLogin.body).accessToken}`,
      'X-Clinic-Id': membership.clinic.id,
    };
    await api.get('/api/v1/business/current').set(supportHeaders).expect(200);
    await api.get('/api/v1/conversations').set(supportHeaders).expect(200);
    await api
      .patch('/api/v1/business/current')
      .set(supportHeaders)
      .send({ name: 'Forbidden change' })
      .expect(403);
  });

  it('keeps legacy routes available until explicit owner activation and scopes activation to the tenant', async () => {
    const api = request(app.getHttpServer());
    const owner = {
      Authorization: `Bearer ${ownerToken}`,
      'X-Clinic-Id': otherClinicId,
    };
    const staff = {
      Authorization: `Bearer ${accessToken}`,
      'X-Clinic-Id': ownClinicId,
    };
    const path = '/api/v1/business/current/activate';
    await api.get('/api/v1/clinics/current').set(owner).expect(200);
    await api.post(path).set(staff).expect(403);
    await api
      .post(path)
      .set({ ...owner, 'X-Clinic-Id': ownClinicId })
      .expect(403);
    await api.post(path).set(owner).expect(400);
    await database.client.whatsAppConnection.create({
      data: {
        clinicId: otherClinicId,
        provider: 'META',
        wabaId: suffix,
        phoneNumberId: suffix,
        displayPhoneNumber: '+14155550101',
        tokenKeyVersion: 1,
        accessTokenCiphertext: 'test-only',
        verifyTokenCiphertext: 'test-only',
        connectionStatus: 'CONNECTED',
        credentialsStatus: 'VALIDATED',
        assetsStatus: 'VALIDATED',
        subscriptionStatus: 'SUBSCRIBED',
        phoneRegistrationStatus: 'REGISTERED',
        callbackVerifiedAt: new Date(),
      },
    });
    try {
      const response = await api.post(path).set(owner).expect(201);
      expect(businessProfileSchema.parse(response.body).assistantActive).toBe(
        true,
      );
      await api.post(path).set(owner).expect(201);
      await api.get('/api/v1/clinics/current').set(owner).expect(404);
      await api.get('/api/v1/clinics/current').set(staff).expect(200);
      await api.get('/api/v1/business/current').set(owner).expect(200);
      expect(
        await database.client.auditLog.count({
          where: {
            clinicId: otherClinicId,
            action: 'BUSINESS_WORKSPACE_ACTIVATED',
          },
        }),
      ).toBe(1);
    } finally {
      await database.client.clinic.update({
        where: { id: otherClinicId },
        data: { portfolioActivatedAt: null, businessWorkspace: false },
      });
    }
  });

  it('replaces a meeting exactly once during concurrent reschedule requests', async () => {
    const service = app.get(PortfolioMeetingsService);
    const meetingTypeId = randomUUID();
    const initial = new Date(Date.now() + 3 * 86_400_000);
    initial.setUTCHours(10, 0, 0, 0);
    const replacement = new Date(initial.getTime() + 3_600_000);
    const calendar = await database.client.portfolioCalendar.create({
      data: {
        clinicId: otherClinicId,
        timezone: 'UTC',
        mode: 'INSTANT',
        policyJson: {
          businessId: otherClinicId,
          timezone: 'UTC',
          mode: 'INSTANT',
          bufferBeforeMinutes: 0,
          bufferAfterMinutes: 0,
          minimumNoticeMinutes: 0,
          maximumAdvanceDays: 60,
          closedDates: [],
          updatedAt: new Date().toISOString(),
          meetingTypes: [
            {
              id: meetingTypeId,
              name: 'Consultation',
              durationMinutes: 30,
              active: true,
            },
          ],
          weeklyHours: Array.from({ length: 7 }, (_, weekday) => ({
            weekday,
            windows: [{ startMinute: 0, endMinute: 1440 }],
            breaks: [],
          })),
        },
      },
    });
    try {
      const meeting = await service.request(otherClinicId, {
        meetingTypeId,
        customerName: 'Customer',
        customerPhone: '+14155550100',
        startsAt: initial.toISOString(),
        idempotencyKey: randomUUID(),
      });
      const body = {
        startsAt: replacement.toISOString(),
        idempotencyKey: randomUUID(),
      };
      await database.client.$transaction(async (tx) => {
        await expect(
          service.cancelForCustomer(
            tx,
            otherClinicId,
            '+14155550199',
            meeting.id,
          ),
        ).rejects.toThrow('Meeting not found');
        await expect(
          service.rescheduleInTransaction(tx, ownClinicId, meeting.id, body, {
            kind: 'CUSTOMER',
            phone: '+14155550100',
          }),
        ).rejects.toThrow('Meeting not found');
        await expect(
          service.rescheduleInTransaction(
            tx,
            otherClinicId,
            meeting.id,
            {
              startsAt: '2000-01-01T10:00:00.000Z',
              idempotencyKey: randomUUID(),
            },
            { kind: 'CUSTOMER', phone: '+14155550100' },
          ),
        ).rejects.toThrow('outside the booking window');
      });
      const beforeReplacement =
        await database.client.portfolioMeeting.findUniqueOrThrow({
          where: { id: meeting.id },
        });
      expect(beforeReplacement.status).toBe('CONFIRMED');
      const results = await Promise.all([
        service.reschedule(otherClinicId, 'OWNER', meeting.id, body),
        service.reschedule(otherClinicId, 'OWNER', meeting.id, body),
      ]);
      expect(results[0].id).toBe(results[1].id);
      expect(results[0]).toMatchObject({
        status: 'CONFIRMED',
        startsAt: replacement,
      });
      const old = await database.client.portfolioMeeting.findUniqueOrThrow({
        where: { id: meeting.id },
        include: { notices: true },
      });
      expect(old.status).toBe('CANCELLED');
      expect(old.notices).toHaveLength(3);
      expect(old.notices.every((notice) => notice.status === 'CANCELLED')).toBe(
        true,
      );
      expect(
        await database.client.portfolioMeeting.count({
          where: { clinicId: otherClinicId, status: 'CONFIRMED' },
        }),
      ).toBe(1);
    } finally {
      await database.client.portfolioCalendar.delete({
        where: { id: calendar.id },
      });
    }
  });

  it('saves and audits a profile while blocking staff and cross-tenant access', async () => {
    const path = '/api/v1/business/current';
    const api = request(app.getHttpServer());
    const owner = {
      Authorization: `Bearer ${ownerToken}`,
      'X-Clinic-Id': otherClinicId,
    };
    const staff = {
      Authorization: `Bearer ${accessToken}`,
      'X-Clinic-Id': ownClinicId,
    };
    const foreign = { ...owner, 'X-Clinic-Id': ownClinicId };
    await api.get(path).set(staff).expect(403);
    await api.patch(path).set(staff).send({ name: 'Forbidden' }).expect(403);
    await api.get(path).set(foreign).expect(403);
    await api.patch(path).set(foreign).send({ name: 'Forbidden' }).expect(403);
    await api
      .patch(path)
      .set(owner)
      .send({ id: ownClinicId, name: 'Forbidden' })
      .expect(400);

    const initial = await api.get(path).set(owner).expect(200);
    expect(businessProfileSchema.parse(initial.body)).toMatchObject({
      id: otherClinicId,
      name: 'Isolation Clinic B',
      timezone: 'America/New_York',
    });

    await Promise.all([
      api
        .patch(path)
        .set(owner)
        .send({ description: 'Independent consultancy', address: 'Suite 3' })
        .expect(200),
      api
        .patch(path)
        .set(owner)
        .send({
          ownerName: 'Owner B',
          category: 'AGENCY',
          website: 'https://example.test',
        })
        .expect(200),
    ]);
    await api.patch(path).set(owner).send({ website: null }).expect(200);
    const saved = await api.get(path).set(owner).expect(200);
    expect(businessProfileSchema.parse(saved.body)).toMatchObject({
      id: otherClinicId,
      description: 'Independent consultancy',
      address: 'Suite 3',
      ownerName: 'Owner B',
      category: 'AGENCY',
      website: null,
    });
    expect(
      await database.client.portfolioProfile.findUnique({
        where: { clinicId: ownClinicId },
      }),
    ).toBeNull();
    expect(
      await database.client.auditLog.count({
        where: {
          clinicId: otherClinicId,
          actorUserId: ownerId,
          action: 'BUSINESS_PROFILE_UPDATED',
        },
      }),
    ).toBe(3);
  });
});
