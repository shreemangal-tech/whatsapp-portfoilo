import { randomUUID } from 'node:crypto';

import type { INestApplication } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import {
  approvedRecoveryCopySchema,
  authResponseSchema,
  clinicMessageCapabilitiesSchema,
  defaultBusinessAssistantText,
  teamMemberSchema,
  whatsappConnectionSchema,
  whatsappConnectionTestResultSchema,
} from '@clinic/contracts';

import { AppModule } from '../src/app.module.js';
import { configureApplication } from '../src/app.setup.js';
import { PasswordHasher } from '../src/auth/password-hasher.service.js';
import { DatabaseService } from '../src/database/database.service.js';
import { CredentialCipher } from '../src/whatsapp/credentials/credential-cipher.js';
import {
  META_HTTP_CLIENT,
  type MetaHttpClient,
  type MetaHttpGetRequest,
  type MetaHttpRequest,
  type MetaHttpResponse,
} from '../src/whatsapp/meta/meta-http-client.js';
import {
  OUTBOUND_MESSAGE_QUEUE,
  type OutboundMessageJobData,
  type OutboundMessageQueue,
} from '../src/whatsapp/outbound/outbound-message-queue.js';

if (process.env.DATABASE_URL === undefined) {
  throw new Error('DATABASE_URL is required for onboarding integration tests.');
}
process.env.AUTH_SECRET = 'test-only-auth-secret-at-least-32-characters';
const currentEncryptionKey = Buffer.alloc(32, 41).toString('base64url');
const previousEncryptionKey = Buffer.alloc(32, 40).toString('base64url');
process.env.TOKEN_ENCRYPTION_KEY = currentEncryptionKey;
process.env.TOKEN_ENCRYPTION_KEY_VERSION = '2';
process.env.TOKEN_ENCRYPTION_KEYS_JSON = JSON.stringify({
  1: previousEncryptionKey,
});

class RecordingOutboundQueue implements OutboundMessageQueue {
  readonly jobs = new Map<string, OutboundMessageJobData>();

  enqueue(data: OutboundMessageJobData): Promise<void> {
    this.jobs.set(data.messageId, data);
    return Promise.resolve();
  }
}

class RecordingMetaHttpClient implements MetaHttpClient {
  deleteResponses: MetaHttpResponse[] = [];
  responses: MetaHttpResponse[] = [];
  postResponses: MetaHttpResponse[] = [];
  get(_input: MetaHttpGetRequest): Promise<MetaHttpResponse> {
    const response = this.responses.shift();
    if (response === undefined)
      return Promise.reject(new Error('Unexpected Meta GET.'));
    return Promise.resolve(response);
  }
  post(_input: MetaHttpRequest): Promise<MetaHttpResponse> {
    const response = this.postResponses.shift();
    if (response === undefined)
      return Promise.reject(new Error('Unexpected Meta POST.'));
    return Promise.resolve(response);
  }
  delete(_input: MetaHttpGetRequest): Promise<MetaHttpResponse> {
    const response = this.deleteResponses.shift();
    if (response === undefined)
      return Promise.reject(new Error('Unexpected Meta DELETE.'));
    return Promise.resolve(response);
  }
}

