import {
  defaultDeferredAcknowledgement,
  deferredAcknowledgementSchema,
} from '../src/portfolio/turns/turn-deferred-acknowledgement.js';
import {
  readTurnAvailability,
  type AvailabilityRead,
} from '../src/portfolio/turns/turn-availability.js';
import { PortfolioObligationResolutionService } from '../src/portfolio/turns/portfolio-obligation-resolution.service.js';
import { retractStagedContactMemory } from '../src/portfolio/turns/memory-store.js';
import { PortfolioTurnModelService } from '../src/portfolio/turns/portfolio-turn-model.service.js';
import { committedReplyPlanSchema } from '../src/portfolio/turns/portfolio-frozen-reply.service.js';
import { OutboundMessageProcessor } from '../src/whatsapp/outbound/outbound-message-processor.service.js';
import { META_HTTP_CLIENT } from '../src/whatsapp/meta/meta-http-client.js';
import { PortfolioTurnGroupingService } from '../src/portfolio/turns/portfolio-turn-grouping.service.js';
import { createHmac, randomUUID } from 'node:crypto';

import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

import { createConversationContext } from '../src/automation/conversation-state.js';
import { AppModule } from '../src/app.module.js';
import { configureApplication } from '../src/app.setup.js';
import { CredentialCipher } from '../src/whatsapp/credentials/credential-cipher.js';
import { META_PROVIDER_NAME } from '../src/whatsapp/meta/meta.constants.js';
import {
  OUTBOUND_MESSAGE_QUEUE,
  type OutboundMessageJobData,
  type OutboundMessageQueue,
} from '../src/whatsapp/outbound/outbound-message-queue.js';
import { WebhookEventProcessor } from '../src/whatsapp/processing/webhook-event-processor.service.js';
import { outboundMessageContentSchema } from '../src/whatsapp/outbound/outbound-message.types.js';
import {
  READ_RECEIPT_QUEUE,
  type ReadReceiptJobData,
  type ReadReceiptQueue,
} from '../src/whatsapp/read-receipts/read-receipt-queue.js';
import {
  WEBHOOK_QUEUE,
  type WebhookJobData,
  type WebhookQueue,
} from '../src/whatsapp/webhooks/webhook-queue.js';
import { DatabaseService } from '../src/database/database.service.js';
import { WebhookIngestionService } from '../src/whatsapp/webhooks/webhook-ingestion.service.js';

if (process.env.DATABASE_URL === undefined) {
  throw new Error('DATABASE_URL is required for webhook integration tests.');
}
process.env.AUTH_SECRET = 'test-only-auth-secret-at-least-32-characters';
process.env.META_APP_SECRET = 'test-only-meta-application-secret';
process.env.TOKEN_ENCRYPTION_KEY = Buffer.alloc(32, 11).toString('base64url');
process.env.TOKEN_ENCRYPTION_KEY_VERSION = '1';
delete process.env.META_WEBHOOK_VERIFY_TOKEN;
delete process.env.TOKEN_ENCRYPTION_KEYS_JSON;

class RecordingWebhookQueue implements WebhookQueue {
  readonly attempts: WebhookJobData[] = [];
  readonly jobs = new Map<string, WebhookJobData>();
  readonly replays: WebhookJobData[] = [];
  available = true;

  enqueue(data: WebhookJobData): Promise<void> {
    this.attempts.push(data);
    if (!this.available) return Promise.reject(new Error('Redis unavailable'));
    this.jobs.set(data.webhookEventId, data);
    return Promise.resolve();
  }

  replay(data: WebhookJobData): Promise<void> {
    this.replays.push(data);
    return this.enqueue(data);
  }
}

class RecordingOutboundQueue implements OutboundMessageQueue {
  readonly jobs = new Map<string, OutboundMessageJobData>();

  enqueue(data: OutboundMessageJobData): Promise<void> {
    this.jobs.set(data.messageId, data);
    return Promise.resolve();
  }
}

class RecordingReadReceiptQueue implements ReadReceiptQueue {
  available = true;
  readonly jobs: ReadReceiptJobData[] = [];

  enqueue(data: ReadReceiptJobData): Promise<void> {
    if (!this.available) return Promise.reject(new Error('Redis unavailable'));
    this.jobs.push(data);
    return Promise.resolve();
  }
}

