import { randomUUID } from 'node:crypto';

import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import {
  authResponseSchema,
  operationalFailuresSchema,
  operationalReplayResultSchema,
  payloadRetentionResultSchema,
} from '@clinic/contracts';

import { AppModule } from '../src/app.module.js';
import { configureApplication } from '../src/app.setup.js';
import { PasswordHasher } from '../src/auth/password-hasher.service.js';
import { DatabaseService } from '../src/database/database.service.js';
import {
  REMINDER_QUEUE,
  type ReminderJobData,
  type ReminderQueue,
} from '../src/reminders/reminder-queue.js';
import { CredentialCipher } from '../src/whatsapp/credentials/credential-cipher.js';
import {
  OUTBOUND_MESSAGE_QUEUE,
  type OutboundMessageJobData,
  type OutboundMessageQueue,
} from '../src/whatsapp/outbound/outbound-message-queue.js';
import {
  WEBHOOK_QUEUE,
  type WebhookJobData,
  type WebhookQueue,
} from '../src/whatsapp/webhooks/webhook-queue.js';

if (process.env.DATABASE_URL === undefined) {
  throw new Error('DATABASE_URL is required for operations integration tests.');
}
process.env.AUTH_SECRET = 'test-only-auth-secret-at-least-32-characters';
process.env.TOKEN_ENCRYPTION_KEY = Buffer.alloc(32, 47).toString('base64url');
process.env.TOKEN_ENCRYPTION_KEY_VERSION = '1';

class RecordingOutboundQueue implements OutboundMessageQueue {
  fail = false;
  readonly jobs = new Map<string, OutboundMessageJobData>();

  enqueue(data: OutboundMessageJobData): Promise<void> {
    return this.replay(data);
  }

  replay(data: OutboundMessageJobData): Promise<void> {
    if (this.fail) return Promise.reject(new Error('queue unavailable'));
    this.jobs.set(data.messageId, data);
    return Promise.resolve();
  }
}

class RecordingWebhookQueue implements WebhookQueue {
  readonly jobs = new Map<string, WebhookJobData>();

  enqueue(data: WebhookJobData): Promise<void> {
    return this.replay(data);
  }

  replay(data: WebhookJobData): Promise<void> {
    this.jobs.set(data.webhookEventId, data);
    return Promise.resolve();
  }
}

class RecordingReminderQueue implements ReminderQueue {
  readonly cancelled = new Set<string>();
  readonly jobs = new Map<string, ReminderJobData>();

  cancel(reminderId: string): Promise<void> {
    this.cancelled.add(reminderId);
    return Promise.resolve();
  }

  enqueue(data: ReminderJobData): Promise<void> {
    this.jobs.set(data.reminderId, data);
    return Promise.resolve();
  }
}

