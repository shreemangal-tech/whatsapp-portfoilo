import { createHash, randomUUID } from 'node:crypto';

import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { z } from 'zod';

import {
  authResponseSchema,
  clinicContextSchema,
  clinicMembershipSchema,
  platformClinicSchema,
  provisionedClinicSchema,
  embeddedSignupSessionSchema,
  providerMessageOptionSchema,
  whatsappConnectionSchema,
} from '@clinic/contracts';

import { AppModule } from '../src/app.module.js';
import { configureApplication } from '../src/app.setup.js';
import { DatabaseService } from '../src/database/database.service.js';
import { MailService } from '../src/mail/mail.service.js';
import { CredentialCipher } from '../src/whatsapp/credentials/credential-cipher.js';
import {
  META_HTTP_CLIENT,
  type MetaHttpClient,
  type MetaHttpGetRequest,
  type MetaHttpRequest,
  type MetaHttpResponse,
} from '../src/whatsapp/meta/meta-http-client.js';

if (process.env.DATABASE_URL === undefined) {
  throw new Error('DATABASE_URL is required for platform integration tests.');
}
process.env.AUTH_SECRET = 'test-only-auth-secret-at-least-32-characters';
process.env.TOKEN_ENCRYPTION_KEY = Buffer.alloc(32, 55).toString('base64url');
process.env.TOKEN_ENCRYPTION_KEY_VERSION = '1';
process.env.PLATFORM_BOOTSTRAP_TOKEN =
  'test-only-platform-bootstrap-token-32-characters';
process.env.META_APP_ID = 'test-meta-app-id';
process.env.META_APP_SECRET = 'test-meta-app-secret-at-least-sixteen';
process.env.META_EMBEDDED_SIGNUP_CONFIG_ID = 'test-embedded-config-id';
process.env.META_EMBEDDED_SIGNUP_REDIRECT_URI =
  'https://provider.example.test/whatsapp/callback';

class EmbeddedSignupMetaHttpClient implements MetaHttpClient {
  readonly getResponses: MetaHttpResponse[] = [];
  readonly postRequests: MetaHttpRequest[] = [];
  readonly registrationGates = new Map<
    string,
    {
      release: () => void;
      response: Promise<MetaHttpResponse>;
      started: () => void;
    }
  >();
  registrationFailuresRemaining = 0;
  deferRegistration(phoneNumberId: string): {
    release: () => void;
    started: Promise<void>;
  } {
    let releaseResponse: () => void = () => undefined;
    let markStarted: () => void = () => undefined;
    const response = new Promise<MetaHttpResponse>((resolve) => {
      releaseResponse = () => {
        resolve({ body: { success: true }, headers: {}, status: 200 });
      };
    });
    const started = new Promise<void>((resolve) => {
      markStarted = resolve;
    });
    this.registrationGates.set(phoneNumberId, {
      release: releaseResponse,
      response,
      started: markStarted,
    });
    return { release: releaseResponse, started };
  }
  exchangeCode(): Promise<MetaHttpResponse> {
    return Promise.resolve({
      body: { access_token: 'embedded-signup-secret-access-token' },
      headers: {},
      status: 200,
    });
  }
  get(_input: MetaHttpGetRequest): Promise<MetaHttpResponse> {
    const response = this.getResponses.shift();
    if (response === undefined)
      return Promise.reject(new Error('Unexpected Meta GET.'));
    return Promise.resolve(response);
  }
  post(input: MetaHttpRequest): Promise<MetaHttpResponse> {
    this.postRequests.push(input);
    const deferredPhoneId = [...this.registrationGates.keys()].find((id) =>
      input.url.endsWith(`/${id}/register`),
    );
    if (deferredPhoneId !== undefined) {
      const gate = this.registrationGates.get(deferredPhoneId);
      this.registrationGates.delete(deferredPhoneId);
      gate?.started();
      return gate?.response ?? Promise.reject(new Error('Missing gate.'));
    }
    if (
      input.url.endsWith('/register') &&
      this.registrationFailuresRemaining > 0
    ) {
      this.registrationFailuresRemaining -= 1;
      return Promise.resolve({
        body: {
          error: {
            code: 100,
            message: 'Sanitized registration rejection',
            type: 'OAuthException',
          },
        },
        headers: {},
        status: 400,
      });
    }
    if (input.url.endsWith('/message_templates')) {
      return Promise.resolve({
        body: { category: 'UTILITY', id: 'template-1001', status: 'PENDING' },
        headers: {},
        status: 200,
      });
    }
    return Promise.resolve({
      body: { success: true },
      headers: {},
      status: 200,
    });
  }
}

interface CapturedActivation {
  clinicName: string;
  email: string;
  idempotencyKey: string;
  name: string;
  token: string;
}

class CapturingMailService implements Pick<MailService, 'sendOwnerActivation'> {
  readonly messages: CapturedActivation[] = [];
  failuresRemaining = 0;