describe('settings and onboarding', () => {
  let app: INestApplication;
  let database: DatabaseService;
  let clinicId: string;
  let otherClinicId: string;
  let ownerId: string;
  let receptionistId: string;
  let ownerMembershipId: string;
  let otherMembershipId: string;
  let ownerToken: string;
  let receptionistToken: string;
  let createdUserId: string | undefined;
  let queue: RecordingOutboundQueue;
  let metaHttp: RecordingMetaHttpClient;
  const suffix = randomUUID();
  const password = 'correct horse battery staple';

  beforeAll(async () => {
    queue = new RecordingOutboundQueue();
    metaHttp = new RecordingMetaHttpClient();
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(OUTBOUND_MESSAGE_QUEUE)
      .useValue(queue)
      .overrideProvider(META_HTTP_CLIENT)
      .useValue(metaHttp)
      .compile();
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
          name: 'Onboarding Clinic',
          slug: `onboarding-${suffix}`,
          timezone: 'UTC',
        },
      });
      const otherClinic = await transaction.clinic.create({
        data: {
          currency: 'USD',
          entitlementMode: 'LEGACY_FULL_ACCESS',
          name: 'Other Onboarding Clinic',
          slug: `onboarding-other-${suffix}`,
          timezone: 'UTC',
        },
      });
      const owner = await transaction.user.create({
        data: {
          email: `onboarding-owner-${suffix}@example.test`,
          emailVerifiedAt: new Date(),
          name: 'Onboarding Owner',
          passwordHash,
        },
      });
      const receptionist = await transaction.user.create({
        data: {
          email: `onboarding-reception-${suffix}@example.test`,
          name: 'Onboarding Reception',
          passwordHash,
        },
      });
      const ownerMembership = await transaction.clinicUser.create({
        data: { clinicId: clinic.id, role: 'OWNER', userId: owner.id },
      });
      await transaction.clinicUser.create({
        data: {
          clinicId: clinic.id,
          role: 'RECEPTIONIST',
          userId: receptionist.id,
        },
      });
      const otherMembership = await transaction.clinicUser.create({
        data: { clinicId: otherClinic.id, role: 'OWNER', userId: owner.id },
      });
      return {
        clinic,
        otherClinic,
        owner,
        receptionist,
        ownerMembership,
        otherMembership,
      };
    });
    clinicId = created.clinic.id;
    otherClinicId = created.otherClinic.id;
    ownerId = created.owner.id;
    receptionistId = created.receptionist.id;
    ownerMembershipId = created.ownerMembership.id;
    otherMembershipId = created.otherMembership.id;
    ownerToken = await login(requiredEmail(created.owner.email));
    receptionistToken = await login(requiredEmail(created.receptionist.email));
  });

  afterAll(async () => {
    await database.client.auditLog.deleteMany({
      where: { clinicId: { in: [clinicId, otherClinicId] } },
    });
    await database.client.clinic.deleteMany({
      where: { id: { in: [clinicId, otherClinicId] } },
    });
    await database.client.user.deleteMany({
      where: {
        id: {
          in: [
            ownerId,
            receptionistId,
            ...(createdUserId === undefined ? [] : [createdUserId]),
          ],
        },
      },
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
    method: 'delete' | 'get' | 'patch' | 'post' | 'put',
    path: string,
    selectedClinic = clinicId,
    token = ownerToken,
  ) {
    return request(app.getHttpServer())
      [method](path)
      .set('Authorization', `Bearer ${token}`)
      .set('X-Clinic-Id', selectedClinic);
  }

  it('configures encrypted WhatsApp credentials without returning secrets', async () => {
    const empty = whatsappConnectionSchema.parse(
      (await api('get', '/api/v1/whatsapp/connection').expect(200)).body,
    );
    expect(empty.configured).toBe(false);
    const response = await api('post', '/api/v1/whatsapp/connection')
      .send({
        accessToken: 'provider-access-token-never-returned',
        verifyToken: 'provider-verify-token-never-returned',
        wabaId: '12345678901',
        phoneNumberId: '10987654321',
        displayPhoneNumber: '+1 415 555 0123',
        businessAccountName: 'Onboarding WABA',
      })
      .expect(201);
    const connection = whatsappConnectionSchema.parse(response.body);
    expect(connection).toMatchObject({
      assetsStatus: 'UNVALIDATED',
      configured: true,
      connectionStatus: 'PENDING',
      credentialsStatus: 'STORED',
      ready: false,
      subscriptionStatus: 'NOT_CONFIGURED',
    });
    expect(JSON.stringify(response.body)).not.toContain('never-returned');
    const persisted =
      await database.client.whatsAppConnection.findUniqueOrThrow({
        where: { clinicId },
      });
    expect(persisted.accessTokenCiphertext).not.toContain(
      'provider-access-token',
    );
    expect(
      await database.client.auditLog.findFirst({
        where: { action: 'WHATSAPP_CONNECTION_CREATED', clinicId },
      }),
    ).not.toBeNull();

    metaHttp.responses.push(
      {
        body: { id: '12345678901', name: 'Validated Onboarding WABA' },
        headers: {},
        status: 200,
      },
      {
        body: {
          data: [
            {
              display_phone_number: '+1 415 555 0123',
              id: '10987654321',
            },
          ],
        },
        headers: {},
        status: 200,
      },
    );
    const validated = whatsappConnectionSchema.parse(
      (await api('post', '/api/v1/whatsapp/connection/validate').expect(201))
        .body,
    );
    expect(validated).toMatchObject({
      assetsStatus: 'VALIDATED',
      credentialsStatus: 'VALIDATED',
      ready: false,
    });
    expect(validated.readinessReasons).toContain(
      'WEBHOOK_CALLBACK_NOT_VERIFIED',
    );
    expect(validated.readinessReasons).toContain('WEBHOOK_NOT_SUBSCRIBED');
    expect(validated.readinessReasons).toContain('PHONE_NOT_REGISTERED');

    const subscriptionBlocked = await api(
      'post',
      '/api/v1/whatsapp/connection/subscribe',
    ).expect(409);
    expect(subscriptionBlocked.body).toMatchObject({
      code: 'WHATSAPP_CONNECTION_NOT_VALIDATED',
    });
  });

  it('prevents a provider phone identity from crossing clinic boundaries', async () => {
    await api('post', '/api/v1/whatsapp/connection', otherClinicId)
      .send({
        accessToken: 'other-provider-access-token-value',
        verifyToken: 'other-provider-verify-token-value',
        wabaId: '22222222222',
        phoneNumberId: '33333333333',
        displayPhoneNumber: '+1 415 555 0999',
      })
      .expect(201);
    const conflict = await api('post', '/api/v1/whatsapp/connection')
      .send({
        accessToken: 'updated-provider-access-token',
        verifyToken: 'updated-provider-verify-token',
        wabaId: '22222222222',
        phoneNumberId: '33333333333',
        displayPhoneNumber: '+1 415 555 0999',
      })
      .expect(409);
    expect(conflict.body).toMatchObject({
      code: 'WHATSAPP_CONNECTION_CONFLICT',
    });
  });

  it('replaces only the Meta access token and preserves the webhook credential', async () => {
    metaHttp.responses.push(
      {
        body: { id: '12345678901', name: 'Validated Onboarding WABA' },
        headers: {},
        status: 200,
      },
      {
        body: {
          data: [
            {
              display_phone_number: '+1 415 555 0123',
              id: '10987654321',
            },
          ],
        },
        headers: {},
        status: 200,
      },
    );
    const response = await api(
      'post',
      '/api/v1/whatsapp/connection/access-token',
    )
      .send({ accessToken: 'replacement-provider-access-token-value' })
      .expect(201);
    const connection = whatsappConnectionSchema.parse(response.body);
    expect(connection).toMatchObject({
      assetsStatus: 'VALIDATED',
      credentialsStatus: 'VALIDATED',
      phoneRegistrationStatus: 'NOT_REGISTERED',
      subscriptionStatus: 'NOT_CONFIGURED',
    });
    expect(JSON.stringify(response.body)).not.toContain('replacement-provider');

    const persisted =
      await database.client.whatsAppConnection.findUniqueOrThrow({
        where: { clinicId },
      });
    const currentCipher = new CredentialCipher(
      new ConfigService({
        TOKEN_ENCRYPTION_KEY: currentEncryptionKey,
        TOKEN_ENCRYPTION_KEY_VERSION: '2',
      }),
    );
    expect(
      currentCipher.decrypt(
        persisted.accessTokenCiphertext,
        persisted.tokenKeyVersion,
      ),
    ).toBe('replacement-provider-access-token-value');
    expect(
      currentCipher.decrypt(
        persisted.verifyTokenCiphertext,
        persisted.tokenKeyVersion,
      ),
    ).toBe('provider-verify-token-never-returned');
    expect(
      await database.client.auditLog.findFirst({
        where: { action: 'WHATSAPP_ACCESS_TOKEN_UPDATED', clinicId },
      }),
    ).not.toBeNull();

    await api(
      'post',
      '/api/v1/whatsapp/connection/access-token',
      clinicId,
      receptionistToken,
    )
      .send({ accessToken: 'unauthorized-replacement-token' })
      .expect(403);
  });

  it('rotates legacy encrypted credentials without exposing plaintext', async () => {
    const legacyCipher = new CredentialCipher(
      new ConfigService({
        TOKEN_ENCRYPTION_KEY: previousEncryptionKey,
        TOKEN_ENCRYPTION_KEY_VERSION: '1',
      }),
    );
    const legacyAccess = legacyCipher.encrypt(
      'legacy-provider-access-token-never-returned',
    );
    const legacyVerify = legacyCipher.encrypt(
      'legacy-provider-verify-token-never-returned',
    );
    await database.client.whatsAppConnection.update({
      data: {
        accessTokenCiphertext: legacyAccess.ciphertext,
        tokenKeyVersion: 1,
        verifyTokenCiphertext: legacyVerify.ciphertext,
      },
      where: { clinicId },
    });
    const response = await api(
      'post',
      '/api/v1/whatsapp/connection/rotate-credentials',
    ).expect(201);
    whatsappConnectionSchema.parse(response.body);
    expect(JSON.stringify(response.body)).not.toContain('never-returned');
    const rotated = await database.client.whatsAppConnection.findUniqueOrThrow({
      where: { clinicId },
    });
    expect(rotated.tokenKeyVersion).toBe(2);
    const currentCipher = new CredentialCipher(
      new ConfigService({
        TOKEN_ENCRYPTION_KEY: currentEncryptionKey,
        TOKEN_ENCRYPTION_KEY_VERSION: '2',
      }),
    );
    expect(currentCipher.decrypt(rotated.accessTokenCiphertext, 2)).toBe(
      'legacy-provider-access-token-never-returned',
    );
    expect(
      await database.client.auditLog.findFirst({
        where: { action: 'WHATSAPP_CREDENTIALS_ROTATED', clinicId },
      }),
    ).not.toBeNull();
  });

  it('creates, lists, updates, and audits a clinic team member', async () => {
    const created = teamMemberSchema.parse(
      (
        await api('post', '/api/v1/team')
          .send({
            email: `new-receptionist-${suffix}@example.test`,
            name: 'New Receptionist',
            initialPassword: 'initial-password-strong',
            role: 'RECEPTIONIST',
          })
          .expect(201)
      ).body,
    );
    createdUserId = created.userId;
    expect(created.mustChangePassword).toBe(true);
    const list = teamMemberSchema
      .array()
      .parse((await api('get', '/api/v1/team').expect(200)).body);
    expect(list.some(({ id }) => id === created.id)).toBe(true);
    const updated = teamMemberSchema.parse(
      (
        await api('patch', `/api/v1/team/${created.id}`)
          .send({ status: 'DISABLED' })
          .expect(200)
      ).body,
    );
    expect(updated.status).toBe('DISABLED');
    expect(
      await database.client.auditLog.count({
        where: {
          clinicId,
          entityId: created.id,
          action: { in: ['TEAM_MEMBER_ADDED', 'TEAM_MEMBER_UPDATED'] },
        },
      }),
    ).toBe(2);
  });

  it('protects owner and cross-tenant memberships and enforces owner-only access', async () => {
    const protectedOwner = await api(
      'patch',
      `/api/v1/team/${ownerMembershipId}`,
    )
      .send({ status: 'DISABLED' })
      .expect(409);
    expect(protectedOwner.body).toMatchObject({ code: 'TEAM_OWNER_PROTECTED' });
    await api('patch', `/api/v1/team/${otherMembershipId}`)
      .send({ status: 'DISABLED' })
      .expect(404);
    await api('get', '/api/v1/team', clinicId, receptionistToken).expect(403);
    await api(
      'get',
      '/api/v1/whatsapp/connection',
      clinicId,
      receptionistToken,
    ).expect(403);
  });

  it('exposes only clinic-safe message readiness to every clinic role', async () => {
    await database.client.messageTemplate.createMany({
      data: [
        {
          approvalStatus: 'APPROVED',
          category: 'UTILITY',
          clinicId,
          componentsJson: [{ text: 'Reminder {{1}}', type: 'BODY' }],
          isActive: true,
          languageCode: 'en_US',
          parameterMappingJson: ['PATIENT_NAME'],
          provider: 'META',
          providerTemplateName: `reminder_capability_${suffix.replaceAll('-', '')}`,
          purpose: 'APPOINTMENT_REMINDER',
        },
        {
          approvalStatus: 'APPROVED',
          category: 'UTILITY',
          clinicId: otherClinicId,
          componentsJson: [{ text: 'Contact us', type: 'BODY' }],
          isActive: true,
          languageCode: 'en_US',
          parameterMappingJson: [],
          provider: 'META',
          providerTemplateName: `other_contact_${suffix.replaceAll('-', '')}`,
          purpose: 'PATIENT_CONTACT',
        },
      ],
    });

    const capabilities = clinicMessageCapabilitiesSchema.parse(
      (
        await api(
          'get',
          '/api/v1/whatsapp/templates/capabilities',
          clinicId,
          receptionistToken,
        ).expect(200)
      ).body,
    );
    expect(capabilities).toEqual({
      appointmentConfirmationReady: false,
      reminderReady: true,
      staffFollowUpReady: false,
    });
  });

  it('queues and persists an approved-template connection test', async () => {
    const connection = await database.client.whatsAppConnection.update({
      data: { connectionStatus: 'CONNECTED' },
      where: { clinicId },
    });
    const records = await database.client.$transaction(async (transaction) => {
      const patient = await transaction.patient.create({
        data: {
          clinicId,
          name: 'Test Recipient',
          whatsappE164: `+1${suffix.replace(/\D/g, '').padEnd(10, '0').slice(0, 10)}`,
        },
      });
      const conversation = await transaction.conversation.create({
        data: {
          clinicId,
          patientId: patient.id,
          whatsappPhoneNumberId: connection.phoneNumberId,
        },
      });
      const template = await transaction.messageTemplate.create({
        data: {
          approvalStatus: 'APPROVED',
          category: 'UTILITY',
          clinicId,
          componentsJson: [{ text: 'Connection test', type: 'BODY' }],
          isActive: true,
          languageCode: 'en_US',
          parameterMappingJson: [],
          provider: 'META',
          providerTemplateName: `connection_test_${suffix.replaceAll('-', '')}`,
          purpose: 'PATIENT_CONTACT',
        },
      });
      const marketingTemplate = await transaction.messageTemplate.create({
        data: {
          approvalStatus: 'APPROVED',
          category: 'MARKETING',
          clinicId,
          componentsJson: [{ text: 'Marketing sample', type: 'BODY' }],
          isActive: true,
          languageCode: 'en_US',
          parameterMappingJson: [],
          provider: 'META',
          providerTemplateName: `marketing_test_${suffix.replaceAll('-', '')}`,
          purpose: 'UNASSIGNED',
        },
      });
      return { conversation, marketingTemplate, template };
    });
    const result = whatsappConnectionTestResultSchema.parse(
      (
        await api('post', '/api/v1/whatsapp/connection/test')
          .send({
            conversationId: records.conversation.id,
            templateId: records.template.id,
          })
          .expect(201)
      ).body,
    );
    expect(result.status).toBe('QUEUED');
    expect(queue.jobs.has(result.messageId)).toBe(true);
    expect(
      await database.client.message.findFirst({
        where: { clinicId, id: result.messageId, status: 'QUEUED' },
      }),
    ).not.toBeNull();
    expect(
      await database.client.auditLog.findFirst({
        where: {
          action: 'WHATSAPP_TEST_MESSAGE_QUEUED',
          clinicId,
          entityId: result.messageId,
        },
      }),
    ).not.toBeNull();
    await api('post', '/api/v1/whatsapp/connection/test')
      .send({
        conversationId: records.conversation.id,
        templateId: records.marketingTemplate.id,
      })
      .expect(404);
    await api('post', '/api/v1/whatsapp/connection/test', otherClinicId)
      .send({
        conversationId: records.conversation.id,
        templateId: records.template.id,
      })
      .expect(404);
  });

  it('disables a connection without deleting operational history', async () => {
    const before = await database.client.whatsAppConnection.findUniqueOrThrow({
      where: { clinicId },
    });
    metaHttp.deleteResponses.push({
      body: { error: { code: 2 } },
      headers: {},
      status: 500,
    });
    await api('delete', '/api/v1/whatsapp/connection').expect(409);
    expect(
      await database.client.whatsAppConnection.findUniqueOrThrow({
        where: { clinicId },
      }),
    ).toMatchObject({
      accessTokenCiphertext: before.accessTokenCiphertext,
      connectionStatus: before.connectionStatus,
    });
    metaHttp.deleteResponses.push({
      body: { success: true },
      headers: {},
      status: 200,
    });
    const disabled = whatsappConnectionSchema.parse(
      (await api('delete', '/api/v1/whatsapp/connection').expect(200)).body,
    );
    expect(disabled).toMatchObject({
      configured: false,
      connectionStatus: 'DISABLED',
      credentialsStatus: 'REVOKED',
      subscriptionStatus: 'NOT_CONFIGURED',
    });
    const after = await database.client.whatsAppConnection.findUniqueOrThrow({
      where: { clinicId },
    });
    expect(after.accessTokenCiphertext).not.toBe(before.accessTokenCiphertext);
    expect(after.verifyTokenCiphertext).not.toBe(before.verifyTokenCiphertext);
    expect(after.verifyTokenHash).toBeNull();
  });

  it('requires verified owner approval, version concurrency, and non-default recovery wording', async () => {
    const business = await database.client.clinic.create({
      data: {
        currency: 'USD',
        entitlementMode: 'LEGACY_FULL_ACCESS',
        name: 'Recovery Copy Business',
        slug: `recovery-copy-${suffix}`,
        timezone: 'UTC',
        businessWorkspace: true,
        portfolioActivatedAt: new Date(),
      },
    });
    const otherBusiness = await database.client.clinic.create({
      data: {
        currency: 'USD',
        entitlementMode: 'LEGACY_FULL_ACCESS',
        name: 'Other Recovery Business',
        slug: `recovery-copy-other-${suffix}`,
        timezone: 'UTC',
        businessWorkspace: true,
        portfolioActivatedAt: new Date(),
      },
    });
    await database.client.clinicUser.create({
      data: { clinicId: business.id, role: 'OWNER', userId: ownerId },
    });
    await database.client.clinicUser.create({
      data: {
        clinicId: business.id,
        role: 'RECEPTIONIST',
        userId: receptionistId,
      },
    });
    try {
      await api(
        'get',
        '/api/v1/business/current/assistant/recovery-copy',
        business.id,
        receptionistToken,
      ).expect(403);
      await api(
        'get',
        '/api/v1/business/current/assistant/recovery-copy',
        otherBusiness.id,
        ownerToken,
      ).expect(403);
      const unconfigured = approvedRecoveryCopySchema.parse(
        (
          await api(
            'get',
            '/api/v1/business/current/assistant/recovery-copy',
            business.id,
          ).expect(200)
        ).body,
      );
      expect(unconfigured).toMatchObject({
        configured: false,
        version: 0,
        enabled: false,
        text: null,
      });
      await api(
        'put',
        '/api/v1/business/current/assistant/recovery-copy',
        business.id,
      )
        .send({
          expectedVersion: 0,
          enabled: true,
          text: 'Our owner will review your message shortly.',
          approvesExactWording: true,
        })
        .expect(409);

      await api('put', '/api/v1/business/current/assistant', business.id)
        .send({
          welcomeText: 'Welcome to Recovery Business.',
          fallbackText: 'Owner custom fallback wording.',
          items: [],
        })
        .expect(200);

      await api(
        'put',
        '/api/v1/business/current/assistant/recovery-copy',
        business.id,
      )
        .send({
          expectedVersion: 0,
          enabled: true,
          text: defaultBusinessAssistantText.fallbackText,
          approvesExactWording: true,
        })
        .expect(400);

      const approved = approvedRecoveryCopySchema.parse(
        (
          await api(
            'put',
            '/api/v1/business/current/assistant/recovery-copy',
            business.id,
          )
            .send({
              expectedVersion: 0,
              enabled: true,
              text: 'Thanks for waiting — the owner will follow up with you personally.',
              approvesExactWording: true,
            })
            .expect(200)
        ).body,
      );
      expect(approved).toMatchObject({
        configured: true,
        version: 1,
        enabled: true,
        text: 'Thanks for waiting — the owner will follow up with you personally.',
      });
      expect(approved.approvedAt).not.toBeNull();
      await api(
        'put',
        '/api/v1/business/current/assistant/recovery-copy',
        business.id,
      )
        .send({
          expectedVersion: 0,
          enabled: false,
          text: 'Stale overwrite attempt.',
          approvesExactWording: true,
        })
        .expect(409);

      const disabled = approvedRecoveryCopySchema.parse(
        (
          await api(
            'put',
            '/api/v1/business/current/assistant/recovery-copy',
            business.id,
          )
            .send({
              expectedVersion: 1,
              enabled: false,
              text: 'Thanks for waiting — the owner will follow up with you personally.',
              approvesExactWording: true,
            })
            .expect(200)
        ).body,
      );
      expect(disabled).toMatchObject({
        configured: true,
        version: 2,
        enabled: false,
      });
      expect(
        await database.client.auditLog.count({
          where: {
            clinicId: business.id,
            action: 'PORTFOLIO_RECOVERY_COPY_APPROVED',
          },
        }),
      ).toBe(2);
    } finally {
      await database.client.auditLog.deleteMany({
        where: { clinicId: { in: [business.id, otherBusiness.id] } },
      });
      await database.client.clinic.deleteMany({
        where: { id: { in: [business.id, otherBusiness.id] } },
      });
    }
  });
});