describe('WhatsApp webhook verification and deduplication', () => {
  let app: INestApplication;
  let database: DatabaseService;
  let outboundQueue: RecordingOutboundQueue;
  let queue: RecordingWebhookQueue;
  let processor: WebhookEventProcessor;
  let readReceiptQueue: RecordingReadReceiptQueue;
  const sentProviderIds: string[] = [];
  const metaHttp = {
    get: () => Promise.reject(new Error('Unexpected Meta GET')),
    post: () => {
      const id = `wamid.frozen-test.${randomUUID()}`;
      sentProviderIds.push(id);
      return Promise.resolve({
        status: 200,
        headers: {},
        body: { messages: [{ id }], contacts: [{ wa_id: '14155550803' }] },
      });
    },
  };
  let clinicId: string;
  let secondClinicId: string;
  let connectionId: string;
  let secondConnectionId: string;
  const verifyToken = 'verify-token-with-enough-randomness';
  const secondVerifyToken = 'second-verify-token-with-randomness';
  const phoneNumberId = '700000000001';
  const secondPhoneNumberId = '700000000002';

  beforeAll(async () => {
    queue = new RecordingWebhookQueue();
    outboundQueue = new RecordingOutboundQueue();
    readReceiptQueue = new RecordingReadReceiptQueue();
    const moduleRef = await Test.createTestingModule({
      imports: [AppModule],
    })
      .overrideProvider(META_HTTP_CLIENT)
      .useValue(metaHttp)
      .overrideProvider(WEBHOOK_QUEUE)
      .useValue(queue)
      .overrideProvider(OUTBOUND_MESSAGE_QUEUE)
      .useValue(outboundQueue)
      .overrideProvider(READ_RECEIPT_QUEUE)
      .useValue(readReceiptQueue)
      .compile();
    app = moduleRef.createNestApplication({ rawBody: true });
    configureApplication(app);
    await app.init();
    database = app.get(DatabaseService);
    processor = app.get(WebhookEventProcessor);
    const credentialCipher = app.get(CredentialCipher);
    const clinic = await database.client.clinic.create({
      data: {
        currency: 'USD',
        entitlementMode: 'LEGACY_FULL_ACCESS',
        name: 'Webhook Integration Clinic',
        slug: `webhook-${randomUUID()}`,
        timezone: 'America/Los_Angeles',
      },
    });
    const secondClinic = await database.client.clinic.create({
      data: {
        currency: 'USD',
        entitlementMode: 'LEGACY_FULL_ACCESS',
        name: 'Second Webhook Integration Clinic',
        slug: `webhook-second-${randomUUID()}`,
        timezone: 'America/New_York',
      },
    });
    clinicId = clinic.id;
    secondClinicId = secondClinic.id;
    const doctor = await database.client.doctor.create({
      data: {
        clinicId,
        consultationFeeMinor: 5_000,
        currency: 'USD',
        defaultSlotDurationMinutes: 30,
        name: 'Webhook Test Doctor',
        scheduleMode: 'CUSTOM',
      },
    });
    const service = await database.client.service.create({
      data: {
        clinicId,
        currency: 'USD',
        durationMinutes: 30,
        feeMinor: 5_000,
        name: 'Webhook Test Consultation',
      },
    });
    await database.client.doctorService.create({
      data: { clinicId, doctorId: doctor.id, serviceId: service.id },
    });
    await database.client.doctorWeeklySchedule.create({
      data: {
        clinicId,
        doctorId: doctor.id,
        endLocalTime: new Date('1970-01-01T17:00:00.000Z'),
        startLocalTime: new Date('1970-01-01T09:00:00.000Z'),
        weekday: 1,
      },
    });
    const accessToken = credentialCipher.encrypt(
      'test-only-provider-access-token',
    );
    const encryptedVerifyToken = credentialCipher.encrypt(verifyToken);
    const encryptedSecondVerifyToken =
      credentialCipher.encrypt(secondVerifyToken);
    const connection = await database.client.whatsAppConnection.create({
      data: {
        accessTokenCiphertext: accessToken.ciphertext,
        clinicId,
        displayPhoneNumber: '+14155550100',
        phoneNumberId,
        provider: META_PROVIDER_NAME,
        tokenKeyVersion: accessToken.keyVersion,
        verifyTokenCiphertext: encryptedVerifyToken.ciphertext,
        verifyTokenHash: credentialCipher.hashLookup(verifyToken),
        wabaId: 'test-waba-1',
      },
    });
    const secondConnection = await database.client.whatsAppConnection.create({
      data: {
        accessTokenCiphertext: accessToken.ciphertext,
        clinicId: secondClinicId,
        displayPhoneNumber: '+14155550101',
        phoneNumberId: secondPhoneNumberId,
        provider: META_PROVIDER_NAME,
        tokenKeyVersion: accessToken.keyVersion,
        verifyTokenCiphertext: encryptedSecondVerifyToken.ciphertext,
        verifyTokenHash: credentialCipher.hashLookup(secondVerifyToken),
        wabaId: 'test-waba-2',
      },
    });
    connectionId = connection.id;
    secondConnectionId = secondConnection.id;
  });

  afterAll(async () => {
    await database.client.portfolioTurnAdmission.deleteMany({
      where: { clinicId: { in: [clinicId, secondClinicId] } },
    });
    await database.client.conversationTurn.deleteMany({
      where: { clinicId: { in: [clinicId, secondClinicId] } },
    });
    await database.client.auditLog.deleteMany({
      where: { clinicId: { in: [clinicId, secondClinicId] } },
    });
    await database.client.webhookEvent.deleteMany({
      where: { clinicId: { in: [clinicId, secondClinicId] } },
    });
    await database.client.appointment.deleteMany({
      where: { clinicId: { in: [clinicId, secondClinicId] } },
    });
    await database.client.whatsAppConnection.deleteMany({
      where: { id: { in: [connectionId, secondConnectionId] } },
    });
    await database.client.clinic.deleteMany({
      where: { id: { in: [clinicId, secondClinicId] } },
    });
    await app.close();
  });

  it('verifies a stored encrypted token and rejects incorrect subscriptions', async () => {
    await request(app.getHttpServer())
      .get('/webhooks/whatsapp')
      .query({
        'hub.challenge': 'meta-challenge-value',
        'hub.mode': 'subscribe',
        'hub.verify_token': verifyToken,
      })
      .expect(200, 'meta-challenge-value');
    await request(app.getHttpServer())
      .get('/webhooks/whatsapp')
      .query({
        'hub.challenge': 'meta-challenge-value',
        'hub.mode': 'subscribe',
        'hub.verify_token': 'incorrect-token-with-enough-length',
      })
      .expect(403);

    const connection =
      await database.client.whatsAppConnection.findUniqueOrThrow({
        where: { id: connectionId },
      });
    expect(connection.connectionStatus).toBe('PENDING');
    expect(connection.subscriptionStatus).toBe('CALLBACK_VERIFIED');
    expect(connection.callbackVerifiedAt).not.toBeNull();
    await database.client.whatsAppConnection.updateMany({
      data: {
        assetsStatus: 'VALIDATED',
        connectionStatus: 'CONNECTED',
        credentialsStatus: 'VALIDATED',
        subscriptionStatus: 'SUBSCRIBED',
      },
      where: { id: { in: [connectionId, secondConnectionId] } },
    });
  });

  it('persists, tenant-scopes, and queues a signed event exactly once', async () => {
    const eventId = `wamid.${randomUUID()}`;
    const payload = inboundPayload(phoneNumberId, eventId);
    const first = await signedPost(payload).expect(200);
    const second = await signedPost(payload).expect(200);

    expect(first.body).toEqual({
      accepted: true,
      duplicateCount: 0,
      enqueuedCount: 1,
    });
    expect(second.body).toEqual({
      accepted: true,
      duplicateCount: 1,
      enqueuedCount: 1,
    });
    const events = await database.client.webhookEvent.findMany({
      where: { eventKey: eventId },
    });
    expect(events).toHaveLength(1);
    const persistedEvent = events[0];
    if (persistedEvent === undefined)
      throw new Error('Expected one webhook event.');
    expect(persistedEvent).toMatchObject({
      clinicId,
      processingStatus: 'RECEIVED',
      provider: META_PROVIDER_NAME,
      whatsappConnectionId: connectionId,
    });
    expect(queue.jobs.get(persistedEvent.id)).toEqual({
      clinicId,
      webhookEventId: persistedEvent.id,
      whatsappConnectionId: connectionId,
    });
    expect(
      queue.attempts.filter((job) => job.webhookEventId === persistedEvent.id),
    ).toHaveLength(2);
    const job = queue.jobs.get(persistedEvent.id);
    expect(job).toBeDefined();
    if (job === undefined) throw new Error('Expected a queued webhook job.');
    await expect(
      processor.process({ ...job, clinicId: secondClinicId }),
    ).rejects.toThrow('WEBHOOK_EVENT_NOT_FOUND');
    await processor.process(job);
    await processor.process(job);
    expect(readReceiptQueue.jobs).toContainEqual({
      clinicId,
      providerMessageId: eventId,
      whatsappConnectionId: connectionId,
    });

    const patient = await database.client.patient.findUniqueOrThrow({
      where: {
        clinicId_whatsappE164: {
          clinicId,
          whatsappE164: '+14155550100',
        },
      },
    });
    const conversation = await database.client.conversation.findUniqueOrThrow({
      where: {
        clinicId_patientId_whatsappPhoneNumberId: {
          clinicId,
          patientId: patient.id,
          whatsappPhoneNumberId: phoneNumberId,
        },
      },
    });
    expect(conversation).toMatchObject({
      botState: 'ROOT_MENU',
      clinicId,
      unreadCount: 1,
    });
    expect(conversation.botContextJson).toMatchObject({ version: 1 });
    expect(
      await database.client.message.count({
        where: { clinicId, providerMessageId: eventId },
      }),
    ).toBe(1);
    expect(
      await database.client.webhookEvent.findUniqueOrThrow({
        where: { id: persistedEvent.id },
      }),
    ).toMatchObject({ processingStatus: 'PROCESSED', retryCount: 0 });
  });

  it('persists inbound traffic but suppresses bot state and replies when automation is not entitled', async () => {
    const conversation = await database.client.conversation.findFirstOrThrow({
      where: { clinicId, whatsappPhoneNumberId: phoneNumberId },
    });
    const before = {
      botContextJson: conversation.botContextJson,
      botState: conversation.botState,
      outboundCount: await database.client.message.count({
        where: { clinicId, direction: 'OUTBOUND' },
      }),
    };
    await database.client.clinic.update({
      data: { entitlementMode: 'RESTRICTED' },
      where: { id: clinicId },
    });
    try {
      const eventId = `wamid.plan-gated.${randomUUID()}`;
      await signedPost(inboundPayload(phoneNumberId, eventId)).expect(200);
      const event = await database.client.webhookEvent.findFirstOrThrow({
        where: { clinicId, eventKey: eventId },
      });
      const job = queue.jobs.get(event.id);
      if (job === undefined) throw new Error('Expected a gated webhook job.');
      await processor.process(job);

      await expect(
        database.client.message.findFirst({
          where: { clinicId, providerMessageId: eventId },
        }),
      ).resolves.not.toBeNull();
      await expect(
        database.client.conversation.findUniqueOrThrow({
          where: { id: conversation.id },
        }),
      ).resolves.toMatchObject({
        botContextJson: before.botContextJson,
        botState: before.botState,
      });
      await expect(
        database.client.message.count({
          where: { clinicId, direction: 'OUTBOUND' },
        }),
      ).resolves.toBe(before.outboundCount);
    } finally {
      await database.client.clinic.update({
        data: { entitlementMode: 'LEGACY_FULL_ACCESS' },
        where: { id: clinicId },
      });
    }
  });

  it('does not roll back inbound processing when read-receipt enqueue fails', async () => {
    readReceiptQueue.available = false;
    const eventId = `wamid.read-receipt-failure.${randomUUID()}`;
    await signedPost(
      inboundPayload(
        secondPhoneNumberId,
        eventId,
        'Book appointment',
        '14155550888',
      ),
    ).expect(200);
    const event = await database.client.webhookEvent.findUniqueOrThrow({
      where: {
        provider_eventKey: { eventKey: eventId, provider: META_PROVIDER_NAME },
      },
    });
    const job = queue.jobs.get(event.id);
    if (job === undefined) throw new Error('Expected a queued webhook job.');
    await expect(processor.process(job)).resolves.toBeUndefined();
    expect(
      await database.client.webhookEvent.findUniqueOrThrow({
        where: { id: event.id },
      }),
    ).toMatchObject({ processingStatus: 'PROCESSED' });
    readReceiptQueue.available = true;
  });

  it('persists inbound and a visible failed bot reply when the connection is unavailable', async () => {
    const patientPhone = '14155550777';
    await database.client.whatsAppConnection.update({
      data: {
        connectionStatus: 'ERROR',
        credentialsStatus: 'REVOKED',
        lastErrorCode: 'PROVIDER_AUTHENTICATION_FAILED',
      },
      where: { id: connectionId },
    });
    try {
      const eventId = `wamid.unavailable-connection.${randomUUID()}`;
      await signedPost(
        inboundPayload(phoneNumberId, eventId, 'Hi', patientPhone),
      ).expect(200);
      const event = await database.client.webhookEvent.findUniqueOrThrow({
        where: {
          provider_eventKey: {
            eventKey: eventId,
            provider: META_PROVIDER_NAME,
          },
        },
      });
      const job = queue.jobs.get(event.id);
      if (job === undefined) throw new Error('Expected a queued webhook job.');

      await expect(processor.process(job)).resolves.toBeUndefined();

      const patient = await database.client.patient.findUniqueOrThrow({
        where: {
          clinicId_whatsappE164: {
            clinicId,
            whatsappE164: `+${patientPhone}`,
          },
        },
      });
      const conversation = await database.client.conversation.findUniqueOrThrow(
        {
          where: {
            clinicId_patientId_whatsappPhoneNumberId: {
              clinicId,
              patientId: patient.id,
              whatsappPhoneNumberId: phoneNumberId,
            },
          },
        },
      );
      expect(
        await database.client.message.findUniqueOrThrow({
          where: {
            clinicId_providerMessageId: {
              clinicId,
              providerMessageId: eventId,
            },
          },
        }),
      ).toMatchObject({ direction: 'INBOUND', status: 'RECEIVED' });
      const failedReply = await database.client.message.findFirstOrThrow({
        orderBy: { createdAt: 'desc' },
        where: {
          clinicId,
          conversationId: conversation.id,
          direction: 'OUTBOUND',
        },
      });
      expect(failedReply).toMatchObject({
        failureCode: 'PROVIDER_AUTHENTICATION_FAILED',
        senderType: 'BOT',
        status: 'FAILED',
      });
      expect(outboundQueue.jobs.has(failedReply.id)).toBe(false);
      expect(
        await database.client.webhookEvent.findUniqueOrThrow({
          where: { id: event.id },
        }),
      ).toMatchObject({ processingStatus: 'PROCESSED', retryCount: 0 });
    } finally {
      const patient = await database.client.patient.findUnique({
        where: {
          clinicId_whatsappE164: {
            clinicId,
            whatsappE164: `+${patientPhone}`,
          },
        },
      });
      if (patient !== null) {
        await database.client.conversation.deleteMany({
          where: { clinicId, patientId: patient.id },
        });
        await database.client.patient.delete({ where: { id: patient.id } });
      }
      await database.client.whatsAppConnection.update({
        data: {
          connectionStatus: 'CONNECTED',
          credentialsStatus: 'VALIDATED',
          lastErrorCode: null,
        },
        where: { id: connectionId },
      });
    }
  });

  it('stages and queues a deterministic booking prompt with the state update', async () => {
    const eventId = `wamid.${randomUUID()}`;
    await signedPost(
      inboundPayload(phoneNumberId, eventId, 'Book appointment'),
    ).expect(200);
    const event = await database.client.webhookEvent.findFirstOrThrow({
      where: { eventKey: eventId },
    });
    const job = queue.jobs.get(event.id);
    if (job === undefined) throw new Error('Expected a booking webhook job.');
    await processor.process(job);

    const conversation = await database.client.conversation.findFirstOrThrow({
      where: { clinicId, messages: { some: { providerMessageId: eventId } } },
    });
    expect(conversation.botState).toBe('BOOK_SERVICE');
    const outbound = await database.client.message.findFirstOrThrow({
      orderBy: { createdAt: 'desc' },
      where: {
        clinicId,
        conversationId: conversation.id,
        direction: 'OUTBOUND',
      },
    });
    expect(outbound).toMatchObject({
      messageType: 'INTERACTIVE',
      senderType: 'BOT',
      status: 'QUEUED',
    });
    expect(outboundQueue.jobs.get(outbound.id)).toEqual({
      clinicId,
      messageId: outbound.id,
      whatsappConnectionId: connectionId,
    });
    expect(
      await database.client.webhookEvent.findUniqueOrThrow({
        where: { id: event.id },
      }),
    ).toMatchObject({ processingStatus: 'PROCESSED' });
  });

  it('persists a late inbound event without changing newer automation state', async () => {
    const patientPhone = '14155550661';
    const newerId = `wamid.newer.${randomUUID()}`;
    const olderId = `wamid.older.${randomUUID()}`;
    const newerTimestamp = Math.floor(Date.now() / 1_000);
    await signedPost(
      inboundPayload(
        phoneNumberId,
        newerId,
        'Book appointment',
        patientPhone,
        newerTimestamp,
      ),
    ).expect(200);
    const newerEvent = await database.client.webhookEvent.findFirstOrThrow({
      where: { eventKey: newerId },
    });
    const newerJob = queue.jobs.get(newerEvent.id);
    if (newerJob === undefined) throw new Error('Expected newer inbound job.');
    await processor.process(newerJob);

    const patient = await database.client.patient.findUniqueOrThrow({
      where: {
        clinicId_whatsappE164: {
          clinicId,
          whatsappE164: `+${patientPhone}`,
        },
      },
    });
    const conversation = await database.client.conversation.findUniqueOrThrow({
      where: {
        clinicId_patientId_whatsappPhoneNumberId: {
          clinicId,
          patientId: patient.id,
          whatsappPhoneNumberId: phoneNumberId,
        },
      },
    });
    const newerState = {
      botContextJson: conversation.botContextJson,
      botState: conversation.botState,
      mode: conversation.mode,
    };
    const outboundBefore = await database.client.message.count({
      where: { conversationId: conversation.id, direction: 'OUTBOUND' },
    });

    await signedPost(
      inboundPayload(
        phoneNumberId,
        olderId,
        'menu',
        patientPhone,
        newerTimestamp - 60,
      ),
    ).expect(200);
    const olderEvent = await database.client.webhookEvent.findFirstOrThrow({
      where: { eventKey: olderId },
    });
    const olderJob = queue.jobs.get(olderEvent.id);
    if (olderJob === undefined) throw new Error('Expected older inbound job.');
    await processor.process(olderJob);

    expect(
      await database.client.conversation.findUniqueOrThrow({
        where: { id: conversation.id },
      }),
    ).toMatchObject(newerState);
    expect(
      await database.client.message.count({
        where: { conversationId: conversation.id, direction: 'INBOUND' },
      }),
    ).toBe(2);
    expect(
      await database.client.message.count({
        where: { conversationId: conversation.id, direction: 'OUTBOUND' },
      }),
    ).toBe(outboundBefore);
    expect(
      await database.client.webhookEvent.findUniqueOrThrow({
        where: { id: olderEvent.id },
      }),
    ).toMatchObject({ processingStatus: 'IGNORED' });
  });

  it.each(['SUSPENDED', 'INACTIVE'] as const)(
    'persists inbound but suppresses automation for a %s clinic',
    async (status) => {
      const patientPhone =
        status === 'SUSPENDED' ? '14155550662' : '14155550663';
      await database.client.clinic.update({
        data: { status },
        where: { id: clinicId },
      });
      try {
        const appointmentsBefore = await database.client.appointment.count({
          where: { clinicId },
        });
        const eventId = `wamid.${status.toLowerCase()}.${randomUUID()}`;
        await signedPost(
          inboundPayload(
            phoneNumberId,
            eventId,
            'Book appointment',
            patientPhone,
          ),
        ).expect(200);
        const event = await database.client.webhookEvent.findFirstOrThrow({
          where: { eventKey: eventId },
        });
        const job = queue.jobs.get(event.id);
        if (job === undefined) throw new Error('Expected inactive clinic job.');
        await processor.process(job);
        const inbound = await database.client.message.findUniqueOrThrow({
          where: {
            clinicId_providerMessageId: {
              clinicId,
              providerMessageId: eventId,
            },
          },
        });
        expect(inbound).toMatchObject({
          direction: 'INBOUND',
          status: 'RECEIVED',
        });
        expect(
          await database.client.message.count({
            where: {
              conversationId: inbound.conversationId,
              direction: 'OUTBOUND',
            },
          }),
        ).toBe(0);
        expect(
          await database.client.appointment.count({
            where: { clinicId },
          }),
        ).toBe(appointmentsBefore);
        expect(
          await database.client.webhookEvent.findUniqueOrThrow({
            where: { id: event.id },
          }),
        ).toMatchObject({ processingStatus: 'IGNORED' });
      } finally {
        await database.client.clinic.update({
          data: { status: 'ACTIVE' },
          where: { id: clinicId },
        });
      }
    },
  );

  it('links one durable portal confirmation to a complete webhook booking and ignores a replay', async () => {
    const conversation = await database.client.conversation.findFirstOrThrow({
      include: { patient: true },
      where: {
        clinicId,
        patient: { whatsappE164: '+14155550100' },
        whatsappPhoneNumberId: phoneNumberId,
      },
    });
    await database.client.conversation.update({
      data: {
        botContextJson: createConversationContext(new Date()),
        botState: 'ROOT_MENU',
        mode: 'BOT',
      },
      where: { id: conversation.id },
    });
    const doctor = await database.client.doctor.findFirstOrThrow({
      where: { clinicId, name: 'Webhook Test Doctor' },
    });
    await database.client.doctorWeeklySchedule.createMany({
      data: Array.from({ length: 7 }, (_, weekday) => ({
        clinicId,
        doctorId: doctor.id,
        endLocalTime: new Date('1970-01-01T17:00:00.000Z'),
        startLocalTime: new Date('1970-01-01T09:00:00.000Z'),
        weekday,
      })),
      skipDuplicates: true,
    });

    const servicePrompt = await processPatientInput(
      inboundPayload(
        phoneNumberId,
        `wamid.full-booking.${randomUUID()}`,
        'Book appointment',
      ),
    );
    const service = listRows(servicePrompt)[0];
    if (service === undefined) throw new Error('Expected a service choice.');
    const doctorPrompt = await processPatientInput(
      inboundInteractivePayload(
        phoneNumberId,
        `wamid.full-booking.${randomUUID()}`,
        'list_reply',
        service.id,
        service.title,
      ),
    );
    const selectedDoctor = listRows(doctorPrompt).find(
      (row) => row.title === 'Webhook Test Doctor',
    );
    if (selectedDoctor === undefined)
      throw new Error('Expected a doctor choice.');
    const datePrompt = await processPatientInput(
      inboundInteractivePayload(
        phoneNumberId,
        `wamid.full-booking.${randomUUID()}`,
        'list_reply',
        selectedDoctor.id,
        selectedDoctor.title,
      ),
    );
    const selectedDate = listRows(datePrompt)[1];
    if (selectedDate === undefined) throw new Error('Expected a date choice.');
    const slotPrompt = await processPatientInput(
      inboundInteractivePayload(
        phoneNumberId,
        `wamid.full-booking.${randomUUID()}`,
        'list_reply',
        selectedDate.id,
        selectedDate.title,
      ),
    );
    const selectedSlot = listRows(slotPrompt)[0];
    if (selectedSlot === undefined) throw new Error('Expected a slot choice.');
    const confirmPrompt = await processPatientInput(
      inboundInteractivePayload(
        phoneNumberId,
        `wamid.full-booking.${randomUUID()}`,
        'list_reply',
        selectedSlot.id,
        selectedSlot.title,
      ),
    );
    const confirm = buttons(confirmPrompt)[0];
    if (confirm === undefined) throw new Error('Expected a confirm button.');
    const confirmation = await processPatientInput(
      inboundInteractivePayload(
        phoneNumberId,
        `wamid.full-booking.${randomUUID()}`,
        'button_reply',
        confirm.id,
        confirm.title,
      ),
    );
    expect(confirmation).toMatchObject({
      deliveryMode: 'TEXT',
      type: 'APPOINTMENT_CONFIRMATION',
    });
    if (confirmation.type !== 'APPOINTMENT_CONFIRMATION') {
      throw new Error('Expected an appointment confirmation.');
    }
    const notification =
      await database.client.appointmentNotification.findFirstOrThrow({
        include: { appointment: true, message: true },
        where: { id: confirmation.notificationId },
      });
    const appointment = notification.appointment;
    expect(appointment).toMatchObject({
      clinicId,
      patientId: conversation.patientId,
      source: 'WHATSAPP_BOT',
    });
    expect(notification).toMatchObject({
      attempts: 1,
      status: 'QUEUED',
    });
    expect(notification.message?.structuredPayloadJson).toEqual(confirmation);
    expect(outboundQueue.jobs.has(notification.messageId ?? '')).toBe(true);

    await processPatientInput(
      inboundInteractivePayload(
        phoneNumberId,
        `wamid.full-booking-replay.${randomUUID()}`,
        'button_reply',
        confirm.id,
        confirm.title,
      ),
    );
    expect(
      await database.client.appointment.count({
        where: {
          clinicId,
          doctorId: doctor.id,
          patientId: conversation.patientId,
          source: 'WHATSAPP_BOT',
        },
      }),
    ).toBe(1);
    expect(
      await database.client.appointmentNotification.count({
        where: { appointmentId: appointment.id, clinicId },
      }),
    ).toBe(1);
  });

  it('enters HUMAN mode on handoff and bypasses all later bot processing', async () => {
    const handoffEventId = `wamid.${randomUUID()}`;
    await signedPost(
      inboundPayload(phoneNumberId, handoffEventId, 'agent'),
    ).expect(200);
    const handoffEvent = await database.client.webhookEvent.findFirstOrThrow({
      where: { eventKey: handoffEventId },
    });
    const handoffJob = queue.jobs.get(handoffEvent.id);
    if (handoffJob === undefined) throw new Error('Expected a handoff job.');
    await processor.process(handoffJob);

    const conversation = await database.client.conversation.findFirstOrThrow({
      where: {
        clinicId,
        messages: { some: { providerMessageId: handoffEventId } },
        whatsappPhoneNumberId: phoneNumberId,
      },
    });
    expect(conversation).toMatchObject({
      botState: 'HANDOFF',
      mode: 'HUMAN',
    });
    expect(conversation.handoffRequestedAt).not.toBeNull();
    const handoffContext = conversation.botContextJson;
    const handoffUnreadCount = conversation.unreadCount;

    const bypassEventId = `wamid.${randomUUID()}`;
    await signedPost(
      inboundPayload(phoneNumberId, bypassEventId, 'menu'),
    ).expect(200);
    const bypassEvent = await database.client.webhookEvent.findFirstOrThrow({
      where: { eventKey: bypassEventId },
    });
    const bypassJob = queue.jobs.get(bypassEvent.id);
    if (bypassJob === undefined) throw new Error('Expected a bypass job.');
    await processor.process(bypassJob);

    expect(
      await database.client.conversation.findUniqueOrThrow({
        where: { id: conversation.id },
      }),
    ).toMatchObject({
      botContextJson: handoffContext,
      botState: 'HANDOFF',
      mode: 'HUMAN',
      unreadCount: handoffUnreadCount + 1,
    });
  });

  it('rejects invalid signatures before any persistence or queue work', async () => {
    const eventId = `wamid.${randomUUID()}`;
    const payload = inboundPayload(phoneNumberId, eventId);
    await request(app.getHttpServer())
      .post('/webhooks/whatsapp')
      .set('Content-Type', 'application/json')
      .set('X-Hub-Signature-256', `sha256=${'0'.repeat(64)}`)
      .send(payload)
      .expect(401);

    expect(
      await database.client.webhookEvent.count({
        where: { eventKey: eventId },
      }),
    ).toBe(0);
  });

  it('does not allow a provider event key to cross clinic connections', async () => {
    const eventId = `wamid.${randomUUID()}`;
    await signedPost(inboundPayload(phoneNumberId, eventId)).expect(200);
    await signedPost(inboundPayload(secondPhoneNumberId, eventId)).expect(400);

    const events = await database.client.webhookEvent.findMany({
      where: { eventKey: eventId },
    });
    expect(events).toHaveLength(1);
    expect(events[0]?.clinicId).toBe(clinicId);
  });

  it('acknowledges signed callbacks for a known disabled connection without persisting work', async () => {
    await database.client.whatsAppConnection.update({
      data: { connectionStatus: 'DISABLED' },
      where: { id: secondConnectionId },
    });
    const eventId = `wamid.disabled.${randomUUID()}`;
    const response = await signedPost(
      inboundPayload(secondPhoneNumberId, eventId),
    ).expect(200);
    expect(response.body).toMatchObject({
      accepted: true,
      duplicateCount: 0,
      enqueuedCount: 0,
    });
    expect(
      await database.client.webhookEvent.count({
        where: { eventKey: eventId },
      }),
    ).toBe(0);
    await database.client.whatsAppConnection.update({
      data: { connectionStatus: 'PENDING' },
      where: { id: secondConnectionId },
    });
  });

  it('retains the deduplicated event when Redis fails so Meta can retry', async () => {
    const eventId = `wamid.${randomUUID()}`;
    const payload = inboundPayload(phoneNumberId, eventId);
    queue.available = false;
    await signedPost(payload).expect(503);
    expect(
      await database.client.webhookEvent.count({
        where: { eventKey: eventId },
      }),
    ).toBe(1);
    const stored = await database.client.webhookEvent.findFirstOrThrow({
      where: { eventKey: eventId },
    });
    expect(stored.payloadJson).toMatchObject({
      providerEventId: eventId,
      type: 'INBOUND_MESSAGE',
    });
    expect(stored.payloadJson).not.toHaveProperty('entry');

    queue.available = true;
    const retried = await signedPost(payload).expect(200);
    expect(retried.body).toMatchObject({
      accepted: true,
      duplicateCount: 1,
      enqueuedCount: 1,
    });
    expect(queue.replays).toContainEqual(
      expect.objectContaining({ webhookEventId: stored.id }),
    );
  });

  it('applies delivery states monotonically and records processor failures', async () => {
    const conversation = await database.client.conversation.findFirstOrThrow({
      where: { clinicId, whatsappPhoneNumberId: phoneNumberId },
    });
    const providerMessageId = `wamid.outbound.${randomUUID()}`;
    const outbound = await database.client.message.create({
      data: {
        clinicId,
        conversationId: conversation.id,
        direction: 'OUTBOUND',
        messageType: 'TEXT',
        providerMessageId,
        senderType: 'BOT',
        status: 'QUEUED',
        textBody: 'Your appointment is confirmed.',
      },
    });
    const callbacks = [
      statusPayload(phoneNumberId, providerMessageId, 'sent', '1786134000'),
      statusPayload(phoneNumberId, providerMessageId, 'read', '1786134060'),
      statusPayload(
        phoneNumberId,
        providerMessageId,
        'delivered',
        '1786134030',
      ),
      statusPayload(phoneNumberId, providerMessageId, 'failed', '1786134090', {
        code: 131026,
        title: 'Message undeliverable',
      }),
    ] as const;
    for (const payload of callbacks) await signedPost(payload).expect(200);
    const statusEvents = await database.client.webhookEvent.findMany({
      orderBy: { receivedAt: 'asc' },
      where: { eventKey: { startsWith: `${providerMessageId}:` } },
    });
    expect(statusEvents).toHaveLength(4);
    for (const event of statusEvents) {
      const job = queue.jobs.get(event.id);
      if (job === undefined) throw new Error('Expected a status webhook job.');
      await processor.process(job);
    }

    expect(
      await database.client.message.findUniqueOrThrow({
        where: { id: outbound.id },
      }),
    ).toMatchObject({
      failureCode: null,
      failureMessage: null,
      status: 'READ',
    });
    expect(
      await database.client.webhookEvent.count({
        where: {
          id: { in: statusEvents.map(({ id }) => id) },
          processingStatus: 'PROCESSED',
        },
      }),
    ).toBe(4);

    const missingProviderMessageId = `wamid.missing.${randomUUID()}`;
    await signedPost(
      statusPayload(
        phoneNumberId,
        missingProviderMessageId,
        'delivered',
        '1786134120',
      ),
    ).expect(200);
    const missingEvent = await database.client.webhookEvent.findFirstOrThrow({
      where: { eventKey: { startsWith: `${missingProviderMessageId}:` } },
    });
    const missingJob = queue.jobs.get(missingEvent.id);
    if (missingJob === undefined)
      throw new Error('Expected a missing-message job.');
    await expect(processor.process(missingJob)).rejects.toThrow(
      'OUTBOUND_MESSAGE_NOT_FOUND',
    );
    expect(
      await database.client.webhookEvent.findUniqueOrThrow({
        where: { id: missingEvent.id },
      }),
    ).toMatchObject({
      error: 'OUTBOUND_MESSAGE_NOT_FOUND',
      processingStatus: 'FAILED',
      retryCount: 1,
    });

    const replayCount = queue.replays.length;
    await signedPost(
      statusPayload(
        phoneNumberId,
        missingProviderMessageId,
        'delivered',
        '1786134120',
      ),
    ).expect(200);
    expect(queue.replays).toHaveLength(replayCount + 1);

    await database.client.message.create({
      data: {
        clinicId,
        conversationId: conversation.id,
        direction: 'OUTBOUND',
        messageType: 'TEXT',
        providerMessageId: missingProviderMessageId,
        senderType: 'BOT',
        status: 'QUEUED',
        textBody: 'Committed after the status callback.',
      },
    });
    await expect(processor.process(missingJob)).resolves.toBeUndefined();
    expect(
      await database.client.webhookEvent.findUniqueOrThrow({
        where: { id: missingEvent.id },
      }),
    ).toMatchObject({ error: null, processingStatus: 'PROCESSED' });
  });

  it('recovers a previously unmatched receipt after its queue job is lost', async () => {
    const patient = await database.client.patient.upsert({
      where: {
        clinicId_whatsappE164: { clinicId, whatsappE164: '+14155550100' },
      },
      create: { clinicId, whatsappE164: '+14155550100' },
      update: {},
    });
    const conversation = await database.client.conversation.upsert({
      where: {
        clinicId_patientId_whatsappPhoneNumberId: {
          clinicId,
          patientId: patient.id,
          whatsappPhoneNumberId: phoneNumberId,
        },
      },
      create: {
        clinicId,
        patientId: patient.id,
        whatsappPhoneNumberId: phoneNumberId,
      },
      update: {},
    });
    const providerMessageId = `wamid.late-correlation.${randomUUID()}`;
    await signedPost(
      statusPayload(
        phoneNumberId,
        providerMessageId,
        'delivered',
        '1786134300',
      ),
    ).expect(200);
    const receipt = await database.client.webhookEvent.findFirstOrThrow({
      where: { clinicId, eventKey: { startsWith: `${providerMessageId}:` } },
    });
    const originalJob = queue.jobs.get(receipt.id);
    if (!originalJob) throw new Error('Expected a persisted receipt job.');
    await expect(processor.process(originalJob)).rejects.toThrow(
      'OUTBOUND_MESSAGE_NOT_FOUND',
    );
    await database.client.webhookEvent.update({
      where: { id: receipt.id },
      data: { receivedAt: new Date(Date.now() - 120_000) },
    });
    queue.jobs.delete(receipt.id);
    const recovery = app.get(WebhookIngestionService);
    await recovery.reconcileReceived();
    expect(queue.jobs.has(receipt.id)).toBe(false);

    // The provider response can become durable after its first receipt.
    const outbound = await database.client.message.create({
      data: {
        clinicId,
        conversationId: conversation.id,
        direction: 'OUTBOUND',
        messageType: 'TEXT',
        providerMessageId,
        outboundSendState: 'UNCERTAIN',
        senderType: 'BOT',
        status: 'QUEUED',
        textBody: 'Fixture accepted before receipt correlation was available.',
      },
    });
    const outboundCount = outboundQueue.jobs.size;
    const originalConnection =
      await database.client.whatsAppConnection.findUniqueOrThrow({
        where: { id: connectionId },
        select: { connectionStatus: true },
      });
    try {
      await database.client.whatsAppConnection.update({
        where: { id: connectionId },
        data: { connectionStatus: 'ERROR' },
      });
      queue.available = false;
      await recovery.reconcileReceived();
      expect(queue.jobs.has(receipt.id)).toBe(false);
      queue.available = true;
      await recovery.reconcileReceived();
    } finally {
      queue.available = true;
      await database.client.whatsAppConnection.update({
        where: { id: connectionId },
        data: originalConnection,
      });
    }
    const recoveredJob = queue.jobs.get(receipt.id);
    expect(recoveredJob).toEqual(originalJob);
    if (!recoveredJob) throw new Error('Expected durable receipt recovery.');
    await processor.process(recoveredJob);
    await processor.process(recoveredJob);
    await recovery.reconcileReceived();
    expect(
      await database.client.message.findUniqueOrThrow({
        where: { id: outbound.id },
      }),
    ).toMatchObject({
      status: 'DELIVERED',
      outboundSendState: 'ACKNOWLEDGED',
      providerMessageId,
    });
    expect(
      await database.client.webhookEvent.findUniqueOrThrow({
        where: { id: receipt.id },
      }),
    ).toMatchObject({
      processingStatus: 'PROCESSED',
      error: null,
      retryCount: 1,
    });
    expect(outboundQueue.jobs.size).toBe(outboundCount);
  });

  it('reconciles a receipt for a purged message without recreating it or using another tenant reference', async () => {
    const providerMessageId = `wamid.purged-recovery.${randomUUID()}`;
    const messageId = randomUUID();
    await signedPost(
      statusPayload(
        phoneNumberId,
        providerMessageId,
        'read',
        '1786134330',
        undefined,
        messageId,
      ),
    ).expect(200);
    const receipt = await database.client.webhookEvent.findFirstOrThrow({
      where: { clinicId, eventKey: { startsWith: `${providerMessageId}:` } },
    });
    const job = queue.jobs.get(receipt.id);
    if (!job) throw new Error('Expected a persisted purge receipt.');
    await expect(processor.process(job)).rejects.toThrow(
      'OUTBOUND_MESSAGE_NOT_FOUND',
    );
    await database.client.webhookEvent.update({
      where: { id: receipt.id },
      data: { receivedAt: new Date(Date.now() - 120_000) },
    });
    queue.jobs.delete(receipt.id);
    await database.client.purgedMessageReference.create({
      data: {
        clinicId: secondClinicId,
        messageId,
        providerMessageId,
      },
    });
    const recovery = app.get(WebhookIngestionService);
    await recovery.reconcileReceived();
    expect(queue.jobs.has(receipt.id)).toBe(false);
    await database.client.purgedMessageReference.create({
      data: { clinicId, messageId, providerMessageId },
    });
    const outboundCount = outboundQueue.jobs.size;
    await recovery.reconcileReceived();
    expect(queue.jobs.get(receipt.id)).toEqual(job);
    await processor.process(job);
    expect(
      await database.client.webhookEvent.findUniqueOrThrow({
        where: { id: receipt.id },
      }),
    ).toMatchObject({
      processingStatus: 'PROCESSED',
      error: null,
    });
    expect(
      await database.client.message.count({
        where: { clinicId, OR: [{ id: messageId }, { providerMessageId }] },
      }),
    ).toBe(0);
    expect(outboundQueue.jobs.size).toBe(outboundCount);
  });

  it.each([
    'OTHER_TENANT',
    'OTHER_RECIPIENT',
    'OTHER_CHANNEL',
    'ALREADY_BOUND',
  ] as const)(
    'rejects an opaque receipt correlation for %s',
    async (scenario) => {
      const targetClinic =
        scenario === 'OTHER_TENANT' ? secondClinicId : clinicId;
      const patient = await database.client.patient.upsert({
        where: {
          clinicId_whatsappE164: {
            clinicId: targetClinic,
            whatsappE164:
              scenario === 'OTHER_RECIPIENT' ? '+14155550991' : '+14155550100',
          },
        },
        create: {
          clinicId: targetClinic,
          whatsappE164:
            scenario === 'OTHER_RECIPIENT' ? '+14155550991' : '+14155550100',
        },
        update: {},
      });
      const targetPhone =
        scenario === 'OTHER_CHANNEL' ? secondPhoneNumberId : phoneNumberId;
      const conversation = await database.client.conversation.upsert({
        where: {
          clinicId_patientId_whatsappPhoneNumberId: {
            clinicId: targetClinic,
            patientId: patient.id,
            whatsappPhoneNumberId: targetPhone,
          },
        },
        create: {
          clinicId: targetClinic,
          patientId: patient.id,
          whatsappPhoneNumberId: targetPhone,
        },
        update: {},
      });
      const priorProviderId =
        scenario === 'ALREADY_BOUND' ? `wamid.prior.${randomUUID()}` : null;
      const outbound = await database.client.message.create({
        data: {
          clinicId: targetClinic,
          conversationId: conversation.id,
          direction: 'OUTBOUND',
          messageType: 'TEXT',
          senderType: 'BOT',
          status: 'QUEUED',
          providerMessageId: priorProviderId,
          textBody: 'Correlation-scope fixture.',
        },
      });
      const providerMessageId = `wamid.bad-correlation.${randomUUID()}`;
      await signedPost(
        statusPayload(
          phoneNumberId,
          providerMessageId,
          'delivered',
          '1786134360',
          undefined,
          outbound.id,
        ),
      ).expect(200);
      const event = await database.client.webhookEvent.findFirstOrThrow({
        where: { clinicId, eventKey: { startsWith: `${providerMessageId}:` } },
      });
      const job = queue.jobs.get(event.id);
      if (!job) throw new Error('Expected correlation-scope fixture job.');
      await expect(processor.process(job)).rejects.toThrow(
        'OUTBOUND_MESSAGE_NOT_FOUND',
      );
      expect(
        await database.client.message.findUniqueOrThrow({
          where: { id: outbound.id },
        }),
      ).toMatchObject({
        status: 'QUEUED',
        providerMessageId: priorProviderId,
      });
    },
  );

  it('reconciles an uncertain outbound send through callback correlation', async () => {
    const conversation = await database.client.conversation.findFirstOrThrow({
      where: {
        clinicId,
        whatsappPhoneNumberId: phoneNumberId,
        patient: { whatsappE164: '+14155550100' },
      },
    });
    const outbound = await database.client.message.create({
      data: {
        clinicId,
        conversationId: conversation.id,
        direction: 'OUTBOUND',
        failureCode: 'OUTBOUND_DELIVERY_UNCERTAIN',
        messageType: 'TEXT',
        outboundSendState: 'UNCERTAIN',
        senderType: 'BOT',
        status: 'QUEUED',
        textBody: 'Reconcile this send.',
      },
    });
    const providerMessageId = `wamid.reconciled.${randomUUID()}`;
    await signedPost(
      statusPayload(
        phoneNumberId,
        providerMessageId,
        'sent',
        '1786134180',
        undefined,
        outbound.id,
      ),
    ).expect(200);
    const event = await database.client.webhookEvent.findFirstOrThrow({
      where: { eventKey: { startsWith: `${providerMessageId}:` } },
    });
    const job = queue.jobs.get(event.id);
    if (job === undefined) throw new Error('Expected a reconciliation job.');
    await processor.process(job);

    expect(
      await database.client.message.findUniqueOrThrow({
        where: { id: outbound.id },
      }),
    ).toMatchObject({
      failureCode: null,
      outboundSendState: 'ACKNOWLEDGED',
      providerMessageId,
      status: 'SENT',
    });
  });

  it('binds only one provider ID when two callbacks race for one opaque message ID', async () => {
    const conversation = await database.client.conversation.findFirstOrThrow({
      where: {
        clinicId,
        whatsappPhoneNumberId: phoneNumberId,
        patient: { whatsappE164: '+14155550100' },
      },
    });
    const outbound = await database.client.message.create({
      data: {
        clinicId,
        conversationId: conversation.id,
        direction: 'OUTBOUND',
        messageType: 'TEXT',
        senderType: 'BOT',
        status: 'QUEUED',
        outboundSendState: 'SENDING',
        textBody: 'Concurrent receipt fixture.',
      },
    });
    const providerIds = [randomUUID(), randomUUID()].map(
      (id) => `wamid.competing.${id}`,
    );
    const jobs: WebhookJobData[] = [];
    for (const providerId of providerIds) {
      await signedPost(
        statusPayload(
          phoneNumberId,
          providerId,
          'delivered',
          '1786134380',
          undefined,
          outbound.id,
        ),
      ).expect(200);
      const event = await database.client.webhookEvent.findFirstOrThrow({
        where: { clinicId, eventKey: { startsWith: `${providerId}:` } },
      });
      const job = queue.jobs.get(event.id);
      if (!job) throw new Error('Expected concurrent receipt job.');
      jobs.push(job);
    }
    const results = await Promise.allSettled(
      jobs.map((job) => processor.process(job)),
    );
    expect(
      results.filter((result) => result.status === 'fulfilled'),
    ).toHaveLength(1);
    expect(
      results.filter((result) => result.status === 'rejected'),
    ).toHaveLength(1);
    const bound = await database.client.message.findUniqueOrThrow({
      where: { id: outbound.id },
    });
    expect(providerIds).toContain(bound.providerMessageId);
    expect(bound).toMatchObject({
      status: 'DELIVERED',
      outboundSendState: 'ACKNOWLEDGED',
    });
    expect(
      await database.client.webhookEvent.count({
        where: {
          id: { in: jobs.map((job) => job.webhookEventId) },
          processingStatus: 'PROCESSED',
        },
      }),
    ).toBe(1);
  });

  it('uses a known provider ID for a late receipt after the contact number changed', async () => {
    const patient = await database.client.patient.create({
      data: { clinicId, whatsappE164: '+14155550993' },
    });
    const conversation = await database.client.conversation.create({
      data: {
        clinicId,
        patientId: patient.id,
        whatsappPhoneNumberId: phoneNumberId,
      },
    });
    const providerMessageId = `wamid.known-before-number-change.${randomUUID()}`;
    const outbound = await database.client.message.create({
      data: {
        clinicId,
        conversationId: conversation.id,
        providerMessageId,
        direction: 'OUTBOUND',
        messageType: 'TEXT',
        senderType: 'BOT',
        status: 'QUEUED',
        textBody: 'Known provider correlation fixture.',
      },
    });
    await database.client.patient.update({
      where: { id: patient.id },
      data: { whatsappE164: '+14155550994' },
    });
    await signedPost(
      statusPayload(
        phoneNumberId,
        providerMessageId,
        'delivered',
        '1786134390',
        undefined,
        undefined,
        '14155550993',
      ),
    ).expect(200);
    const event = await database.client.webhookEvent.findFirstOrThrow({
      where: { clinicId, eventKey: { startsWith: `${providerMessageId}:` } },
    });
    const job = queue.jobs.get(event.id);
    if (!job) throw new Error('Expected known-provider receipt.');
    await processor.process(job);
    expect(
      await database.client.message.findUniqueOrThrow({
        where: { id: outbound.id },
      }),
    ).toMatchObject({
      status: 'DELIVERED',
      outboundSendState: 'ACKNOWLEDGED',
      providerMessageId,
    });
  });

  it('ignores malformed correlation data and still uses provider message ID', async () => {
    const conversation = await database.client.conversation.findFirstOrThrow({
      where: { clinicId, whatsappPhoneNumberId: phoneNumberId },
    });
    const providerMessageId = `wamid.malformed-correlation.${randomUUID()}`;
    const outbound = await database.client.message.create({
      data: {
        clinicId,
        conversationId: conversation.id,
        direction: 'OUTBOUND',
        messageType: 'TEXT',
        providerMessageId,
        senderType: 'BOT',
        status: 'QUEUED',
        textBody: 'Use provider ID lookup.',
      },
    });
    await signedPost(
      statusPayload(
        phoneNumberId,
        providerMessageId,
        'delivered',
        '1786134240',
        undefined,
        'external-not-a-uuid',
      ),
    ).expect(200);
    const event = await database.client.webhookEvent.findFirstOrThrow({
      where: { eventKey: { startsWith: `${providerMessageId}:` } },
    });
    expect(event.payloadJson).not.toHaveProperty('clientCorrelationId');
    const job = queue.jobs.get(event.id);
    if (job === undefined) throw new Error('Expected a status webhook job.');
    await expect(processor.process(job)).resolves.toBeUndefined();
    expect(
      await database.client.message.findUniqueOrThrow({
        where: { id: outbound.id },
      }),
    ).toMatchObject({ status: 'DELIVERED' });
  });

  it.each([
    'VALID',
    'ALTERED_TEXT',
    'KNOWLEDGE_CHANGED',
    'TAKEOVER',
    'MEMORY_RETRACTED',
    'CARRIED_REQUEST',
    'OWNER_RESOLVED',
    'AVAILABILITY_VALID',
    'AVAILABILITY_CHANGED',
    'GREETING_WITH_CLARIFICATION',
    'RECOVERY_WITH_CLARIFICATION',
  ] as const)(
    'commits and sends one frozen V2 reply with final gate: %s',
    async (scenario) => {
      const testPhone =
        '141555508' +
        String(
          [
            'VALID',
            'ALTERED_TEXT',
            'KNOWLEDGE_CHANGED',
            'TAKEOVER',
            'MEMORY_RETRACTED',
            'CARRIED_REQUEST',
            'OWNER_RESOLVED',
            'AVAILABILITY_VALID',
            'AVAILABILITY_CHANGED',
            'GREETING_WITH_CLARIFICATION',
            'RECOVERY_WITH_CLARIFICATION',
          ].indexOf(scenario),
        ).padStart(2, '0');
      const original = await database.client.clinic.findUniqueOrThrow({
        where: { id: clinicId },
        select: { businessWorkspace: true, portfolioActivatedAt: true },
      });
      await database.client.clinic.update({
        where: { id: clinicId },
        data: { businessWorkspace: true, portfolioActivatedAt: new Date() },
      });
      await database.client.portfolioAutomationRuntime.create({
        data: { clinicId, engineVersion: 2, phase: 'ACTIVE' },
      });
      const originalConnection =
        await database.client.whatsAppConnection.findUniqueOrThrow({
          where: { id: connectionId },
          select: { connectionStatus: true },
        });
      await database.client.whatsAppConnection.update({
        where: { id: connectionId },
        data: { connectionStatus: 'CONNECTED' },
      });
      const factId = randomUUID();
      await database.client.portfolioAssistant.upsert({
        where: { clinicId },
        create: {
          clinicId,
          aiEnabled: true,
          welcomeText: 'Fixture greeting',
          fallbackText: 'Fixture recovery',
          itemsJson: [
            {
              id: factId,
              question: 'Published fixture question',
              answer: 'Published fixture answer',
              enabled: true,
              keywords: [],
              showInMenu: false,
            },
          ],
        },
        update: {
          aiEnabled: true,
          itemsJson: [
            {
              id: factId,
              question: 'Published fixture question',
              answer: 'Published fixture answer',
              enabled: true,
              keywords: [],
              showInMenu: false,
            },
          ],
        },
      });
      const isAvailability =
        scenario === 'AVAILABILITY_VALID' ||
        scenario === 'AVAILABILITY_CHANGED';
      const meetingTypeId = randomUUID();
      const readDate = new Date(Date.now() + 2 * 86_400_000)
        .toISOString()
        .slice(0, 10);
      let availabilityCalendarId: string | undefined;
      let busyMeetingId: string | undefined;
      let activeRead: AvailabilityRead | undefined;
      let expectedReply = 'Published fixture answer';
      if (isAvailability) {
        expect(
          await database.client.portfolioCalendar.findUnique({
            where: { clinicId },
          }),
        ).toBeNull();
        const calendar = await database.client.portfolioCalendar.create({
          data: {
            clinicId,
            mode: 'INSTANT',
            timezone: 'UTC',
            policyJson: {
              businessId: clinicId,
              mode: 'INSTANT',
              timezone: 'UTC',
              bufferBeforeMinutes: 0,
              bufferAfterMinutes: 0,
              minimumNoticeMinutes: 0,
              maximumAdvanceDays: 60,
              updatedAt: new Date().toISOString(),
              closedDates: [],
              meetingTypes: [
                {
                  id: meetingTypeId,
                  name: 'Fixture consultation',
                  durationMinutes: 30,
                  active: true,
                },
              ],
              weeklyHours: Array.from({ length: 7 }, (_, weekday) => ({
                weekday,
                windows: [{ startMinute: 540, endMinute: 660 }],
                breaks: [],
              })),
            },
          },
        });
        availabilityCalendarId = calendar.id;
      }
      const model = vi
        .spyOn(app.get(PortfolioTurnModelService), 'evaluate')
        .mockImplementation(async (_scope, snapshot, lease) => {
          if (isAvailability) {
            const firstSpan = snapshot.inbound[0];
            if (!firstSpan)
              throw new Error('Expected availability source span');
            const analysis = {
              accepted: [
                {
                  id: 'availability-request',
                  spanIds: [firstSpan.id],
                  topic: 'Availability',
                  kind: 'ACTION' as const,
                  evidenceRefs: [],
                  action: {
                    capability: 'READ_AVAILABILITY' as const,
                    input: { meetingTypeRef: meetingTypeId, date: readDate },
                  },
                },
              ],
              unresolvedSpanIds: [],
            };
            const readResults = await readTurnAvailability(
              database,
              _scope,
              lease,
              analysis,
              snapshot.revisions,
            );
            activeRead = readResults[0];
            if (!activeRead?.slots[0])
              throw new Error('Expected live public availability');
            expectedReply = `Availability ${activeRead.date} ${activeRead.slots[0]} UTC; not reserved.`;
            return {
              analysis,
              readResults,
              candidates: [
                {
                  id: 'availability-unit',
                  spanIds: [firstSpan.id],
                  evidenceIds: [activeRead.evidenceId],
                  text: expectedReply,
                },
              ],
              deliveryAuthorized: false as const,
            };
          }
          return {
            candidates: [
              {
                id: 'fixture-unit',
                spanIds: [
                  ...snapshot.inbound.map((span) => span.id),
                  ...snapshot.obligations
                    .filter((item) =>
                      ['OPEN', 'DELIVERY_FAILED_NEEDS_RECOVERY'].includes(
                        item.state,
                      ),
                    )
                    .map((item) => item.sourceSpanId),
                ],
                evidenceIds: [factId],
                text: 'Published fixture answer',
              },
            ],
            analysis: { accepted: [], unresolvedSpanIds: [] },
            readResults: [],
            deliveryAuthorized: false as const,
          };
        });
      let carriedTurnId: string | undefined;
      let resolutionOwnerId: string | undefined;
      const expectedCalls = scenario === 'CARRIED_REQUEST' ? 2 : 1;
      try {
        if (scenario === 'CARRIED_REQUEST') {
          model.mockResolvedValueOnce(null);
          const priorId = `wamid.carried-request.${randomUUID()}`;
          await signedPost(
            inboundPayload(
              phoneNumberId,
              priorId,
              'Published fixture question?',
              testPhone,
            ),
          ).expect(200);
          const prior = await database.client.webhookEvent.findFirstOrThrow({
            where: { clinicId, eventKey: priorId },
          });
          const priorJob = queue.jobs.get(prior.id);
          if (!priorJob) throw new Error('Expected prior input');
          await processor.process(priorJob);
          await database.client.webhookEvent.update({
            where: { id: prior.id },
            data: { receivedAt: new Date(Date.now() - 5000) },
          });
          await app.get(PortfolioTurnGroupingService).reconcile();
          const source = await database.client.message.findFirstOrThrow({
            where: { clinicId, providerMessageId: priorId },
          });
          const obligation =
            await database.client.responseObligation.findFirstOrThrow({
              where: { clinicId, sourceMessageId: source.id },
            });
          expect(obligation.state).toBe('OPEN');
          carriedTurnId = obligation.sourceTurnId;
        }
        const eventId = `wamid.frozen-ingress.${randomUUID()}`;
        await signedPost(
          inboundPayload(
            phoneNumberId,
            eventId,
            isAvailability
              ? `Please check availability on ${readDate}`
              : 'Published fixture question?',
            testPhone,
          ),
        ).expect(200);
        const event = await database.client.webhookEvent.findFirstOrThrow({
          where: { clinicId, eventKey: eventId },
        });
        const job = queue.jobs.get(event.id);
        if (!job) throw new Error('Expected ingress job');
        await processor.process(job);
        await database.client.webhookEvent.update({
          where: { id: event.id },
          data: { receivedAt: new Date(Date.now() - 5000) },
        });
        await app.get(PortfolioTurnGroupingService).reconcile();
        const inbound = await database.client.message.findFirstOrThrow({
          where: { clinicId, providerMessageId: eventId },
        });
        const admission =
          await database.client.portfolioTurnAdmission.findUniqueOrThrow({
            where: { clinicId_messageId: { clinicId, messageId: inbound.id } },
          });
        if (!admission.turnId) throw new Error('Expected frozen turn');
        expect(
          await database.client.conversationTurn.findUniqueOrThrow({
            where: { id: admission.turnId },
          }),
        ).toMatchObject({ status: 'COMMITTED', leaseOwner: null });
        const envelope =
          await database.client.portfolioTurnEnvelope.findFirstOrThrow({
            where: { clinicId, turnId: admission.turnId },
          });
        const outboundJob = outboundQueue.jobs.get(envelope.messageId);
        if (!outboundJob) throw new Error('Expected committed outbox job');
        if (
          scenario === 'GREETING_WITH_CLARIFICATION' ||
          scenario === 'RECOVERY_WITH_CLARIFICATION'
        ) {
          const turn = await database.client.conversationTurn.findUniqueOrThrow(
            {
              where: { id: admission.turnId },
            },
          );
          const plan = committedReplyPlanSchema.parse(turn.frozenReplyPlan);
          await database.client.conversationTurn.update({
            where: { id: admission.turnId },
            data: {
              frozenReplyPlan: {
                ...plan,
                nonResolvingSpanIds: plan.envelopes.flatMap(
                  (item) => item.spanIds,
                ),
                ...(scenario === 'GREETING_WITH_CLARIFICATION'
                  ? { verificationMode: 'SERVER_GREETING' }
                  : { approvedRecoveryVersion: 1 }),
              },
            },
          });
        }
        if (scenario === 'AVAILABILITY_CHANGED') {
          if (!activeRead?.slots[0] || !availabilityCalendarId)
            throw new Error('Expected committed read');
          const startsAt = new Date(activeRead.slots[0]);
          const endsAt = new Date(startsAt.getTime() + 30 * 60_000);
          const busy = await database.client.portfolioMeeting.create({
            data: {
              clinicId,
              calendarId: availabilityCalendarId,
              meetingTypeId,
              customerName: 'Other appointment fixture',
              customerPhone: '+15559999999',
              startsAt,
              endsAt,
              reservedStartsAt: startsAt,
              reservedEndsAt: endsAt,
              status: 'CONFIRMED',
              idempotencyKey: randomUUID(),
            },
          });
          busyMeetingId = busy.id;
        }
        if (scenario === 'ALTERED_TEXT')
          await database.client.message.update({
            where: { id: envelope.messageId },
            data: {
              textBody: 'Altered after verification',
              structuredPayloadJson: {
                type: 'TEXT',
                text: 'Altered after verification',
                portfolioTurnId: admission.turnId,
              },
            },
          });
        if (scenario === 'KNOWLEDGE_CHANGED')
          await database.client.portfolioAssistant.update({
            where: { clinicId },
            data: { itemsJson: [] },
          });
        if (scenario === 'TAKEOVER')
          await database.client.conversation.update({
            where: { id: inbound.conversationId },
            data: { mode: 'HUMAN', automationRevision: { increment: 1 } },
          });
        if (scenario === 'MEMORY_RETRACTED')
          await retractStagedContactMemory(
            database.client,
            clinicId,
            admission.contactId,
            'OWNER',
          );
        if (scenario === 'OWNER_RESOLVED') {
          const owner = await database.client.user.create({
            data: {
              email: `resolution-${randomUUID()}@example.test`,
              name: 'Resolution fixture owner',
              passwordHash: 'synthetic-unusable-password-hash',
              emailVerifiedAt: new Date(),
            },
          });
          resolutionOwnerId = owner.id;
          const membership = await database.client.clinicUser.create({
            data: { clinicId, userId: owner.id, role: 'OWNER' },
          });
          const reply = await database.client.message.create({
            data: {
              clinicId,
              conversationId: inbound.conversationId,
              direction: 'OUTBOUND',
              senderType: 'USER',
              sentByUserId: owner.id,
              messageType: 'TEXT',
              status: 'DELIVERED',
              textBody: 'Owner answered the fixture request',
              providerMessageId: `wamid.manual.${randomUUID()}`,
            },
          });
          const obligation =
            await database.client.responseObligation.findFirstOrThrow({
              where: { clinicId, sourceTurnId: admission.turnId },
            });
          await app.get(PortfolioObligationResolutionService).resolve(
            {
              clinicId,
              role: 'OWNER',
              membershipId: membership.id,
              permissions: ['CONVERSATION_WRITE'],
              timezone: 'UTC',
              currency: 'USD',
            },
            owner.id,
            inbound.conversationId,
            obligation.id,
            { messageId: reply.id, confirmsRequestAnswered: true },
          );
        }
        const sends = sentProviderIds.length;
        await app.get(OutboundMessageProcessor).process(outboundJob);
        await app.get(OutboundMessageProcessor).process(outboundJob);
        if (
          scenario !== 'VALID' &&
          scenario !== 'CARRIED_REQUEST' &&
          scenario !== 'AVAILABILITY_VALID'
        ) {
          expect(sentProviderIds).toHaveLength(sends);
          expect(
            await database.client.message.findUniqueOrThrow({
              where: { id: envelope.messageId },
            }),
          ).toMatchObject({ status: 'FAILED' });
          expect(model).toHaveBeenCalledTimes(expectedCalls);
          expect(
            await database.client.responseObligation.findFirstOrThrow({
              where: { clinicId, sourceTurnId: admission.turnId },
            }),
          ).toMatchObject({
            state:
              scenario === 'OWNER_RESOLVED'
                ? 'RESOLVED'
                : 'DELIVERY_FAILED_NEEDS_RECOVERY',
          });
          if (scenario === 'OWNER_RESOLVED')
            expect(
              await database.client.conversationTurn.findUniqueOrThrow({
                where: { id: admission.turnId },
              }),
            ).toMatchObject({
              status: 'COMPLETED',
              terminalReason: 'OWNER_CONFIRMED_DELIVERED_REPLY',
            });
          return;
        }
        expect(sentProviderIds).toHaveLength(sends + 1);
        expect(model).toHaveBeenCalledTimes(expectedCalls);
        expect(
          await database.client.message.findUniqueOrThrow({
            where: { id: envelope.messageId },
          }),
        ).toMatchObject({
          status: 'SENT',
          textBody: expectedReply,
        });
        expect(
          await database.client.responseObligation.findFirstOrThrow({
            where: { clinicId, sourceTurnId: admission.turnId },
          }),
        ).toMatchObject({ state: 'DISPATCHED' });
        const deliveredMessage =
          await database.client.message.findUniqueOrThrow({
            where: { id: envelope.messageId },
          });
        if (!deliveredMessage.providerMessageId)
          throw new Error('Expected provider acceptance');
        for (const status of ['sent', 'delivered', 'read', 'failed'] as const) {
          await signedPost(
            statusPayload(
              phoneNumberId,
              deliveredMessage.providerMessageId,
              status,
              String(Math.floor(Date.now() / 1000)),
              status === 'failed'
                ? { code: 131026, title: 'Late failure fixture' }
                : undefined,
              envelope.messageId,
              testPhone,
            ),
          ).expect(200);
          const receipt = await database.client.webhookEvent.findFirstOrThrow({
            where: {
              clinicId,
              eventKey: {
                startsWith: `${deliveredMessage.providerMessageId}:`,
              },
              payloadJson: { path: ['status'], equals: status.toUpperCase() },
            },
          });
          const receiptJob = queue.jobs.get(receipt.id);
          if (!receiptJob) throw new Error('Expected receipt job');
          await processor.process(receiptJob);
          await processor.process(receiptJob);
          expect(
            await database.client.responseObligation.findFirstOrThrow({
              where: { clinicId, sourceTurnId: admission.turnId },
            }),
          ).toMatchObject({
            state: status === 'sent' ? 'DISPATCHED' : 'RESOLVED',
          });
        }
        expect(
          await database.client.conversationTurn.findUniqueOrThrow({
            where: { id: admission.turnId },
          }),
        ).toMatchObject({
          status: 'COMPLETED',
          terminalReason: 'DELIVERY_CONFIRMED',
        });
        if (carriedTurnId) {
          expect(
            await database.client.responseObligation.findFirstOrThrow({
              where: { clinicId, sourceTurnId: carriedTurnId },
            }),
          ).toMatchObject({ state: 'RESOLVED' });
          expect(
            await database.client.conversationTurn.findUniqueOrThrow({
              where: { id: carriedTurnId },
            }),
          ).toMatchObject({ status: 'COMPLETED' });
        }
        expect(sentProviderIds).toHaveLength(sends + 1);
      } finally {
        model.mockRestore();
        if (busyMeetingId)
          await database.client.portfolioMeeting.delete({
            where: { id: busyMeetingId },
          });
        if (availabilityCalendarId)
          await database.client.portfolioCalendar.delete({
            where: { id: availabilityCalendarId },
          });
        if (resolutionOwnerId)
          await database.client.user.delete({
            where: { id: resolutionOwnerId },
          });
        await database.client.whatsAppConnection.update({
          where: { id: connectionId },
          data: originalConnection,
        });
        await database.client.portfolioAutomationRuntime.delete({
          where: { clinicId },
        });
        await database.client.clinic.update({
          where: { id: clinicId },
          data: original,
        });
      }
    },
  );

  it.each([
    'RECOVERY_VALID_OUTAGE',
    'RECOVERY_DISABLED_BEFORE_SEND',
    'RECOVERY_VERSION_CHANGED_BEFORE_SEND',
    'RECOVERY_NOT_ENABLED',
    'RECOVERY_DEFAULT_OPT_IN',
    'RECOVERY_DEFAULT_DISABLED_BEFORE_SEND',
  ] as const)(
    'enforces owner-approved recovery copy through V2 frozen dispatch without resolving open obligations: %s',
    async (scenario) => {
      const testPhone =
        '1415555089' +
        String(
          [
            'RECOVERY_VALID_OUTAGE',
            'RECOVERY_DISABLED_BEFORE_SEND',
            'RECOVERY_VERSION_CHANGED_BEFORE_SEND',
            'RECOVERY_NOT_ENABLED',
            'RECOVERY_DEFAULT_OPT_IN',
            'RECOVERY_DEFAULT_DISABLED_BEFORE_SEND',
          ].indexOf(scenario),
        );
      const original = await database.client.clinic.findUniqueOrThrow({
        where: { id: clinicId },
        select: { businessWorkspace: true, portfolioActivatedAt: true },
      });
      await database.client.clinic.update({
        where: { id: clinicId },
        data: { businessWorkspace: true, portfolioActivatedAt: new Date() },
      });
      await database.client.portfolioAutomationRuntime.create({
        data: { clinicId, engineVersion: 2, phase: 'ACTIVE' },
      });
      const originalConnection =
        await database.client.whatsAppConnection.findUniqueOrThrow({
          where: { id: connectionId },
          select: { connectionStatus: true },
        });
      await database.client.whatsAppConnection.update({
        where: { id: connectionId },
        data: { connectionStatus: 'CONNECTED' },
      });
      const recoveryText = scenario.startsWith('RECOVERY_DEFAULT_')
        ? defaultDeferredAcknowledgement
        : 'Our business owner received your question and will reply shortly.';
      const enabled = scenario !== 'RECOVERY_NOT_ENABLED';
      // Custom recovery still requires persisted approval; the terminal default does not.
      const approved = enabled;
      await database.client.portfolioAssistant.upsert({
        where: { clinicId },
        create: {
          clinicId,
          aiEnabled: true,
          welcomeText: 'Fixture greeting',
          fallbackText: 'Owner custom fallback wording.',
          recoveryVersion: approved ? 1 : 0,
          recoveryEnabled: enabled,
          recoveryText: approved ? recoveryText : null,
          recoveryApprovedAt: approved ? new Date() : null,
          itemsJson: [],
        },
        update: {
          aiEnabled: true,
          recoveryVersion: approved ? 1 : 0,
          recoveryEnabled: enabled,
          recoveryText: approved ? recoveryText : null,
          recoveryApprovedAt: approved ? new Date() : null,
          itemsJson: [],
        },
      });
      const model = vi
        .spyOn(app.get(PortfolioTurnModelService), 'evaluate')
        .mockResolvedValue(null);
      try {
        const eventId = `wamid.v2-recovery.${randomUUID()}`;
        await signedPost(
          inboundPayload(
            phoneNumberId,
            eventId,
            'Do you accept custom timelines for enterprise work?',
            testPhone,
          ),
        ).expect(200);
        const event = await database.client.webhookEvent.findFirstOrThrow({
          where: { clinicId, eventKey: eventId },
        });
        const job = queue.jobs.get(event.id);
        if (!job) throw new Error('Expected V2 recovery ingress job');
        await processor.process(job);
        await database.client.webhookEvent.update({
          where: { id: event.id },
          data: { receivedAt: new Date(Date.now() - 5000) },
        });
        await app.get(PortfolioTurnGroupingService).reconcile();
        const inbound = await database.client.message.findFirstOrThrow({
          where: { clinicId, providerMessageId: eventId },
        });
        const admission =
          await database.client.portfolioTurnAdmission.findUniqueOrThrow({
            where: { clinicId_messageId: { clinicId, messageId: inbound.id } },
          });
        if (!admission.turnId) throw new Error('Expected assigned turn');
        expect(
          await database.client.conversationTurn.findUniqueOrThrow({
            where: { id: admission.turnId },
          }),
        ).toMatchObject({
          status:
            scenario === 'RECOVERY_NOT_ENABLED' ? 'DEFERRED' : 'COMMITTED',
        });
        const envelope =
          await database.client.portfolioTurnEnvelope.findFirstOrThrow({
            where: { clinicId, turnId: admission.turnId },
          });
        const outboundJob = outboundQueue.jobs.get(envelope.messageId);
        if (!outboundJob) throw new Error('Expected committed recovery job');
        if (
          scenario === 'RECOVERY_DISABLED_BEFORE_SEND' ||
          scenario === 'RECOVERY_DEFAULT_DISABLED_BEFORE_SEND'
        ) {
          await database.client.portfolioAssistant.update({
            where: { clinicId },
            data: { recoveryEnabled: false, recoveryVersion: 2 },
          });
        }
        if (scenario === 'RECOVERY_VERSION_CHANGED_BEFORE_SEND') {
          await database.client.portfolioAssistant.update({
            where: { clinicId },
            data: {
              recoveryVersion: 2,
              recoveryText: 'Updated owner recovery wording.',
              recoveryApprovedAt: new Date(),
            },
          });
        }
        const sends = sentProviderIds.length;
        await app.get(OutboundMessageProcessor).process(outboundJob);
        if (
          scenario !== 'RECOVERY_VALID_OUTAGE' &&
          scenario !== 'RECOVERY_DEFAULT_OPT_IN' &&
          scenario !== 'RECOVERY_NOT_ENABLED'
        ) {
          expect(sentProviderIds).toHaveLength(sends);
          expect(
            await database.client.message.findUniqueOrThrow({
              where: { id: envelope.messageId },
            }),
          ).toMatchObject({ status: 'FAILED' });
          expect(
            await database.client.responseObligation.findFirstOrThrow({
              where: { clinicId, sourceTurnId: admission.turnId },
            }),
          ).toMatchObject({ state: 'OPEN' });
          return;
        }
        expect(sentProviderIds).toHaveLength(sends + 1);
        const sent = await database.client.message.findUniqueOrThrow({
          where: { id: envelope.messageId },
        });
        expect(sent).toMatchObject({
          status: 'SENT',
          textBody:
            scenario === 'RECOVERY_NOT_ENABLED'
              ? defaultDeferredAcknowledgement
              : recoveryText,
        });
        await app.get(OutboundMessageProcessor).process(outboundJob);
        expect(sentProviderIds).toHaveLength(sends + 1);
        if (!sent.providerMessageId)
          throw new Error('Expected provider message ID');
        await signedPost(
          statusPayload(
            phoneNumberId,
            sent.providerMessageId,
            'delivered',
            String(Math.floor(Date.now() / 1000)),
            undefined,
            envelope.messageId,
            testPhone,
          ),
        ).expect(200);
        const receipt = await database.client.webhookEvent.findFirstOrThrow({
          where: {
            clinicId,
            eventKey: { startsWith: `${sent.providerMessageId}:` },
            payloadJson: { path: ['status'], equals: 'DELIVERED' },
          },
        });
        const receiptJob = queue.jobs.get(receipt.id);
        if (!receiptJob) throw new Error('Expected delivery receipt job');
        await processor.process(receiptJob);
        // Approved recovery never marks the customer request answered or completes the turn.
        expect(
          await database.client.responseObligation.findFirstOrThrow({
            where: { clinicId, sourceTurnId: admission.turnId },
          }),
        ).toMatchObject({ state: 'OPEN' });
        expect(
          await database.client.conversationTurn.findUniqueOrThrow({
            where: { id: admission.turnId },
          }),
        ).toMatchObject({
          status:
            scenario === 'RECOVERY_NOT_ENABLED' ? 'DEFERRED' : 'COMMITTED',
        });
      } finally {
        model.mockRestore();
        await database.client.portfolioAssistant.updateMany({
          where: { clinicId },
          data: {
            recoveryVersion: 0,
            recoveryEnabled: false,
            recoveryText: null,
            recoveryApprovedAt: null,
          },
        });
        await database.client.whatsAppConnection.update({
          where: { id: connectionId },
          data: originalConnection,
        });
        await database.client.portfolioAutomationRuntime.delete({
          where: { clinicId },
        });
        await database.client.clinic.update({
          where: { id: clinicId },
          data: original,
        });
      }
    },
  );

  it.each(['ACTIVE', 'PAUSED'] as const)(
    'persists V2 ownership without a V1 reply while %s',
    async (phase) => {
      const original = await database.client.clinic.findUniqueOrThrow({
        where: { id: clinicId },
        select: { businessWorkspace: true, portfolioActivatedAt: true },
      });
      await database.client.clinic.update({
        where: { id: clinicId },
        data: { businessWorkspace: true, portfolioActivatedAt: new Date() },
      });
      await database.client.portfolioAutomationRuntime.create({
        data: { clinicId, engineVersion: 2, phase },
      });
      try {
        const eventId = `wamid.v2-admission.${randomUUID()}`;
        const before = outboundQueue.jobs.size;
        const payload = inboundPayload(
          phoneNumberId,
          eventId,
          'A complete business question for the durable processor',
          phase === 'ACTIVE' ? '14155550801' : '14155550802',
        );
        await signedPost(payload).expect(200);
        await signedPost(payload).expect(200);
        const event = await database.client.webhookEvent.findFirstOrThrow({
          where: { clinicId, eventKey: eventId },
        });
        const job = queue.jobs.get(event.id);
        if (!job) throw new Error('Expected V2 webhook job');
        await processor.process(job);
        await processor.process(job);
        const message = await database.client.message.findFirstOrThrow({
          where: { clinicId, providerMessageId: eventId },
        });
        const admissions =
          await database.client.portfolioTurnAdmission.findMany({
            where: { clinicId, messageId: message.id },
          });
        expect(admissions).toHaveLength(1);
        expect(admissions[0]).toMatchObject({
          engineVersion: 2,
          runtimeRevision: 1,
          reason: phase === 'PAUSED' ? 'RUNTIME_PAUSED' : null,
        });
        // Ingress may itself assign an ACTIVE admission once debounce elapsed.
        // Assert the exact state/membership relationship, not wall-clock speed.
        const admitted = admissions[0];
        if (!admitted) throw new Error('Expected one admission');
        if (phase === 'PAUSED' || admitted.turnId === null) {
          expect(admitted).toMatchObject({ state: 'PENDING', turnId: null });
          expect(
            await database.client.conversationTurnInput.count({
              where: { clinicId, messageId: message.id },
            }),
          ).toBe(0);
        } else {
          expect(admitted.state).toBe('ASSIGNED');
          expect(
            await database.client.conversationTurnInput.findMany({
              where: { clinicId, messageId: message.id },
              select: { turnId: true },
            }),
          ).toEqual([{ turnId: admitted.turnId }]);
        }
        await database.client.webhookEvent.update({
          where: { id: event.id },
          data: { receivedAt: new Date(Date.now() - 5000) },
        });
        const grouping = app.get(PortfolioTurnGroupingService);
        await grouping.reconcile();
        await grouping.reconcile();
        const recovered =
          await database.client.portfolioTurnAdmission.findUniqueOrThrow({
            where: { clinicId_messageId: { clinicId, messageId: message.id } },
          });
        expect(recovered.state).toBe(
          phase === 'ACTIVE' ? 'ASSIGNED' : 'PENDING',
        );
        expect(
          await database.client.conversationTurnInput.count({
            where: { clinicId, messageId: message.id },
          }),
        ).toBe(phase === 'ACTIVE' ? 1 : 0);
        if (phase === 'ACTIVE') {
          if (!recovered.turnId) throw new Error('Expected assigned turn');
          expect(
            await database.client.conversationTurn.findUniqueOrThrow({
              where: { id: recovered.turnId },
            }),
          ).toMatchObject({ status: 'DEFERRED', leaseOwner: null });
          expect(
            await database.client.responseObligation.count({
              where: {
                clinicId,
                sourceTurnId: recovered.turnId,
                state: 'OPEN',
              },
            }),
          ).toBe(1);
        }
        expect(outboundQueue.jobs.size).toBe(
          before + (phase === 'ACTIVE' ? 1 : 0),
        );
        if (phase === 'ACTIVE') {
          const turn = await database.client.conversationTurn.findUniqueOrThrow(
            {
              where: { id: recovered.turnId ?? '' },
            },
          );
          const plan = deferredAcknowledgementSchema.parse(
            turn.frozenReplyPlan,
          );
          expect(plan.text).toBe(defaultDeferredAcknowledgement);
          expect(outboundQueue.jobs.has(plan.messageId)).toBe(true);
          const envelope =
            await database.client.portfolioTurnEnvelope.findUniqueOrThrow({
              where: {
                clinicId_messageId: { clinicId, messageId: plan.messageId },
              },
              include: { obligations: true, message: true },
            });
          expect(envelope.turnId).toBe(recovered.turnId);
          expect(envelope.obligations).toHaveLength(0);
          expect(envelope.message.textBody).toBe(
            defaultDeferredAcknowledgement,
          );
        }
      } finally {
        await database.client.portfolioAutomationRuntime.delete({
          where: { clinicId },
        });
        await database.client.clinic.update({
          where: { id: clinicId },
          data: original,
        });
      }
    },
  );

  function signedPost(payload: object) {
    const rawBody = JSON.stringify(payload);
    const signature = `sha256=${createHmac(
      'sha256',
      process.env.META_APP_SECRET ?? '',
    )
      .update(rawBody)
      .digest('hex')}`;
    return request(app.getHttpServer())
      .post('/webhooks/whatsapp')
      .set('Content-Type', 'application/json')
      .set('X-Hub-Signature-256', signature)
      .send(rawBody);
  }

  async function processPatientInput(payload: object) {
    await signedPost(payload).expect(200);
    const parsedPayload = payload as {
      entry: { changes: { value: { messages: { id: string }[] } }[] }[];
    };
    const eventId = parsedPayload.entry[0]?.changes[0]?.value.messages[0]?.id;
    if (eventId === undefined) throw new Error('Expected an inbound event ID.');
    const event = await database.client.webhookEvent.findFirstOrThrow({
      where: { eventKey: eventId },
    });
    const job = queue.jobs.get(event.id);
    if (job === undefined) throw new Error('Expected a webhook job.');
    await processor.process(job);
    const inbound = await database.client.message.findFirstOrThrow({
      select: { conversationId: true },
      where: { clinicId, providerMessageId: eventId },
    });
    const outbound = await database.client.message.findFirstOrThrow({
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      where: {
        clinicId,
        conversationId: inbound.conversationId,
        direction: 'OUTBOUND',
      },
    });
    return outboundMessageContentSchema.parse(outbound.structuredPayloadJson);
  }
});