  sendOwnerActivation(input: CapturedActivation): Promise<void> {
    if (this.failuresRemaining > 0) {
      this.failuresRemaining -= 1;
      return Promise.reject(new Error('Sanitized test mail failure.'));
    }
    this.messages.push(input);
    return Promise.resolve();
  }
}

describe('Platform Owner and clinic-owner provisioning', () => {
  let app: INestApplication;
  let database: DatabaseService;
  let platformUserId: string | undefined;
  let platformAccessToken: string | undefined;
  let clinicOwnerId: string | undefined;
  let clinicOwnerAccessToken: string | undefined;
  let clinicId: string | undefined;
  let failedClinicId: string | undefined;
  let failedOwnerId: string | undefined;
  let isolationClinicId: string | undefined;
  let metaHttp: EmbeddedSignupMetaHttpClient;
  let mail: CapturingMailService;
  const suffix = randomUUID();
  let platformEmail = `platform-${suffix}@example.test`;
  const clinicOwnerEmail = `clinic-owner-${suffix}@example.test`;
  const password = 'correct horse battery staple';
  const bootstrapToken = 'test-only-platform-bootstrap-token-32-characters';

  beforeAll(async () => {
    metaHttp = new EmbeddedSignupMetaHttpClient();
    mail = new CapturingMailService();
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(META_HTTP_CLIENT)
      .useValue(metaHttp)
      .overrideProvider(MailService)
      .useValue(mail)
      .compile();
    app = moduleRef.createNestApplication();
    configureApplication(app);
    await app.init();
    database = app.get(DatabaseService);
  });

  afterAll(async () => {
    if (clinicId !== undefined) {
      await database.client.auditLog.deleteMany({ where: { clinicId } });
      await database.client.clinic.deleteMany({ where: { id: clinicId } });
    }
    if (isolationClinicId !== undefined) {
      await database.client.auditLog.deleteMany({
        where: { clinicId: isolationClinicId },
      });
      await database.client.clinic.deleteMany({
        where: { id: isolationClinicId },
      });
    }
    if (failedClinicId !== undefined) {
      await database.client.auditLog.deleteMany({
        where: { clinicId: failedClinicId },
      });
      await database.client.clinic.deleteMany({
        where: { id: failedClinicId },
      });
    }
    await database.client.user.deleteMany({
      where: {
        id: {
          in: [platformUserId, clinicOwnerId, failedOwnerId].flatMap((id) =>
            id === undefined ? [] : [id],
          ),
        },
      },
    });
    await app.close();
  });

  function requiredEmail(email: string | null): string {
    if (email === null) throw new Error('Expected an email-backed test user.');
    return email;
  }

  async function login(email: string) {
    const response = await request(app.getHttpServer())
      .post('/api/v1/auth/login')
      .send({ identifier: email, password })
      .expect(200);
    return authResponseSchema.parse(response.body);
  }

  it('bootstraps exactly one Platform Owner without a database edit', async () => {
    const attempts = await Promise.all(
      Array.from({ length: 6 }, (_, index) =>
        request(app.getHttpServer())
          .post('/api/v1/platform/bootstrap')
          .set('X-Platform-Bootstrap-Token', bootstrapToken)
          .send({
            email: `platform-${String(index)}-${suffix}@example.test`,
            name: `Platform Owner ${String(index)}`,
            password,
          }),
      ),
    );
    const successful = attempts.filter(({ status }) => status === 201);
    const rejected = attempts.filter(({ status }) => status === 409);
    expect(successful).toHaveLength(1);
    expect(rejected).toHaveLength(attempts.length - 1);
    platformUserId = z
      .object({ userId: z.uuid() })
      .parse(successful[0]?.body).userId;
    const storedPlatformOwner = await database.client.user.findUniqueOrThrow({
      select: { email: true },
      where: { id: platformUserId },
    });
    platformEmail = requiredEmail(storedPlatformOwner.email);
    expect(
      await database.client.user.count({
        where: { platformRole: 'PLATFORM_OWNER' },
      }),
    ).toBe(1);
    const platform = await login(platformEmail);
    platformAccessToken = platform.accessToken;
    expect(platform.user.platformRole).toBe('PLATFORM_OWNER');

    await request(app.getHttpServer())
      .post('/api/v1/platform/bootstrap')
      .set('X-Platform-Bootstrap-Token', bootstrapToken)
      .send({
        email: `second-${platformEmail}`,
        name: 'Second Platform Owner',
        password,
      })
      .expect(409);
  });

  it('lets the Platform Owner create a clinic and its first OWNER account', async () => {
    if (platformAccessToken === undefined)
      throw new Error('Expected a Platform Owner token.');
    const provisioned = provisionedClinicSchema.parse(
      (
        await request(app.getHttpServer())
          .post('/api/v1/platform/clinics')
          .set('Authorization', `Bearer ${platformAccessToken}`)
          .send({
            clinic: {
              name: 'Provisioned Clinic',
              slug: `provisioned-${suffix}`,
              timezone: 'America/Los_Angeles',
              currency: 'USD',
            },
            owner: {
              email: clinicOwnerEmail,
              name: 'Clinic Owner',
            },
          })
          .expect(201)
      ).body,
    );
    clinicId = provisioned.clinicId;
    clinicOwnerId = provisioned.ownerUserId;
    await expect(
      database.client.clinic.findUniqueOrThrow({
        select: { entitlementMode: true },
        where: { id: provisioned.clinicId },
      }),
    ).resolves.toEqual({ entitlementMode: 'RESTRICTED' });
    expect(provisioned.activationEmailSent).toBe(true);
    expect(provisioned.activationEmailStatus).toBe('SENT');
    expect(provisioned.activationEmailAttemptedAt).not.toBeNull();
    expect(mail.messages).toHaveLength(1);

    await request(app.getHttpServer())
      .post('/api/v1/auth/login')
      .send({ identifier: clinicOwnerEmail, password })
      .expect(401);

    const firstToken = activationToken(mail.messages[0]);
    await database.client.emailVerificationToken.update({
      data: { expiresAt: new Date(Date.now() - 1_000) },
      where: {
        tokenHash: createHash('sha256').update(firstToken).digest('hex'),
      },
    });
    await request(app.getHttpServer())
      .post('/api/v1/auth/owner/activate/confirm')
      .send({ password, token: firstToken })
      .expect(409);

    const resent = await request(app.getHttpServer())
      .post(
        `/api/v1/platform/clinics/${provisioned.clinicId}/owner-invitation/resend`,
      )
      .set('Authorization', `Bearer ${platformAccessToken}`)
      .expect(201);
    expect(resent.body).toMatchObject({
      clinicId: provisioned.clinicId,
      ownerEmail: clinicOwnerEmail,
      status: 'SENT',
    });
    expect(mail.messages).toHaveLength(2);

    const knownRequest = await request(app.getHttpServer())
      .post('/api/v1/auth/owner/activate/request')
      .send({ email: clinicOwnerEmail })
      .expect(202);
    const unknownRequest = await request(app.getHttpServer())
      .post('/api/v1/auth/owner/activate/request')
      .send({ email: `missing-${suffix}@example.test` })
      .expect(202);
    expect(knownRequest.body).toEqual(unknownRequest.body);
    expect(mail.messages).toHaveLength(2);

    const activationTokenValue = activationToken(mail.messages[1]);
    await request(app.getHttpServer())
      .post('/api/v1/auth/owner/activate/confirm')
      .send({ password, token: activationTokenValue })
      .expect(200);
    await request(app.getHttpServer())
      .post('/api/v1/auth/owner/activate/confirm')
      .send({ password, token: activationTokenValue })
      .expect(409);

    const clinics = platformClinicSchema
      .array()
      .parse(
        (
          await request(app.getHttpServer())
            .get('/api/v1/platform/clinics')
            .set('Authorization', `Bearer ${platformAccessToken}`)
            .expect(200)
        ).body,
      );
    expect(clinics).toContainEqual(
      expect.objectContaining({
        id: provisioned.clinicId,
        invitationStatus: 'SENT',
        ownerCount: 1,
        ownerEmail: clinicOwnerEmail,
        ownerStatus: 'ACTIVE',
      }),
    );

    const owner = await login(clinicOwnerEmail);
    clinicOwnerAccessToken = owner.accessToken;
    expect(owner.user.platformRole).toBeNull();
    const memberships = clinicMembershipSchema
      .array()
      .parse(
        (
          await request(app.getHttpServer())
            .get('/api/v1/tenancy/memberships')
            .set('Authorization', `Bearer ${owner.accessToken}`)
            .expect(200)
        ).body,
      );
    expect(
      memberships.some(
        (membership) =>
          membership.clinic.id === provisioned.clinicId &&
          membership.role === 'OWNER',
      ),
    ).toBe(true);
    await request(app.getHttpServer())
      .patch(
        `/api/v1/platform/clinics/${provisioned.clinicId}/owner-invitation`,
      )
      .set('Authorization', `Bearer ${platformAccessToken}`)
      .send({ email: `activated-owner-change-${suffix}@example.test` })
      .expect(409);
    const context = clinicContextSchema.parse(
      (
        await request(app.getHttpServer())
          .get('/api/v1/tenancy/context')
          .set('Authorization', `Bearer ${owner.accessToken}`)
          .set('X-Clinic-Id', provisioned.clinicId)
          .expect(200)
      ).body,
    );
    expect(context.entitlement).toMatchObject({
      features: [],
      source: 'UNASSIGNED',
    });
    await request(app.getHttpServer())
      .post(
        `/api/v1/platform/clinics/${provisioned.clinicId}/owner-invitation/resend`,
      )
      .set('Authorization', `Bearer ${owner.accessToken}`)
      .expect(403);
    await request(app.getHttpServer())
      .patch(
        `/api/v1/platform/clinics/${provisioned.clinicId}/owner-invitation`,
      )
      .set('Authorization', `Bearer ${owner.accessToken}`)
      .send({ email: `other-${suffix}@example.test` })
      .expect(403);
    await request(app.getHttpServer())
      .get('/api/v1/platform/clinics')
      .set('Authorization', `Bearer ${owner.accessToken}`)
      .expect(403);

    await request(app.getHttpServer())
      .get('/api/v1/clinics/current')
      .set('Authorization', `Bearer ${platformAccessToken}`)
      .set('X-Clinic-Id', provisioned.clinicId)
      .expect(200);
  });

  it('preserves a newly created clinic when invitation delivery fails and allows retry', async () => {
    if (platformAccessToken === undefined)
      throw new Error('Expected a Platform Owner token.');
    const email = `failed-owner-${suffix}@example.test`;
    mail.failuresRemaining = 1;
    const created = provisionedClinicSchema.parse(
      (
        await request(app.getHttpServer())
          .post('/api/v1/platform/clinics')
          .set('Authorization', `Bearer ${platformAccessToken}`)
          .send({
            clinic: {
              currency: 'INR',
              name: 'Mail Recovery Clinic',
              slug: `mail-recovery-${suffix}`,
              timezone: 'Asia/Kolkata',
            },
            owner: { email, name: 'Pending Owner' },
          })
          .expect(201)
      ).body,
    );
    failedClinicId = created.clinicId;
    failedOwnerId = created.ownerUserId;
    expect(created).toMatchObject({
      activationEmailSent: false,
      activationEmailStatus: 'FAILED',
    });
    expect(
      await database.client.clinic.findUnique({
        where: { id: created.clinicId },
      }),
    ).not.toBeNull();

    const listed = platformClinicSchema
      .array()
      .parse(
        (
          await request(app.getHttpServer())
            .get('/api/v1/platform/clinics')
            .set('Authorization', `Bearer ${platformAccessToken}`)
            .expect(200)
        ).body,
      );
    expect(listed).toContainEqual(
      expect.objectContaining({
        id: created.clinicId,
        invitationStatus: 'FAILED',
        ownerStatus: 'PENDING_VERIFICATION',
      }),
    );

    const correctedEmail = `corrected-owner-${suffix}@example.test`;
    const updatedInvitation = await request(app.getHttpServer())
      .patch(`/api/v1/platform/clinics/${created.clinicId}/owner-invitation`)
      .set('Authorization', `Bearer ${platformAccessToken}`)
      .send({ email: correctedEmail.toUpperCase() })
      .expect(200);
    expect(updatedInvitation.body).toMatchObject({
      clinicId: created.clinicId,
      ownerEmail: correctedEmail,
      status: 'SENT',
    });
    expect(mail.messages.at(-1)?.email).toBe(correctedEmail);
    expect(
      await database.client.user.findUnique({
        select: { email: true },
        where: { id: created.ownerUserId },
      }),
    ).toEqual({ email: correctedEmail });
    expect(
      await database.client.emailVerificationToken.count({
        where: {
          deliveryStatus: 'FAILED',
          usedAt: null,
          userId: created.ownerUserId,
        },
      }),
    ).toBe(0);
    expect(
      await database.client.auditLog.count({
        where: {
          action: 'PLATFORM_OWNER_INVITATION_EMAIL_UPDATED',
          clinicId: created.clinicId,
        },
      }),
    ).toBe(1);
    await request(app.getHttpServer())
      .patch(`/api/v1/platform/clinics/${created.clinicId}/owner-invitation`)
      .set('Authorization', `Bearer ${platformAccessToken}`)
      .send({ email: platformEmail })
      .expect(409)
      .expect(({ body }) => {
        expect(body).toMatchObject({ code: 'OWNER_EMAIL_ALREADY_IN_USE' });
      });

    const retried = await request(app.getHttpServer())
      .post(
        `/api/v1/platform/clinics/${created.clinicId}/owner-invitation/resend`,
      )
      .set('Authorization', `Bearer ${platformAccessToken}`)
      .expect(201);
    expect(retried.body).toMatchObject({ status: 'SENT' });
    expect(
      await database.client.auditLog.count({
        where: {
          action: 'PLATFORM_OWNER_INVITATION_RETRIED',
          clinicId: created.clinicId,
        },
      }),
    ).toBe(1);
  });

  it('suspends clinic access and restores it without mutating billing', async () => {
    if (clinicId === undefined)
      throw new Error('Expected a provisioned clinic.');
    if (platformAccessToken === undefined)
      throw new Error('Expected a Platform Owner token.');
    if (clinicOwnerAccessToken === undefined)
      throw new Error('Expected a clinic-owner token.');

    const subscriptionBefore =
      await database.client.clinicSubscription.findUnique({
        where: { clinicId },
      });
    const suspended = platformClinicSchema.parse(
      (
        await request(app.getHttpServer())
          .patch(`/api/v1/platform/clinics/${clinicId}/status`)
          .set('Authorization', `Bearer ${platformAccessToken}`)
          .send({ status: 'SUSPENDED' })
          .expect(200)
      ).body,
    );
    expect(suspended.status).toBe('SUSPENDED');

    await request(app.getHttpServer())
      .get('/api/v1/clinics/current')
      .set('Authorization', `Bearer ${clinicOwnerAccessToken}`)
      .set('X-Clinic-Id', clinicId)
      .expect(403);
    const membershipsWhileSuspended = clinicMembershipSchema
      .array()
      .parse(
        (
          await request(app.getHttpServer())
            .get('/api/v1/tenancy/memberships')
            .set('Authorization', `Bearer ${clinicOwnerAccessToken}`)
            .expect(200)
        ).body,
      );
    expect(
      membershipsWhileSuspended.some(
        (membership) => membership.clinic.id === clinicId,
      ),
    ).toBe(false);

    await request(app.getHttpServer())
      .patch(`/api/v1/platform/clinics/${clinicId}/status`)
      .set('Authorization', `Bearer ${clinicOwnerAccessToken}`)
      .send({ status: 'ACTIVE' })
      .expect(403);
    await request(app.getHttpServer())
      .patch(`/api/v1/platform/clinics/${clinicId}/status`)
      .set('Authorization', `Bearer ${platformAccessToken}`)
      .send({ status: 'NOT_A_STATUS' })
      .expect(400);

    expect(
      await database.client.auditLog.count({
        where: { action: 'PLATFORM_CLINIC_STATUS_UPDATED', clinicId },
      }),
    ).toBe(1);
    expect(
      await database.client.clinicSubscription.findUnique({
        where: { clinicId },
      }),
    ).toEqual(subscriptionBefore);

    const reactivated = platformClinicSchema.parse(
      (
        await request(app.getHttpServer())
          .patch(`/api/v1/platform/clinics/${clinicId}/status`)
          .set('Authorization', `Bearer ${platformAccessToken}`)
          .send({ status: 'ACTIVE' })
          .expect(200)
      ).body,
    );
    expect(reactivated.status).toBe('ACTIVE');

    await request(app.getHttpServer())
      .get('/api/v1/clinics/current')
      .set('Authorization', `Bearer ${clinicOwnerAccessToken}`)
      .set('X-Clinic-Id', clinicId)
      .expect(200);
    expect(
      await database.client.auditLog.count({
        where: { action: 'PLATFORM_CLINIC_STATUS_UPDATED', clinicId },
      }),
    ).toBe(2);
  });

  it('completes tenant-bound Embedded Signup without exposing the token', async () => {
    if (clinicId === undefined)
      throw new Error('Expected a provisioned clinic.');
    if (platformAccessToken === undefined)
      throw new Error('Expected a Platform Owner token.');
    await database.client.whatsAppPlatformState.upsert({
      create: { callbackVerifiedAt: new Date(), provider: 'META' },
      update: { callbackVerifiedAt: new Date() },
      where: { provider: 'META' },
    });
    const session = embeddedSignupSessionSchema.parse(
      (
        await request(app.getHttpServer())
          .post(`/api/v1/platform/clinics/${clinicId}/whatsapp/signup-session`)
          .set('Authorization', `Bearer ${platformAccessToken}`)
          .expect(201)
      ).body,
    );
    metaHttp.getResponses.push(
      {
        body: { id: '820000000001', name: 'Embedded Clinic WABA' },
        headers: {},
        status: 200,
      },
      {
        body: {
          data: [
            {
              display_phone_number: '+1 415 555 2001',
              id: '920000000001',
            },
          ],
        },
        headers: {},
        status: 200,
      },
    );
    const response = await request(app.getHttpServer())
      .post(`/api/v1/platform/clinics/${clinicId}/whatsapp/complete-signup`)
      .set('Authorization', `Bearer ${platformAccessToken}`)
      .send({
        code: 'one-time-embedded-code',
        phoneNumberId: '920000000001',
        state: session.state,
        wabaId: '820000000001',
      })
      .expect(201);
    const connection = whatsappConnectionSchema.parse(response.body);
    expect(connection).toMatchObject({
      assetsStatus: 'VALIDATED',
      connectionStatus: 'CONNECTED',
      credentialsStatus: 'VALIDATED',
      phoneRegistrationStatus: 'REGISTERED',
      subscriptionStatus: 'SUBSCRIBED',
    });
    expect(JSON.stringify(response.body)).not.toContain(
      'embedded-signup-secret-access-token',
    );
    const persisted =
      await database.client.whatsAppConnection.findUniqueOrThrow({
        where: { clinicId },
      });
    expect(persisted.accessTokenCiphertext).not.toContain(
      'embedded-signup-secret-access-token',
    );
    expect(persisted.registrationPinCiphertext).not.toBeNull();
    const registrationRequest = metaHttp.postRequests.find(({ url }) =>
      url.endsWith('/920000000001/register'),
    );
    const registrationBody = z
      .object({
        messaging_product: z.literal('whatsapp'),
        pin: z.string().regex(/^\d{6}$/),
      })
      .parse(registrationRequest?.body);
    expect(
      metaHttp.postRequests.some(({ url }) =>
        url.endsWith('/820000000001/subscribed_apps'),
      ),
    ).toBe(true);
    const plaintextPin = registrationBody.pin;
    expect(persisted.registrationPinCiphertext).not.toContain(plaintextPin);
    expect(JSON.stringify(response.body)).not.toContain(plaintextPin);

    await request(app.getHttpServer())
      .post(`/api/v1/platform/clinics/${clinicId}/whatsapp/complete-signup`)
      .set('Authorization', `Bearer ${platformAccessToken}`)
      .send({
        code: 'one-time-embedded-code',
        phoneNumberId: '920000000001',
        state: session.state,
        wabaId: '820000000001',
      })
      .expect(409);
  });

  it('prevents an older overlapping signup from updating the newer clinic connection', async () => {
    if (clinicId === undefined || platformAccessToken === undefined)
      throw new Error('Expected the platform clinic and token.');
    const expectedClinicId = clinicId;
    const expectedPlatformAccessToken = platformAccessToken;
    const [olderSession, newerSession] = await Promise.all(
      ['older', 'newer'].map(async () =>
        embeddedSignupSessionSchema.parse(
          (
            await request(app.getHttpServer())
              .post(
                `/api/v1/platform/clinics/${expectedClinicId}/whatsapp/signup-session`,
              )
              .set('Authorization', `Bearer ${expectedPlatformAccessToken}`)
              .expect(201)
          ).body,
        ),
      ),
    );
    if (olderSession === undefined || newerSession === undefined)
      throw new Error('Expected two signup sessions.');

    const olderPhoneId = '920000000011';
    const olderWabaId = '820000000011';
    const newerPhoneId = '920000000012';
    const newerWabaId = '820000000012';
    metaHttp.getResponses.push(
      { body: { id: olderWabaId }, headers: {}, status: 200 },
      {
        body: { data: [{ id: olderPhoneId }] },
        headers: {},
        status: 200,
      },
    );
    const olderRegistration = metaHttp.deferRegistration(olderPhoneId);
    const olderRequest = request(app.getHttpServer())
      .post(`/api/v1/platform/clinics/${clinicId}/whatsapp/complete-signup`)
      .set('Authorization', `Bearer ${platformAccessToken}`)
      .send({
        code: 'older-overlapping-code',
        phoneNumberId: olderPhoneId,
        state: olderSession.state,
        wabaId: olderWabaId,
      })
      .then((response) => response);
    await olderRegistration.started;

    metaHttp.getResponses.push(
      { body: { id: newerWabaId }, headers: {}, status: 200 },
      {
        body: { data: [{ id: newerPhoneId }] },
        headers: {},
        status: 200,
      },
    );
    await request(app.getHttpServer())
      .post(`/api/v1/platform/clinics/${clinicId}/whatsapp/complete-signup`)
      .set('Authorization', `Bearer ${platformAccessToken}`)
      .send({
        code: 'newer-overlapping-code',
        phoneNumberId: newerPhoneId,
        state: newerSession.state,
        wabaId: newerWabaId,
      })
      .expect(201);

    olderRegistration.release();
    const superseded = await olderRequest;
    expect(superseded.status).toBe(409);
    expect(superseded.body).toMatchObject({
      code: 'EMBEDDED_SIGNUP_ATTEMPT_SUPERSEDED',
    });
    expect(
      metaHttp.postRequests.some(({ url }) =>
        url.endsWith(`/${olderWabaId}/subscribed_apps`),
      ),
    ).toBe(false);
    const persisted =
      await database.client.whatsAppConnection.findUniqueOrThrow({
        where: { clinicId },
      });
    expect(persisted).toMatchObject({
      connectionStatus: 'CONNECTED',
      lastErrorCode: null,
      phoneNumberId: newerPhoneId,
      phoneRegistrationStatus: 'REGISTERED',
      subscriptionStatus: 'SUBSCRIBED',
      wabaId: newerWabaId,
    });
    expect(persisted.signupAttemptId).toBeTypeOf('string');
  });

  it('lets a legacy connection marked for phone registration restart Embedded Signup', async () => {
    if (clinicId === undefined || platformAccessToken === undefined)
      throw new Error('Expected the platform clinic and token.');
    await database.client.whatsAppConnection.update({
      data: {
        connectionStatus: 'ERROR',
        lastErrorAt: new Date(),
        lastErrorCode: 'PHONE_REGISTRATION_REQUIRED',
        phoneRegisteredAt: null,
        phoneRegistrationStatus: 'NOT_REGISTERED',
      },
      where: { clinicId },
    });
    const clinics = platformClinicSchema
      .array()
      .parse(
        (
          await request(app.getHttpServer())
            .get('/api/v1/platform/clinics')
            .set('Authorization', `Bearer ${platformAccessToken}`)
            .expect(200)
        ).body,
      );
    expect(clinics.find(({ id }) => id === clinicId)?.whatsappStatus).toBe(
      'ERROR',
    );
    embeddedSignupSessionSchema.parse(
      (
        await request(app.getHttpServer())
          .post(`/api/v1/platform/clinics/${clinicId}/whatsapp/signup-session`)
          .set('Authorization', `Bearer ${platformAccessToken}`)
          .expect(201)
      ).body,
    );
  });

  it('keeps registration failure disconnected and retries with the same encrypted PIN', async () => {
    if (clinicId === undefined || platformAccessToken === undefined)
      throw new Error('Expected the platform clinic and token.');
    const firstSession = embeddedSignupSessionSchema.parse(
      (
        await request(app.getHttpServer())
          .post(`/api/v1/platform/clinics/${clinicId}/whatsapp/signup-session`)
          .set('Authorization', `Bearer ${platformAccessToken}`)
          .expect(201)
      ).body,
    );
    metaHttp.getResponses.push(
      { body: { id: '820000000001' }, headers: {}, status: 200 },
      {
        body: { data: [{ id: '920000000001' }] },
        headers: {},
        status: 200,
      },
    );
    metaHttp.registrationFailuresRemaining = 1;
    const requestCountBeforeFailure = metaHttp.postRequests.length;
    const failed = await request(app.getHttpServer())
      .post(`/api/v1/platform/clinics/${clinicId}/whatsapp/complete-signup`)
      .set('Authorization', `Bearer ${platformAccessToken}`)
      .send({
        code: 'registration-failure-code',
        phoneNumberId: '920000000001',
        state: firstSession.state,
        wabaId: '820000000001',
      })
      .expect(409);
    expect(failed.body).toMatchObject({
      code: 'WHATSAPP_PHONE_REGISTRATION_FAILED',
    });
    const failedConnection =
      await database.client.whatsAppConnection.findUniqueOrThrow({
        where: { clinicId },
      });
    expect(failedConnection).toMatchObject({
      connectionStatus: 'ERROR',
      phoneRegisteredAt: null,
      phoneRegistrationStatus: 'ERROR',
      subscriptionStatus: 'NOT_CONFIGURED',
    });
    const failedRequest = metaHttp.postRequests
      .slice(requestCountBeforeFailure)
      .find(({ url }) => url.endsWith('/920000000001/register'));
    const firstPin = (failedRequest?.body as { pin?: unknown }).pin;
    expect(firstPin).toEqual(expect.stringMatching(/^\d{6}$/));

    await database.client.whatsAppPlatformState.upsert({
      create: { callbackVerifiedAt: new Date(), provider: 'META' },
      update: { callbackVerifiedAt: new Date() },
      where: { provider: 'META' },
    });
    const retrySession = embeddedSignupSessionSchema.parse(
      (
        await request(app.getHttpServer())
          .post(`/api/v1/platform/clinics/${clinicId}/whatsapp/signup-session`)
          .set('Authorization', `Bearer ${platformAccessToken}`)
          .expect(201)
      ).body,
    );
    metaHttp.getResponses.push(
      { body: { id: '820000000001' }, headers: {}, status: 200 },
      {
        body: { data: [{ id: '920000000001' }] },
        headers: {},
        status: 200,
      },
    );
    const requestCountBeforeRetry = metaHttp.postRequests.length;
    const retried = whatsappConnectionSchema.parse(
      (
        await request(app.getHttpServer())
          .post(`/api/v1/platform/clinics/${clinicId}/whatsapp/complete-signup`)
          .set('Authorization', `Bearer ${platformAccessToken}`)
          .send({
            code: 'registration-retry-code',
            phoneNumberId: '920000000001',
            state: retrySession.state,
            wabaId: '820000000001',
          })
          .expect(201)
      ).body,
    );
    expect(retried).toMatchObject({
      connectionStatus: 'CONNECTED',
      phoneRegistrationStatus: 'REGISTERED',
      subscriptionStatus: 'SUBSCRIBED',
    });
    const retryRequest = metaHttp.postRequests
      .slice(requestCountBeforeRetry)
      .find(({ url }) => url.endsWith('/920000000001/register'));
    expect((retryRequest?.body as { pin?: unknown }).pin).toBe(firstPin);
    const saved = await database.client.whatsAppConnection.findUniqueOrThrow({
      where: { clinicId },
    });
    const cipher = app.get(CredentialCipher);
    expect(
      cipher.decrypt(
        saved.registrationPinCiphertext ?? '',
        saved.tokenKeyVersion,
      ),
    ).toBe(firstPin);
  });

  it('does not register or attach a phone number owned by another clinic', async () => {
    if (clinicId === undefined || platformAccessToken === undefined)
      throw new Error('Expected the platform clinic and token.');
    const otherClinic = await database.client.clinic.create({
      data: {
        currency: 'USD',
        name: 'Isolated Embedded Signup Clinic',
        slug: `isolated-signup-${suffix}`,
        timezone: 'America/Los_Angeles',
      },
    });
    isolationClinicId = otherClinic.id;
    const session = embeddedSignupSessionSchema.parse(
      (
        await request(app.getHttpServer())
          .post(
            `/api/v1/platform/clinics/${otherClinic.id}/whatsapp/signup-session`,
          )
          .set('Authorization', `Bearer ${platformAccessToken}`)
          .expect(201)
      ).body,
    );
    metaHttp.getResponses.push(
      { body: { id: '820000000001' }, headers: {}, status: 200 },
      {
        body: { data: [{ id: '920000000001' }] },
        headers: {},
        status: 200,
      },
    );
    const postCount = metaHttp.postRequests.length;
    const response = await request(app.getHttpServer())
      .post(
        `/api/v1/platform/clinics/${otherClinic.id}/whatsapp/complete-signup`,
      )
      .set('Authorization', `Bearer ${platformAccessToken}`)
      .send({
        code: 'cross-tenant-phone-code',
        phoneNumberId: '920000000001',
        state: session.state,
        wabaId: '820000000001',
      })
      .expect(409);

    expect(response.body).toMatchObject({
      code: 'WHATSAPP_CONNECTION_CONFLICT',
    });
    expect(metaHttp.postRequests).toHaveLength(postCount);
    expect(
      await database.client.whatsAppConnection.findUnique({
        where: { clinicId: otherClinic.id },
      }),
    ).toBeNull();
    expect(
      await database.client.whatsAppConnection.findUnique({
        where: { clinicId },
      }),
    ).toMatchObject({ phoneNumberId: '920000000001' });
  });

  it('keeps predefined patient-message setup in the Platform Owner workspace', async () => {
    if (clinicId === undefined)
      throw new Error('Expected a provisioned clinic.');
    if (
      platformAccessToken === undefined ||
      clinicOwnerAccessToken === undefined
    )
      throw new Error('Expected platform and clinic-owner tokens.');
    await database.client.whatsAppConnection.update({
      data: { connectionStatus: 'CONNECTED' },
      where: { clinicId },
    });

    await request(app.getHttpServer())
      .get(`/api/v1/platform/clinics/${clinicId}/whatsapp/message-options`)
      .set('Authorization', `Bearer ${clinicOwnerAccessToken}`)
      .expect(403);

    const options = providerMessageOptionSchema
      .array()
      .parse(
        (
          await request(app.getHttpServer())
            .get(
              `/api/v1/platform/clinics/${clinicId}/whatsapp/message-options`,
            )
            .set('Authorization', `Bearer ${platformAccessToken}`)
            .expect(200)
        ).body,
      );
    const option = options.find(
      ({ languageCode, purpose }) =>
        languageCode === 'en_US' && purpose === 'PATIENT_CONTACT',
    );
    if (option === undefined)
      throw new Error('Expected a patient contact option.');
    metaHttp.getResponses.push({
      body: { data: [] },
      headers: {},
      status: 200,
    });
    const setup = providerMessageOptionSchema.parse(
      (
        await request(app.getHttpServer())
          .post(
            `/api/v1/platform/clinics/${clinicId}/whatsapp/message-options/${option.id}/setup`,
          )
          .set('Authorization', `Bearer ${platformAccessToken}`)
          .send({})
          .expect(201)
      ).body,
    );
    expect(setup).toMatchObject({
      purpose: 'PATIENT_CONTACT',
      status: 'WAITING_FOR_META',
    });

    const stored = await database.client.messageTemplate.findFirst({
      where: { blueprintId: option.id, clinicId },
    });
    expect(stored).toMatchObject({ purpose: 'PATIENT_CONTACT' });
  });

  it('generates a slug for the business form and still requires one for clinics', async () => {
    if (platformAccessToken === undefined)
      throw new Error('Expected a Platform Owner token.');
    const input = {
      clinic: {
        name: 'Business without a slug',
        timezone: 'Asia/Kolkata',
        currency: 'INR',
      },
      owner: {
        email: `business-owner-${suffix}@example.test`,
        name: 'Business Owner',
      },
    };

    await request(app.getHttpServer())
      .post('/api/v1/platform/clinics')
      .set('Authorization', `Bearer ${platformAccessToken}`)
      .send(input)
      .expect(409);

    const response = await request(app.getHttpServer())
      .post('/api/v1/platform/businesses')
      .set('Authorization', `Bearer ${platformAccessToken}`)
      .send(input)
      .expect(201);
    const business = provisionedClinicSchema.parse(response.body);

    try {
      const stored = await database.client.clinic.findUniqueOrThrow({
        select: { businessWorkspace: true, slug: true },
        where: { id: business.clinicId },
      });
      expect(stored.businessWorkspace).toBe(true);
      expect(stored.slug).toMatch(/^business-without-a-slug-[a-f0-9]{12}$/);
    } finally {
      await database.client.auditLog.deleteMany({
        where: { clinicId: business.clinicId },
      });
      await database.client.clinic.delete({ where: { id: business.clinicId } });
      await database.client.user.delete({
        where: { id: business.ownerUserId },
      });
    }
  });
});

function activationToken(message: CapturedActivation | undefined): string {
  if (message === undefined) throw new Error('Expected an activation email.');
  return message.token;
}