describe('operational failure recovery', () => {
  let app: INestApplication;
  let database: DatabaseService;
  let clinicId: string;
  let otherClinicId: string;
  let ownerId: string;
  let receptionistId: string;
  let ownerToken: string;
  let receptionistToken: string;
  let failedMessageId: string;
  let queueFailureMessageId: string;
  let webhookEventId: string;
  let reminderId: string;
  let retainedMessageId: string;
  let processedWebhookId: string;
  let outbound: RecordingOutboundQueue;
  let webhooks: RecordingWebhookQueue;
  let reminders: RecordingReminderQueue;
  const suffix = randomUUID();
  const password = 'correct horse battery staple';

  beforeAll(async () => {
    outbound = new RecordingOutboundQueue();
    webhooks = new RecordingWebhookQueue();
    reminders = new RecordingReminderQueue();
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(OUTBOUND_MESSAGE_QUEUE)
      .useValue(outbound)
      .overrideProvider(WEBHOOK_QUEUE)
      .useValue(webhooks)
      .overrideProvider(REMINDER_QUEUE)
      .useValue(reminders)
      .compile();
    app = moduleRef.createNestApplication();
    configureApplication(app);
    await app.init();
    database = app.get(DatabaseService);
    const passwordHash = await new PasswordHasher().hash(password);
    const cipher = app.get(CredentialCipher);
    const access = cipher.encrypt('operations-provider-access-token');
    const verify = cipher.encrypt('operations-provider-verify-token');
    const created = await database.client.$transaction(async (transaction) => {
      const clinic = await transaction.clinic.create({
        data: {
          currency: 'USD',
          entitlementMode: 'LEGACY_FULL_ACCESS',
          name: 'Operations Clinic',
          slug: `operations-${suffix}`,
          timezone: 'UTC',
        },
      });
      const otherClinic = await transaction.clinic.create({
        data: {
          currency: 'USD',
          entitlementMode: 'LEGACY_FULL_ACCESS',
          name: 'Other Operations Clinic',
          slug: `operations-other-${suffix}`,
          timezone: 'UTC',
        },
      });
      const owner = await transaction.user.create({
        data: {
          email: `operations-owner-${suffix}@example.test`,
          emailVerifiedAt: new Date(),
          name: 'Operations Owner',
          passwordHash,
        },
      });
      const receptionist = await transaction.user.create({
        data: {
          email: `operations-reception-${suffix}@example.test`,
          name: 'Operations Receptionist',
          passwordHash,
        },
      });
      await transaction.clinicUser.createMany({
        data: [
          { clinicId: clinic.id, role: 'OWNER', userId: owner.id },
          { clinicId: otherClinic.id, role: 'OWNER', userId: owner.id },
          {
            clinicId: clinic.id,
            role: 'RECEPTIONIST',
            userId: receptionist.id,
          },
        ],
      });
      const patient = await transaction.patient.create({
        data: {
          clinicId: clinic.id,
          name: 'Operational Patient',
          whatsappE164: '+14155550770',
        },
      });
      const connection = await transaction.whatsAppConnection.create({
        data: {
          accessTokenCiphertext: access.ciphertext,
          clinicId: clinic.id,
          connectionStatus: 'CONNECTED',
          displayPhoneNumber: '+14155550771',
          phoneNumberId: `operations-phone-${suffix}`,
          provider: 'META',
          tokenKeyVersion: access.keyVersion,
          verifyTokenCiphertext: verify.ciphertext,
          verifyTokenHash: cipher.hashLookup(
            'operations-provider-verify-token',
          ),
          wabaId: `operations-waba-${suffix}`,
        },
      });
      const conversation = await transaction.conversation.create({
        data: {
          clinicId: clinic.id,
          patientId: patient.id,
          whatsappPhoneNumberId: connection.phoneNumberId,
        },
      });
      const failedMessage = await transaction.message.create({
        data: {
          clinicId: clinic.id,
          conversationId: conversation.id,
          direction: 'OUTBOUND',
          failureCode: 'OUTBOUND_RETRY_EXHAUSTED',
          messageType: 'TEXT',
          senderType: 'USER',
          sentByUserId: owner.id,
          status: 'FAILED',
          structuredPayloadJson: { text: 'Operational replay', type: 'TEXT' },
          textBody: 'Operational replay',
        },
      });
      const queueFailureMessage = await transaction.message.create({
        data: {
          clinicId: clinic.id,
          conversationId: conversation.id,
          direction: 'OUTBOUND',
          failureCode: 'PROVIDER_TRANSIENT_FAILURE',
          messageType: 'TEXT',
          senderType: 'USER',
          sentByUserId: owner.id,
          status: 'FAILED',
          structuredPayloadJson: { text: 'Queue failure replay', type: 'TEXT' },
          textBody: 'Queue failure replay',
        },
      });
      const retainedMessage = await transaction.message.create({
        data: {
          clinicId: clinic.id,
          conversationId: conversation.id,
          createdAt: new Date('2020-01-01T00:00:00.000Z'),
          direction: 'OUTBOUND',
          messageType: 'TEXT',
          providerMessageId: `operations-provider-${suffix}`,
          providerPayloadJson: { providerSecret: 'redact-me' },
          senderType: 'SYSTEM',
          status: 'SENT',
          structuredPayloadJson: { text: 'Retained message', type: 'TEXT' },
          textBody: 'Retained message',
          updatedAt: new Date('2020-01-01T00:00:00.000Z'),
        },
      });
      const webhook = await transaction.webhookEvent.create({
        data: {
          clinicId: clinic.id,
          error: 'WEBHOOK_PROCESSING_FAILED',
          eventKey: `operations-event-${suffix}`,
          payloadHash: 'operations-payload-hash',
          payloadJson: {},
          processingStatus: 'FAILED',
          provider: 'META',
          retryCount: 8,
          whatsappConnectionId: connection.id,
        },
      });
      const processedWebhook = await transaction.webhookEvent.create({
        data: {
          clinicId: clinic.id,
          eventKey: `operations-processed-${suffix}`,
          payloadHash: 'operations-processed-payload-hash',
          payloadJson: { providerSecret: 'redact-me' },
          processedAt: new Date('2020-01-01T00:01:00.000Z'),
          processingStatus: 'PROCESSED',
          provider: 'META',
          receivedAt: new Date('2020-01-01T00:00:00.000Z'),
          whatsappConnectionId: connection.id,
        },
      });
      const doctor = await transaction.doctor.create({
        data: {
          clinicId: clinic.id,
          consultationFeeMinor: 10_000,
          currency: 'USD',
          defaultSlotDurationMinutes: 30,
          name: 'Operations Doctor',
        },
      });
      const appointment = await transaction.appointment.create({
        data: {
          bookingReference: `OPS-${suffix}`,
          currency: 'USD',
          feeMinor: 5000,
          clinicId: clinic.id,
          doctorId: doctor.id,
          endAt: new Date(Date.now() + 25 * 60 * 60_000),
          patientId: patient.id,
          source: 'ADMIN',
          startAt: new Date(Date.now() + 24 * 60 * 60_000),
          status: 'CONFIRMED',
          timezone: 'UTC',
        },
      });
      const reminder = await transaction.reminderRecord.create({
        data: {
          appointmentId: appointment.id,
          clinicId: clinic.id,
          lastError: 'REMINDER_TEMPLATE_UNAVAILABLE',
          reminderType: '24_HOUR',
          scheduledFor: new Date(),
          status: 'FAILED',
        },
      });
      return {
        clinic,
        failedMessage,
        otherClinic,
        owner,
        queueFailureMessage,
        retainedMessage,
        receptionist,
        reminder,
        webhook,
        processedWebhook,
      };
    });
    clinicId = created.clinic.id;
    otherClinicId = created.otherClinic.id;
    ownerId = created.owner.id;
    receptionistId = created.receptionist.id;
    failedMessageId = created.failedMessage.id;
    queueFailureMessageId = created.queueFailureMessage.id;
    webhookEventId = created.webhook.id;
    reminderId = created.reminder.id;
    retainedMessageId = created.retainedMessage.id;
    processedWebhookId = created.processedWebhook.id;
    ownerToken = await login(requiredEmail(created.owner.email));
    receptionistToken = await login(requiredEmail(created.receptionist.email));
  });

  afterAll(async () => {
    await database.client.auditLog.deleteMany({ where: { clinicId } });
    await database.client.reminderRecord.deleteMany({ where: { clinicId } });
    await database.client.appointment.deleteMany({ where: { clinicId } });
    await database.client.webhookEvent.deleteMany({ where: { clinicId } });
    await database.client.clinic.deleteMany({
      where: { id: { in: [clinicId, otherClinicId] } },
    });
    await database.client.user.deleteMany({
      where: { id: { in: [ownerId, receptionistId] } },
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
    method: 'get' | 'post',
    path: string,
    selectedClinic = clinicId,
    token = ownerToken,
  ) {
    return request(app.getHttpServer())
      [method](path)
      .set('Authorization', `Bearer ${token}`)
      .set('X-Clinic-Id', selectedClinic);
  }

  it('lists tenant-scoped failures for operational visibility', async () => {
    const failures = operationalFailuresSchema.parse(
      (await api('get', '/api/v1/operations/failures').expect(200)).body,
    );
    expect(failures.messages.map(({ id }) => id)).toContain(failedMessageId);
    expect(
      failures.messages.find(({ id }) => id === failedMessageId)?.code,
    ).toBe('OUTBOUND_RETRY_EXHAUSTED');
    expect(failures.webhooks.map(({ id }) => id)).toContain(webhookEventId);
    expect(failures.reminders.map(({ id }) => id)).toContain(reminderId);
    const other = operationalFailuresSchema.parse(
      (
        await api('get', '/api/v1/operations/failures', otherClinicId).expect(
          200,
        )
      ).body,
    );
    expect(other).toEqual({ messages: [], reminders: [], webhooks: [] });
  });

  it('replays failed webhook, message, and reminder jobs with audit evidence', async () => {
    for (const [path, id] of [
      [`/api/v1/operations/webhooks/${webhookEventId}/replay`, webhookEventId],
      [
        `/api/v1/operations/messages/${failedMessageId}/replay`,
        failedMessageId,
      ],
      [`/api/v1/operations/reminders/${reminderId}/replay`, reminderId],
    ] as const) {
      const result = operationalReplayResultSchema.parse(
        (await api('post', path).expect(201)).body,
      );
      expect(result).toEqual({ id, status: 'QUEUED' });
    }
    expect(webhooks.jobs.has(webhookEventId)).toBe(true);
    expect(outbound.jobs.has(failedMessageId)).toBe(true);
    expect(reminders.jobs.has(reminderId)).toBe(true);
    expect(
      await database.client.message.findUniqueOrThrow({
        where: { id: failedMessageId },
      }),
    ).toMatchObject({ outboundSendState: 'NOT_STARTED', status: 'QUEUED' });
    expect(reminders.cancelled.has(reminderId)).toBe(true);
    expect(
      await database.client.auditLog.count({
        where: { action: 'OPERATION_REPLAY_QUEUED', clinicId },
      }),
    ).toBe(3);
  });

  it('enforces replay RBAC and cross-tenant scoping', async () => {
    await api(
      'get',
      '/api/v1/operations/failures',
      clinicId,
      receptionistToken,
    ).expect(403);
    await api(
      'post',
      `/api/v1/operations/messages/${queueFailureMessageId}/replay`,
      clinicId,
      receptionistToken,
    ).expect(403);
    await api(
      'post',
      `/api/v1/operations/messages/${queueFailureMessageId}/replay`,
      otherClinicId,
    ).expect(404);
  });

  it('restores failed state when a replay queue is unavailable', async () => {
    outbound.fail = true;
    const response = await api(
      'post',
      `/api/v1/operations/messages/${queueFailureMessageId}/replay`,
    ).expect(503);
    expect(response.body).toMatchObject({
      code: 'OPERATIONAL_REPLAY_UNAVAILABLE',
    });
    expect(
      await database.client.message.findUniqueOrThrow({
        where: { id: queueFailureMessageId },
      }),
    ).toMatchObject({
      failureCode: 'OUTBOUND_REPLAY_QUEUE_UNAVAILABLE',
      status: 'FAILED',
    });
    outbound.fail = false;
  });

  it('redacts expired provider payloads without removing failure evidence', async () => {
    const result = payloadRetentionResultSchema.parse(
      (await api('post', '/api/v1/operations/retention/run').expect(201)).body,
    );
    expect(result.messagePayloadsRedacted).toBeGreaterThanOrEqual(1);
    expect(result.webhookPayloadsRedacted).toBeGreaterThanOrEqual(1);
    expect(
      await database.client.message.findUniqueOrThrow({
        where: { id: retainedMessageId },
      }),
    ).toMatchObject({ providerPayloadJson: null });
    expect(
      await database.client.webhookEvent.findUniqueOrThrow({
        where: { id: processedWebhookId },
      }),
    ).toMatchObject({ payloadJson: { retained: false } });
    expect(
      await database.client.webhookEvent.findUniqueOrThrow({
        where: { id: webhookEventId },
      }),
    ).toMatchObject({ payloadJson: {} });
  });
});