function inboundPayload(
  phoneId: string,
  eventId: string,
  text = 'Book appointment',
  from = '14155550100',
  timestamp = Math.floor(Date.now() / 1_000),
) {
  return {
    entry: [
      {
        changes: [
          {
            field: 'messages',
            value: {
              messages: [
                {
                  from,
                  id: eventId,
                  text: { body: text },
                  timestamp: timestamp.toString(),
                  type: 'text',
                },
              ],
              metadata: { phone_number_id: phoneId },
            },
          },
        ],
      },
    ],
    object: 'whatsapp_business_account',
  };
}

function inboundInteractivePayload(
  phoneId: string,
  eventId: string,
  replyType: 'button_reply' | 'list_reply',
  id: string,
  title: string,
  from = '14155550100',
) {
  return {
    entry: [
      {
        changes: [
          {
            field: 'messages',
            value: {
              messages: [
                {
                  from,
                  id: eventId,
                  interactive: {
                    [replyType]: { id, title },
                    type: replyType,
                  },
                  timestamp: Math.floor(Date.now() / 1_000).toString(),
                  type: 'interactive',
                },
              ],
              metadata: { phone_number_id: phoneId },
            },
          },
        ],
      },
    ],
    object: 'whatsapp_business_account',
  };
}

function listRows(
  content: ReturnType<typeof outboundMessageContentSchema.parse>,
) {
  if (content.type !== 'INTERACTIVE' || content.action.type !== 'LIST') {
    throw new Error('Expected an interactive list.');
  }
  return content.action.sections.flatMap((section) => section.rows);
}

function buttons(
  content: ReturnType<typeof outboundMessageContentSchema.parse>,
) {
  if (content.type !== 'INTERACTIVE' || content.action.type !== 'BUTTONS') {
    throw new Error('Expected interactive buttons.');
  }
  return content.action.buttons;
}

function statusPayload(
  phoneId: string,
  providerMessageId: string,
  status: 'delivered' | 'failed' | 'read' | 'sent',
  timestamp: string,
  error?: { code: number; title: string },
  clientCorrelationId?: string,
  recipientId = '14155550100',
) {
  return {
    entry: [
      {
        changes: [
          {
            field: 'messages',
            value: {
              metadata: { phone_number_id: phoneId },
              statuses: [
                {
                  ...(clientCorrelationId === undefined
                    ? {}
                    : { biz_opaque_callback_data: clientCorrelationId }),
                  ...(error === undefined ? {} : { errors: [error] }),
                  id: providerMessageId,
                  recipient_id: recipientId,
                  status,
                  timestamp,
                },
              ],
            },
          },
        ],
      },
    ],
    object: 'whatsapp_business_account',
  };
}
