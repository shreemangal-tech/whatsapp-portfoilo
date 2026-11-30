import { randomUUID } from 'node:crypto';

import type { INestApplication } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Test } from '@nestjs/testing';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

import {
  defaultBusinessAssistantText,
  requiredPlanFeatures,
} from '@clinic/contracts';

import { AppModule } from '../src/app.module.js';
import { BusinessCommerceService } from '../src/business-commerce/business-commerce.service.js';
import { configureApplication } from '../src/app.setup.js';
import { ConversationsService } from '../src/conversations/conversations.service.js';
import { DatabaseService } from '../src/database/database.service.js';
import { MailService } from '../src/mail/mail.service.js';
import { PortfolioHandoffEmailService } from '../src/portfolio/portfolio-handoff-email.service.js';
import { PortfolioTurnPlannerService } from '../src/portfolio/portfolio-turn-planner.service.js';
import { PortfolioIntentIndexerService } from '../src/portfolio/portfolio-intent-indexer.service.js';
import { PortfolioAssistantService } from '../src/portfolio/portfolio-assistant.service.js';
import { PortfolioOpenRouterService } from '../src/portfolio/portfolio-openrouter.service.js';
import { latestPortfolioInbound } from '../src/whatsapp/outbound/portfolio-latest-inbound.js';
import {
  finishPortfolioAiAttempt,
  reservePortfolioAiAttempt,
} from '../src/portfolio/portfolio-ai-budget.js';
import { CredentialCipher } from '../src/whatsapp/credentials/credential-cipher.js';
import { META_HTTP_CLIENT } from '../src/whatsapp/meta/meta-http-client.js';
import type {
  MetaHttpClient,
  MetaHttpGetRequest,
  MetaHttpRequest,
  MetaHttpResponse,
} from '../src/whatsapp/meta/meta-http-client.js';
import { META_PROVIDER_NAME } from '../src/whatsapp/meta/meta.constants.js';
import { OutboundMessageDispatcher } from '../src/whatsapp/outbound/outbound-message-dispatcher.service.js';
import {
  OUTBOUND_MESSAGE_QUEUE,
  type OutboundMessageJobData,
  type OutboundMessageQueue,
} from '../src/whatsapp/outbound/outbound-message-queue.js';
import { OutboundMessageProcessor } from '../src/whatsapp/outbound/outbound-message-processor.service.js';
import { OutboundMessageService } from '../src/whatsapp/outbound/outbound-message.service.js';
import { WebhookEventProcessor } from '../src/whatsapp/processing/webhook-event-processor.service.js';

if (process.env.DATABASE_URL === undefined) {
  throw new Error('DATABASE_URL is required for outbound integration tests.');
}
process.env.AUTH_SECRET = 'test-only-auth-secret-at-least-32-characters';
process.env.TOKEN_ENCRYPTION_KEY = Buffer.alloc(32, 13).toString('base64url');
process.env.TOKEN_ENCRYPTION_KEY_VERSION = '1';

class RecordingOutboundQueue implements OutboundMessageQueue {
  available = true;
  readonly enqueueCounts = new Map<string, number>();
  readonly jobs = new Map<string, OutboundMessageJobData>();

  enqueue(data: OutboundMessageJobData): Promise<void> {
    if (!this.available) return Promise.reject(new Error('Redis unavailable'));
    this.enqueueCounts.set(
      data.messageId,
      (this.enqueueCounts.get(data.messageId) ?? 0) + 1,
    );
    this.jobs.set(data.messageId, data);
    return Promise.resolve();
  }
}

class RecordingMetaHttpClient implements MetaHttpClient {
  readonly requests: MetaHttpRequest[] = [];
  responses: (Error | MetaHttpResponse)[] = [];
  private deferredResponse:
    | {
        promise: Promise<MetaHttpResponse>;
        reject: (error: Error) => void;
        resolve: (response: MetaHttpResponse) => void;
      }
    | undefined;

  deferNextResponse(): {
    reject: (error: Error) => void;
    resolve: (response: MetaHttpResponse) => void;
  } {
    let rejectResponse: ((error: Error) => void) | undefined;
    let resolveResponse: ((response: MetaHttpResponse) => void) | undefined;
    const promise = new Promise<MetaHttpResponse>((resolve, reject) => {
      rejectResponse = reject;
      resolveResponse = resolve;
    });
    if (rejectResponse === undefined || resolveResponse === undefined)
      throw new Error('Deferred response failed.');
    this.deferredResponse = {
      promise,
      reject: rejectResponse,
      resolve: resolveResponse,
    };
    return { reject: rejectResponse, resolve: resolveResponse };
  }

  get(_input: MetaHttpGetRequest): Promise<MetaHttpResponse> {
    return Promise.reject(new Error('Unexpected Meta GET request.'));
  }

  post(input: MetaHttpRequest): Promise<MetaHttpResponse> {
    this.requests.push(input);
    if (this.deferredResponse !== undefined) {
      const deferred = this.deferredResponse;
      this.deferredResponse = undefined;
      return deferred.promise;
    }
    const response = this.responses.shift();
    if (response instanceof Error) return Promise.reject(response);
    return Promise.resolve(
      response ?? {
        body: {
          contacts: [{ wa_id: '14155550100' }],
          messages: [{ id: `wamid.sent.${randomUUID()}` }],
        },
        headers: {},
        status: 200,
      },
    );
  }
}

describe('outbound WhatsApp persistence and dispatch', () => {
  let app: INestApplication;
  let database: DatabaseService;
  let service: OutboundMessageService;
  let processor: OutboundMessageProcessor;
  let dispatcher: OutboundMessageDispatcher;
  let webhookProcessor: WebhookEventProcessor;
  let queue: RecordingOutboundQueue;
  let http: RecordingMetaHttpClient;
  let clinicId: string;
  let otherClinicId: string;
  let platformOwnerId: string;
  let conversationId: string;
  let connectionId: string;
  let appointmentId: string;

  beforeAll(async () => {
    queue = new RecordingOutboundQueue();
    http = new RecordingMetaHttpClient();
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(OUTBOUND_MESSAGE_QUEUE)
      .useValue(queue)
      .overrideProvider(META_HTTP_CLIENT)
      .useValue(http)
      .compile();
    app = moduleRef.createNestApplication();
    configureApplication(app);
    await app.init();
    database = app.get(DatabaseService);
    service = app.get(OutboundMessageService);
    processor = app.get(OutboundMessageProcessor);
    dispatcher = app.get(OutboundMessageDispatcher);
    webhookProcessor = app.get(WebhookEventProcessor);
    const clinic = await database.client.clinic.create({
      data: {
        currency: 'USD',
        entitlementMode: 'LEGACY_FULL_ACCESS',
        name: 'Outbound Integration Clinic',
        slug: `outbound-${randomUUID()}`,
        timezone: 'America/Los_Angeles',
      },
    });
    const otherClinic = await database.client.clinic.create({
      data: {
        currency: 'USD',
        entitlementMode: 'LEGACY_FULL_ACCESS',
        name: 'Other Outbound Clinic',
        slug: `outbound-other-${randomUUID()}`,
        timezone: 'America/New_York',
      },
    });
    clinicId = clinic.id;
    otherClinicId = otherClinic.id;
    const platformOwner = await database.client.user.create({
      data: {
        email: `outbound-platform-${randomUUID()}@example.test`,
        name: 'Outbound Platform Owner',
        passwordHash: 'test-only-unused-password-hash',
        platformRole: 'PLATFORM_OWNER',
      },
    });
    platformOwnerId = platformOwner.id;
    const patient = await database.client.patient.create({
      data: { clinicId, whatsappE164: '+14155550100' },
    });
    const conversation = await database.client.conversation.create({
      data: {
        clinicId,
        lastInboundAt: new Date(),
        lastMessageAt: new Date(),
        patientId: patient.id,
        whatsappPhoneNumberId: '800000000001',
      },
    });
    conversationId = conversation.id;
    const doctor = await database.client.doctor.create({
      data: {
        clinicId,
        consultationFeeMinor: 10_000,
        currency: 'USD',
        defaultSlotDurationMinutes: 30,
        name: 'Outbound Integration Doctor',
      },
    });
    const appointment = await database.client.appointment.create({
      data: {
        bookingReference: `OUT-${randomUUID()}`,
        clinicId,
        currency: 'USD',
        doctorId: doctor.id,
        endAt: new Date(Date.now() + 25 * 60 * 60_000),
        feeMinor: 10_000,
        patientId: patient.id,
        source: 'ADMIN',
        startAt: new Date(Date.now() + 24 * 60 * 60_000),
        status: 'CONFIRMED',
        timezone: 'America/Los_Angeles',
      },
    });
    appointmentId = appointment.id;
    const cipher = app.get(CredentialCipher);
    const accessToken = cipher.encrypt('outbound-provider-access-token');
    const verifyToken = cipher.encrypt('outbound-provider-verify-token');
    const connection = await database.client.whatsAppConnection.create({
      data: {
        accessTokenCiphertext: accessToken.ciphertext,
        clinicId,
        connectionStatus: 'CONNECTED',
        displayPhoneNumber: '+14155550100',
        phoneNumberId: '800000000001',
        provider: META_PROVIDER_NAME,
        tokenKeyVersion: accessToken.keyVersion,
        verifyTokenCiphertext: verifyToken.ciphertext,
        verifyTokenHash: cipher.hashLookup('outbound-provider-verify-token'),
        wabaId: 'outbound-waba',
      },
    });
    connectionId = connection.id;
  });

  afterAll(async () => {
    await database.client.webhookEvent.deleteMany({ where: { clinicId } });
    await database.client.appointment.deleteMany({ where: { clinicId } });
    await database.client.whatsAppConnection.deleteMany({
      where: { id: connectionId },
    });
    await database.client.user.delete({ where: { id: platformOwnerId } });
    await database.client.clinic.deleteMany({
      where: { id: { in: [clinicId, otherClinicId] } },
    });
    await app.close();
  });

  it('rechecks the 24-hour window after queueing and prevents a late provider send', async () => {
    const queued = await service.queueMessage({
      clinicId,
      content: { text: 'Queued before the window ended', type: 'TEXT' },
      conversationId,
      senderType: 'SYSTEM',
    });
    const job = queue.jobs.get(queued.id);
    if (!job) throw new Error('Expected a queued message.');
    const previous = await database.client.conversation.findUniqueOrThrow({
      where: { id: conversationId },
      select: { lastInboundAt: true },
    });
    const requestCount = http.requests.length;
    await database.client.conversation.update({
      where: { id: conversationId },
      data: { lastInboundAt: new Date(Date.now() - 25 * 60 * 60_000) },
    });
    try {
      await expect(processor.process(job)).rejects.toThrow(
        'MESSAGING_WINDOW_CLOSED',
      );
      expect(http.requests).toHaveLength(requestCount);
      await expect(
        database.client.message.findUniqueOrThrow({ where: { id: queued.id } }),
      ).resolves.toMatchObject({
        status: 'FAILED',
        failureCode: 'MESSAGING_WINDOW_CLOSED',
      });
    } finally {
      await database.client.conversation.update({
        where: { id: conversationId },
        data: { lastInboundAt: previous.lastInboundAt },
      });
    }
  });

  it('refuses to claim a queued notice for a cancelled business meeting', async () => {
    const startsAt = new Date(Date.now() + 3_600_000);
    const endsAt = new Date(startsAt.getTime() + 1_800_000);
    const calendar = await database.client.portfolioCalendar.create({
      data: { clinicId, timezone: 'UTC', mode: 'INSTANT', policyJson: {} },
    });
    try {
      const meeting = await database.client.portfolioMeeting.create({
        data: {
          clinicId,
          calendarId: calendar.id,
          meetingTypeId: randomUUID(),
          customerName: 'Fixture Customer',
          customerPhone: '+14155550100',
          startsAt,
          endsAt,
          reservedStartsAt: startsAt,
          reservedEndsAt: endsAt,
          status: 'CANCELLED',
          idempotencyKey: randomUUID(),
        },
      });
      const queued = await service.queueMessage({
        clinicId,
        conversationId,
        senderType: 'SYSTEM',
        content: { type: 'TEXT', text: 'Reminder for a cancelled booking' },
      });
      const job = queue.jobs.get(queued.id);
      if (!job) throw new Error('Expected a queued message.');
      await database.client.portfolioMeetingNotice.create({
        data: {
          clinicId,
          meetingId: meeting.id,
          kind: 'HOUR_BEFORE',
          status: 'QUEUED',
          messageId: queued.id,
          scheduledFor: new Date(),
          nextAttemptAt: new Date(),
        },
      });

      const requestCount = http.requests.length;
      await processor.process(job);
      expect(http.requests).toHaveLength(requestCount);
      await expect(
        database.client.message.findUniqueOrThrow({ where: { id: queued.id } }),
      ).resolves.toMatchObject({
        status: 'FAILED',
        failureCode: 'BUSINESS_MEETING_CHANGED',
      });
    } finally {
      await database.client.portfolioCalendar.delete({
        where: { id: calendar.id },
      });
    }
  });

  it('allows a platform owner to send for an explicitly selected clinic without a membership row', async () => {
    const queued = await service.queueMessage({
      clinicId,
      content: {
        languageCode: 'en_US',
        templateName: 'clinic_patient_follow_up_v1',
        type: 'TEMPLATE',
      },
      conversationId,
      senderType: 'USER',
      sentByUserId: platformOwnerId,
    });

    expect(
      await database.client.message.findUniqueOrThrow({
        where: { id: queued.id },
      }),
    ).toMatchObject({
      clinicId,
      conversationId,
      messageType: 'TEMPLATE',
      senderType: 'USER',
      sentByUserId: platformOwnerId,
      status: 'QUEUED',
    });
  });

  it('blocks unattended bot delivery without an entitlement while preserving manual staff delivery', async () => {
    await database.client.clinic.update({
      data: { entitlementMode: 'RESTRICTED' },
      where: { id: clinicId },
    });
    try {
      const bot = await service.queueMessage({
        clinicId,
        content: { text: 'Automated plan-gated reply', type: 'TEXT' },
        conversationId,
        senderType: 'BOT',
      });
      const botJob = queue.jobs.get(bot.id);
      if (botJob === undefined) throw new Error('Expected a bot job.');
      await expect(processor.process(botJob)).rejects.toThrow(
        'PLAN_FEATURE_NOT_AVAILABLE',
      );
      await expect(
        database.client.message.findUniqueOrThrow({ where: { id: bot.id } }),
      ).resolves.toMatchObject({
        failureCode: 'PLAN_FEATURE_NOT_AVAILABLE',
        outboundSendState: 'REJECTED',
        status: 'FAILED',
      });

      const manual = await service.queueMessage({
        clinicId,
        content: { text: 'Manual patient-safe reply', type: 'TEXT' },
        conversationId,
        senderType: 'USER',
        sentByUserId: platformOwnerId,
      });
      const manualJob = queue.jobs.get(manual.id);
      if (manualJob === undefined) throw new Error('Expected a manual job.');
      await processor.process(manualJob);
      await expect(
        database.client.message.findUniqueOrThrow({ where: { id: manual.id } }),
      ).resolves.toMatchObject({ status: 'SENT' });
    } finally {
      await database.client.clinic.update({
        data: { entitlementMode: 'LEGACY_FULL_ACCESS' },
        where: { id: clinicId },
      });
    }
  });

  it('uses the reminders entitlement for reminder messages instead of requiring automation', async () => {
    const plan = await database.client.plan.create({
      data: {
        code: `REMINDER_ONLY_${randomUUID().replaceAll('-', '_')}`,
        currency: 'USD',
        doctorLimit: 1,
        features: {
          create: requiredPlanFeatures(['whatsapp', 'reminders']).map(
            (featureKey) => ({ featureKey }),
          ),
        },
        name: 'Reminder-only worker test',
        priceMinor: 1_000,
        receptionistLimit: 1,
      },
    });
    try {
      await database.client.clinicSubscription.create({
        data: {
          agreedPriceMinor: plan.priceMinor,
          clinicId,
          currency: plan.currency,
          endsAt: new Date(Date.now() + 86_400_000),
          planId: plan.id,
          startsAt: new Date(Date.now() - 1_000),
        },
      });
      const message = await service.queueMessage({
        clinicId,
        content: { text: 'Plan-gated appointment reminder', type: 'TEXT' },
        conversationId,
        senderType: 'BOT',
      });
      const reminder = await database.client.reminderRecord.create({
        data: {
          appointmentId,
          clinicId,
          messageId: message.id,
          reminderType: 'WORKER_PLAN_TEST',
          scheduledFor: new Date(),
        },
      });
      const job = queue.jobs.get(message.id);
      if (job === undefined) throw new Error('Expected a reminder job.');
      await processor.process(job);
      await expect(
        database.client.reminderRecord.findUniqueOrThrow({
          where: { id: reminder.id },
        }),
      ).resolves.toMatchObject({ status: 'SENT' });
    } finally {
      await database.client.clinicSubscription.deleteMany({
        where: { clinicId, planId: plan.id },
      });
      await database.client.plan.delete({ where: { id: plan.id } });
    }
  });

  it('persists QUEUED before dispatch and stores the provider ID once', async () => {
    const queued = await service.queueMessage({
      clinicId,
      content: { text: 'Your appointment is confirmed.', type: 'TEXT' },
      conversationId,
      senderType: 'BOT',
    });
    expect(queued.status).toBe('QUEUED');
    const before = await database.client.message.findUniqueOrThrow({
      where: { id: queued.id },
    });
    expect(before).toMatchObject({
      clinicId,
      direction: 'OUTBOUND',
      providerMessageId: null,
      status: 'QUEUED',
    });
    const job = queue.jobs.get(queued.id);
    expect(job).toEqual({
      clinicId,
      messageId: queued.id,
      whatsappConnectionId: connectionId,
    });
    if (job === undefined) throw new Error('Expected an outbound job.');
    const requestCount = http.requests.length;
    await processor.process(job);
    await processor.process(job);

    const sent = await database.client.message.findUniqueOrThrow({
      where: { id: queued.id },
    });
    expect(sent.failureCode).toBeNull();
    expect(sent.providerMessageId).toMatch(/^wamid\.sent\./);
    expect(sent.status).toBe('SENT');
    expect(sent.outboundSendState).toBe('ACKNOWLEDGED');
    expect(sent.providerPayloadJson).toEqual({ recipientId: '14155550100' });
    expect(http.requests).toHaveLength(requestCount + 1);
    expect(http.requests.at(-1)?.accessToken).toBe(
      'outbound-provider-access-token',
    );
    expect(http.requests.at(-1)?.url).toContain('/v23.0/800000000001/messages');
    expect(http.requests.at(-1)?.body).toMatchObject({
      biz_opaque_callback_data: queued.id,
    });
  });

  it.each(['SENT', 'DELIVERED', 'READ', 'FAILED'] as const)(
    'does not regress an early %s callback when the send response is persisted',
    async (callbackStatus) => {
      await database.client.conversation.update({
        data: { lastInboundAt: new Date() },
        where: { id: conversationId },
      });
      const queued = await service.queueMessage({
        clinicId,
        content: { text: `Early ${callbackStatus} callback`, type: 'TEXT' },
        conversationId,
        senderType: 'BOT',
      });
      const job = queue.jobs.get(queued.id);
      if (job === undefined) throw new Error('Expected an outbound job.');
      const providerMessageId = `wamid.early.${callbackStatus.toLowerCase()}.${randomUUID()}`;
      const { resolve: resolveSend } = http.deferNextResponse();
      const sendPromise = processor.process(job);
      await expect
        .poll(() => http.requests.at(-1)?.body)
        .toMatchObject({
          biz_opaque_callback_data: queued.id,
        });

      const occurredAt = new Date().toISOString();
      const providerEventId = `${providerMessageId}:${callbackStatus}:${occurredAt}`;
      const webhook = await database.client.webhookEvent.create({
        data: {
          clinicId,
          eventKey: providerEventId,
          payloadHash: randomUUID().replaceAll('-', ''),
          payloadJson: {
            clientCorrelationId: queued.id,
            ...(callbackStatus === 'FAILED'
              ? {
                  failure: {
                    code: '131026',
                    message: 'Provider delivery failed.',
                  },
                }
              : {}),
            occurredAt,
            phoneNumberId: '800000000001',
            providerEventId,
            providerMessageId,
            recipientE164: '+14155550100',
            status: callbackStatus,
            type: 'MESSAGE_STATUS',
          },
          provider: META_PROVIDER_NAME,
          whatsappConnectionId: connectionId,
        },
      });
      await webhookProcessor.process({
        clinicId,
        webhookEventId: webhook.id,
        whatsappConnectionId: connectionId,
      });
      resolveSend({
        body: {
          contacts: [{ wa_id: '14155550100' }],
          messages: [{ id: providerMessageId }],
        },
        headers: {},
        status: 200,
      });
      await sendPromise;

      const stored = await database.client.message.findUniqueOrThrow({
        where: { id: queued.id },
      });
      expect(stored).toMatchObject({
        outboundSendState: 'ACKNOWLEDGED',
        providerMessageId,
        status: callbackStatus,
      });
      if (callbackStatus === 'FAILED') {
        expect(stored).toMatchObject({
          failureCode: '131026',
          failureMessage: 'Provider delivery failed.',
        });
      } else {
        expect(stored.failureCode).toBeNull();
        expect(stored.failureMessage).toBeNull();
      }
    },
  );

  it.each(['SENT', 'DELIVERED', 'READ', 'FAILED'] as const)(
    'preserves an early %s callback when the original request later has an unknown outcome',
    async (callbackStatus) => {
      const oldConversationTime = new Date('2020-01-01T00:00:00.000Z');
      await database.client.conversation.update({
        data: {
          lastInboundAt: new Date(),
          lastMessageAt: oldConversationTime,
          lastOutboundAt: oldConversationTime,
        },
        where: { id: conversationId },
      });
      const queued = await service.queueMessage({
        clinicId,
        content: {
          text: `Early ${callbackStatus} before timeout`,
          type: 'TEXT',
        },
        conversationId,
        senderType: 'BOT',
      });
      const reminder = await database.client.reminderRecord.create({
        data: {
          appointmentId,
          clinicId,
          messageId: queued.id,
          reminderType: `RACE_${callbackStatus}_${randomUUID()}`,
          scheduledFor: new Date(),
        },
      });
      const job = queue.jobs.get(queued.id);
      if (job === undefined) throw new Error('Expected an outbound job.');
      const providerMessageId = `wamid.timeout.${callbackStatus.toLowerCase()}.${randomUUID()}`;
      const requestCount = http.requests.length;
      const { reject: rejectSend } = http.deferNextResponse();
      const sendPromise = processor.process(job);
      await expect.poll(() => http.requests.length).toBe(requestCount + 1);

      const occurredAt = new Date();
      const providerEventId = `${providerMessageId}:${callbackStatus}:${occurredAt.toISOString()}`;
      const webhook = await database.client.webhookEvent.create({
        data: {
          clinicId,
          eventKey: providerEventId,
          payloadHash: randomUUID().replaceAll('-', ''),
          payloadJson: {
            clientCorrelationId: queued.id,
            ...(callbackStatus === 'FAILED'
              ? {
                  failure: {
                    code: '131026',
                    message: 'Callback failure must survive the timeout.',
                  },
                }
              : {}),
            occurredAt: occurredAt.toISOString(),
            phoneNumberId: '800000000001',
            providerEventId,
            providerMessageId,
            recipientE164: '+14155550100',
            status: callbackStatus,
            type: 'MESSAGE_STATUS',
          },
          provider: META_PROVIDER_NAME,
          whatsappConnectionId: connectionId,
        },
      });
      await webhookProcessor.process({
        clinicId,
        webhookEventId: webhook.id,
        whatsappConnectionId: connectionId,
      });
      rejectSend(new Error('request timed out after Meta accepted it'));
      await expect(sendPromise).resolves.toBeUndefined();

      const stored = await database.client.message.findUniqueOrThrow({
        where: { id: queued.id },
      });
      expect(stored).toMatchObject({
        outboundSendState: 'ACKNOWLEDGED',
        providerMessageId,
        status: callbackStatus,
      });
      if (callbackStatus === 'FAILED') {
        expect(stored).toMatchObject({
          failureCode: '131026',
          failureMessage: 'Callback failure must survive the timeout.',
        });
      } else {
        expect(stored.failureCode).toBeNull();
        expect(stored.failureMessage).toBeNull();
      }
      expect(
        await database.client.reminderRecord.findUniqueOrThrow({
          where: { id: reminder.id },
        }),
      ).toMatchObject(
        callbackStatus === 'FAILED'
          ? { lastError: '131026', status: 'FAILED' }
          : { lastError: null, providerMessageId, status: 'SENT' },
      );
      const conversation = await database.client.conversation.findUniqueOrThrow(
        {
          where: { id: conversationId },
        },
      );
      expect(conversation.lastMessageAt?.toISOString()).toBe(
        occurredAt.toISOString(),
      );
      expect(conversation.lastOutboundAt?.toISOString()).toBe(
        occurredAt.toISOString(),
      );

      await processor.process(job);
      expect(http.requests).toHaveLength(requestCount + 1);
    },
  );

  it('does not let a simultaneous duplicate worker disturb an active send', async () => {
    await database.client.conversation.update({
      data: { lastInboundAt: new Date() },
      where: { id: conversationId },
    });
    const queued = await service.queueMessage({
      clinicId,
      content: { text: 'One active worker owns this send', type: 'TEXT' },
      conversationId,
      senderType: 'BOT',
    });
    const job = queue.jobs.get(queued.id);
    if (job === undefined) throw new Error('Expected an outbound job.');
    const requestCount = http.requests.length;
    const { resolve: resolveSend } = http.deferNextResponse();
    const owner = processor.process(job);
    await expect.poll(() => http.requests.length).toBe(requestCount + 1);

    await expect(processor.process(job)).rejects.toThrow(
      'OUTBOUND_SEND_IN_PROGRESS',
    );
    expect(
      await database.client.message.findUniqueOrThrow({
        where: { id: queued.id },
      }),
    ).toMatchObject({
      failureCode: null,
      outboundSendAttempts: 1,
      outboundSendState: 'SENDING',
      providerMessageId: null,
      status: 'QUEUED',
    });
    expect(http.requests).toHaveLength(requestCount + 1);

    resolveSend({
      body: {
        contacts: [{ wa_id: '14155550100' }],
        messages: [{ id: `wamid.owner.${randomUUID()}` }],
      },
      headers: {},
      status: 200,
    });
    await owner;
    await processor.process(job);
    expect(http.requests).toHaveLength(requestCount + 1);
  });

  it('marks only a stale unresolved SENDING claim as uncertain', async () => {
    const queued = await service.queueMessage({
      clinicId,
      content: { text: 'Stale claimed send', type: 'TEXT' },
      conversationId,
      senderType: 'BOT',
    });
    const job = queue.jobs.get(queued.id);
    if (job === undefined) throw new Error('Expected an outbound job.');
    await database.client.message.update({
      data: {
        outboundSendStartedAt: new Date(Date.now() - 2 * 60_000),
        outboundSendState: 'SENDING',
      },
      where: { id: queued.id },
    });
    const requestCount = http.requests.length;

    await expect(processor.process(job)).rejects.toThrow(
      'OUTBOUND_DELIVERY_UNCERTAIN',
    );
    expect(
      await database.client.message.findUniqueOrThrow({
        where: { id: queued.id },
      }),
    ).toMatchObject({
      failureCode: 'OUTBOUND_DELIVERY_UNCERTAIN',
      outboundSendAttempts: 0,
      outboundSendState: 'UNCERTAIN',
      providerMessageId: null,
      status: 'QUEUED',
    });
    expect(http.requests).toHaveLength(requestCount);
  });

  it('recovers a lost queue job for a stale send without repeating provider delivery', async () => {
    await database.client.conversation.update({
      data: { lastInboundAt: new Date() },
      where: { id: conversationId },
    });
    const queued = await service.queueMessage({
      clinicId,
      content: {
        text: 'Worker disappeared after claiming this send',
        type: 'TEXT',
      },
      conversationId,
      senderType: 'BOT',
    });
    await database.client.message.update({
      data: {
        outboundSendStartedAt: new Date(Date.now() - 2 * 60_000),
        outboundSendState: 'SENDING',
      },
      where: { id: queued.id },
    });
    queue.jobs.delete(queued.id);
    const requestCount = http.requests.length;

    await dispatcher.reconcile();
    await dispatcher.reconcile();
    expect(
      await database.client.message.findUniqueOrThrow({
        where: { id: queued.id },
      }),
    ).toMatchObject({
      outboundSendState: 'UNCERTAIN',
      failureCode: 'OUTBOUND_DELIVERY_UNCERTAIN',
      providerMessageId: null,
    });
    expect(queue.jobs.has(queued.id)).toBe(false);
    expect(http.requests).toHaveLength(requestCount);
    // A delayed provider receipt can still resolve the original attempt.
    // Duplicate processing and a late error must never regress delivery.
    const providerMessageId = `wamid.stranded.${randomUUID()}`;
    for (const status of ['DELIVERED', 'READ', 'FAILED'] as const) {
      const occurredAt = new Date().toISOString();
      const providerEventId = `${providerMessageId}:${status}:${occurredAt}`;
      const receipt = await database.client.webhookEvent.create({
        data: {
          clinicId,
          eventKey: providerEventId,
          payloadHash: randomUUID().replaceAll('-', ''),
          payloadJson: {
            clientCorrelationId: queued.id,
            occurredAt,
            phoneNumberId: '800000000001',
            providerEventId,
            providerMessageId,
            recipientE164: '+14155550100',
            status,
            type: 'MESSAGE_STATUS',
            ...(status === 'FAILED' ? { failure: { code: '131026' } } : {}),
          },
          provider: META_PROVIDER_NAME,
          whatsappConnectionId: connectionId,
        },
      });
      const receiptJob = {
        clinicId,
        webhookEventId: receipt.id,
        whatsappConnectionId: connectionId,
      };
      await webhookProcessor.process(receiptJob);
      await webhookProcessor.process(receiptJob);
    }
    await dispatcher.reconcile();
    expect(
      await database.client.message.findUniqueOrThrow({
        where: { id: queued.id },
      }),
    ).toMatchObject({
      outboundSendState: 'ACKNOWLEDGED',
      status: 'READ',
      providerMessageId,
      failureCode: null,
    });
    expect(queue.jobs.has(queued.id)).toBe(false);
    expect(http.requests).toHaveLength(requestCount);
  });

  it('fences a slow preparation after recovery revokes its send claim', async () => {
    const queued = await service.queueMessage({
      clinicId,
      content: { type: 'TEXT', text: 'Fixture draft' },
      conversationId,
      senderType: 'BOT',
      portfolioAiSource: 'fixture-source',
    });
    const job = queue.jobs.get(queued.id);
    if (!job) throw new Error('Expected an outbound job');
    const prepare = vi
      .spyOn(app.get(PortfolioOpenRouterService), 'prepare')
      .mockImplementationOnce(async () => {
        await database.client.message.update({
          where: { id: queued.id },
          data: { outboundSendStartedAt: new Date(Date.now() - 2 * 60_000) },
        });
        await dispatcher.reconcile();
        return {
          handedOff: false,
          content: { type: 'TEXT', text: 'Fixture verified reply' },
        };
      });
    const requestCount = http.requests.length;
    try {
      await processor.process(job);
      expect(http.requests).toHaveLength(requestCount);
      expect(
        await database.client.message.findUniqueOrThrow({
          where: { id: queued.id },
        }),
      ).toMatchObject({
        outboundSendState: 'UNCERTAIN',
        failureCode: 'OUTBOUND_DELIVERY_UNCERTAIN',
        providerMessageId: null,
      });
    } finally {
      prepare.mockRestore();
    }
  });

  it('releases a known pre-send database failure for safe retry', async () => {
    const queued = await service.queueMessage({
      clinicId,
      content: {
        type: 'TEXT',
        text: 'Retry after a pre-send database failure',
      },
      conversationId,
      senderType: 'BOT',
    });
    const job = queue.jobs.get(queued.id);
    if (!job) throw new Error('Expected an outbound job');
    const requestCount = http.requests.length;
    const update = vi
      .spyOn(database.client.message, 'updateMany')
      .mockRejectedValueOnce(
        new Error('Synthetic pre-send database disconnect'),
      );
    try {
      await expect(processor.process(job)).rejects.toThrow(
        'Synthetic pre-send database disconnect',
      );
    } finally {
      update.mockRestore();
    }
    expect(http.requests).toHaveLength(requestCount);
    expect(
      await database.client.message.findUniqueOrThrow({
        where: { id: queued.id },
      }),
    ).toMatchObject({
      outboundSendState: 'NOT_STARTED',
      outboundSendAttempts: 1,
      providerMessageId: null,
    });
    await processor.process(job);
    await processor.process(job);
    expect(http.requests).toHaveLength(requestCount + 1);
  });

  it('rechecks owner takeover at the final provider-send boundary', async () => {
    const queued = await service.queueMessage({
      clinicId,
      content: { type: 'TEXT', text: 'Fixture draft before owner takeover' },
      conversationId,
      senderType: 'BOT',
      portfolioAiSource: 'fixture-source',
    });
    const job = queue.jobs.get(queued.id);
    if (!job) throw new Error('Expected an outbound job');
    const prepare = vi
      .spyOn(app.get(PortfolioOpenRouterService), 'prepare')
      .mockImplementationOnce(async () => {
        await database.client.conversation.update({
          where: { id: conversationId },
          data: { mode: 'HUMAN', automationRevision: { increment: 1 } },
        });
        return {
          handedOff: false,
          content: { type: 'TEXT', text: 'Fixture verified reply' },
        };
      });
    const requestCount = http.requests.length;
    try {
      await processor.process(job);
      expect(http.requests).toHaveLength(requestCount);
      expect(
        await database.client.message.findUniqueOrThrow({
          where: { id: queued.id },
        }),
      ).toMatchObject({
        status: 'FAILED',
        failureCode: 'BUSINESS_AI_REPLY_SUPERSEDED',
        providerMessageId: null,
      });
    } finally {
      prepare.mockRestore();
      await database.client.conversation.update({
        where: { id: conversationId },
        data: { mode: 'BOT', automationRevision: { increment: 1 } },
      });
    }
  });

  it('does not blindly resend after an uncertain provider outcome', async () => {
    await database.client.conversation.update({
      data: { lastInboundAt: new Date() },
      where: { id: conversationId },
    });
    const queued = await service.queueMessage({
      clinicId,
      content: { text: 'Uncertain delivery', type: 'TEXT' },
      conversationId,
      senderType: 'BOT',
    });
    http.responses.push(new Error('connection reset after request write'));
    const job = queue.jobs.get(queued.id);
    if (job === undefined) throw new Error('Expected an uncertain-send job.');
    const requestCount = http.requests.length;

    await expect(processor.process(job)).rejects.toThrow(
      'OUTBOUND_DELIVERY_UNCERTAIN',
    );
    expect(
      await database.client.message.findUniqueOrThrow({
        where: { id: queued.id },
      }),
    ).toMatchObject({
      failureCode: 'OUTBOUND_DELIVERY_UNCERTAIN',
      outboundSendAttempts: 1,
      outboundSendState: 'UNCERTAIN',
      providerMessageId: null,
      status: 'QUEUED',
    });

    await expect(processor.process(job)).rejects.toThrow(
      'OUTBOUND_DELIVERY_UNCERTAIN',
    );
    expect(http.requests).toHaveLength(requestCount + 1);
  });

  it('rejects cross-clinic conversations before creating a message', async () => {
    const before = await database.client.message.count({ where: { clinicId } });
    await expect(
      service.queueMessage({
        clinicId: otherClinicId,
        content: { text: 'Cross tenant', type: 'TEXT' },
        conversationId,
        senderType: 'BOT',
      }),
    ).rejects.toMatchObject({ code: 'CONVERSATION_NOT_FOUND' });
    expect(await database.client.message.count({ where: { clinicId } })).toBe(
      before,
    );
  });

  it('requires templates outside the service window', async () => {
    await database.client.conversation.update({
      data: { lastInboundAt: new Date(Date.now() - 25 * 60 * 60 * 1_000) },
      where: { id: conversationId },
    });
    await expect(
      service.queueMessage({
        clinicId,
        content: { text: 'Free-form outside window', type: 'TEXT' },
        conversationId,
        senderType: 'SYSTEM',
      }),
    ).rejects.toMatchObject({ code: 'MESSAGING_WINDOW_CLOSED' });
    const template = await service.queueMessage({
      clinicId,
      content: {
        languageCode: 'en_US',
        templateName: 'appointment_reminder',
        type: 'TEMPLATE',
      },
      conversationId,
      senderType: 'SYSTEM',
    });
    expect(template.status).toBe('QUEUED');
  });

  it('keeps queue outages pending, recovers automatically, and sends once', async () => {
    await database.client.conversation.update({
      data: { lastInboundAt: new Date() },
      where: { id: conversationId },
    });
    queue.available = false;
    const queued = await service.queueMessage({
      clinicId,
      content: { text: 'Queue failure', type: 'TEXT' },
      conversationId,
      senderType: 'BOT',
    });
    expect(queued.status).toBe('QUEUED');
    const queueFailure = await database.client.message.findFirstOrThrow({
      orderBy: { createdAt: 'desc' },
      where: { clinicId, textBody: 'Queue failure' },
    });
    expect(queueFailure).toMatchObject({
      failureCode: 'OUTBOUND_QUEUE_UNAVAILABLE',
      outboundSendState: 'NOT_STARTED',
      status: 'QUEUED',
    });

    queue.available = true;
    await dispatcher.reconcile();
    await dispatcher.reconcile();
    const recoveredJob = queue.jobs.get(queueFailure.id);
    if (recoveredJob === undefined) throw new Error('Expected recovered job.');
    expect(queue.enqueueCounts.get(queueFailure.id)).toBe(2);
    await processor.process(recoveredJob);
    await processor.process(recoveredJob);
    expect(
      http.requests.filter(({ body }) =>
        JSON.stringify(body).includes('Queue failure'),
      ),
    ).toHaveLength(1);
    expect(
      await database.client.message.findUniqueOrThrow({
        where: { id: queueFailure.id },
      }),
    ).toMatchObject({
      failureCode: null,
      outboundSendState: 'ACKNOWLEDGED',
      status: 'SENT',
    });

    const providerFailure = await service.queueMessage({
      clinicId,
      content: { text: 'Provider failure', type: 'TEXT' },
      conversationId,
      senderType: 'BOT',
    });
    http.responses.push({
      body: { error: { code: 190 } },
      headers: {},
      status: 401,
    });
    const job = queue.jobs.get(providerFailure.id);
    if (job === undefined) throw new Error('Expected a provider-failure job.');
    await expect(processor.process(job)).rejects.toThrow(
      'PROVIDER_AUTHENTICATION_FAILED',
    );
    expect(
      await database.client.message.findUniqueOrThrow({
        where: { id: providerFailure.id },
      }),
    ).toMatchObject({
      failureCode: 'PROVIDER_AUTHENTICATION_FAILED',
      status: 'FAILED',
    });
  });

  it('marks exhausted retryable failures as FAILED with a stable reason', async () => {
    await database.client.whatsAppConnection.update({
      data: { connectionStatus: 'CONNECTED', credentialsStatus: 'VALIDATED' },
      where: { id: connectionId },
    });
    await database.client.conversation.update({
      data: { lastInboundAt: new Date() },
      where: { id: conversationId },
    });
    const retryableFailure = await service.queueMessage({
      clinicId,
      content: { text: 'Retry until exhausted', type: 'TEXT' },
      conversationId,
      senderType: 'BOT',
    });
    http.responses.push({
      body: { error: { code: 2 } },
      headers: {},
      status: 500,
    });
    const job = queue.jobs.get(retryableFailure.id);
    if (job === undefined) throw new Error('Expected a retryable-failure job.');

    await expect(processor.process(job)).rejects.toThrow();
    expect(
      await database.client.message.findUniqueOrThrow({
        where: { id: retryableFailure.id },
      }),
    ).toMatchObject({
      failureCode: 'PROVIDER_TRANSIENT_FAILURE',
      status: 'QUEUED',
    });

    await processor.markRetryExhausted(job);
    expect(
      await database.client.message.findUniqueOrThrow({
        where: { id: retryableFailure.id },
      }),
    ).toMatchObject({
      failureCode: 'OUTBOUND_RETRY_EXHAUSTED',
      failureMessage:
        'The provider could not send this message after all retry attempts.',
      status: 'FAILED',
    });
  });

  it('enforces tenant-isolated AI concurrency and burst caps in PostgreSQL', async () => {
    vi.stubEnv('PORTFOLIO_AI_CONCURRENT_ATTEMPTS', '1');
    vi.stubEnv('PORTFOLIO_AI_CONTACT_ATTEMPTS_PER_MINUTE', '1');
    const call = (tenant: string, conversation: string) =>
      reservePortfolioAiAttempt(database.client, tenant, conversation);
    try {
      const results = await Promise.all(
        Array.from({ length: 10 }, () => call(clinicId, conversationId)),
      );
      const accepted = results.filter((result) => result !== null);
      expect(accepted).toHaveLength(1);
      if (!accepted[0]) throw new Error('Expected an admitted attempt.');
      await expect(call(otherClinicId, randomUUID())).resolves.toEqual(
        expect.any(String),
      );
      await expect(call(clinicId, randomUUID())).resolves.toBeNull();
      await finishPortfolioAiAttempt(database.client, clinicId, accepted[0]);
      await expect(call(clinicId, conversationId)).resolves.toBeNull();
      await expect(call(clinicId, randomUUID())).resolves.toEqual(
        expect.any(String),
      );
    } finally {
      vi.unstubAllEnvs();
      await database.client
        .$executeRaw`DELETE FROM portfolio_ai_reply_attempts WHERE clinic_id IN (${clinicId}::uuid, ${otherClinicId}::uuid)`;
    }
  });

  it.each(['attempts', 'completion tokens'] as const)(
    'enforces each plan allowance in %s and stops expired paid replies',
    async (budget) => {
      const planIds: string[] = [];
      try {
        const now = Date.now();
        for (const [tenant, limit] of [
          [clinicId, 1],
          [otherClinicId, 2],
        ] as const) {
          const commerce = app.get(BusinessCommerceService);
          const plan = await commerce.createPlan(platformOwnerId, {
            code: `AUDIT_${randomUUID().replaceAll('-', '')}`,
            name: 'Integration plan',
            currency: 'USD',
            billingPeriod: 'MONTHLY',
            priceMinor: 100,
          });
          planIds.push(plan.id);
          const allowance =
            budget === 'attempts'
              ? { aiDailyReplyLimit: limit }
              : { aiDailyCompletionTokenLimit: limit * 800 };
          await expect(
            commerce.updatePlan(plan.id, platformOwnerId, allowance),
          ).resolves.toMatchObject(allowance);
          await database.client.businessSubscription.create({
            data: {
              businessId: tenant,
              planId: plan.id,
              agreedPriceMinor: 100,
              currency: 'USD',
              startsAt: new Date(now - 2000),
              endsAt: new Date(now + 60_000),
            },
          });
          const reservations = await Promise.all(
            Array.from({ length: 3 }, () =>
              reservePortfolioAiAttempt(database.client, tenant, randomUUID()),
            ),
          );
          expect(reservations.filter((id) => id !== null)).toHaveLength(limit);
          if (budget === 'completion tokens') {
            for (const id of reservations) {
              if (id === null) continue;
              await finishPortfolioAiAttempt(database.client, tenant, id, {
                providerCalls: 2,
                meteredCalls: limit === 1 ? 1 : 2,
                promptTokens: 300,
                completionTokens: 20,
                costReportedCalls: 0,
                providerCostCredits: 0,
              });
            }
            if (limit === 1) {
              await expect(
                reservePortfolioAiAttempt(
                  database.client,
                  tenant,
                  randomUUID(),
                ),
              ).resolves.toBeNull();
              await database.client.portfolioAiReplyAttempt.updateMany({
                where: { clinicId: tenant },
                data: { createdAt: new Date(now - 25 * 60 * 60 * 1000) },
              });
            }
            const next = await reservePortfolioAiAttempt(
              database.client,
              tenant,
              randomUUID(),
            );
            expect(next).toEqual(expect.any(String));
          }
        }
        await database.client.businessSubscription.update({
          where: { businessId: clinicId },
          data: { endsAt: new Date(now - 1000) },
        });
        await database.client.portfolioAiReplyAttempt.deleteMany({
          where: { clinicId },
        });
        await expect(
          reservePortfolioAiAttempt(database.client, clinicId, conversationId),
        ).resolves.toBeNull();
      } finally {
        const businessId = { in: [clinicId, otherClinicId] };
        await database.client.portfolioAiReplyAttempt.deleteMany({
          where: { clinicId: businessId },
        });
        await database.client.businessSubscription.deleteMany({
          where: { businessId },
        });
        await database.client.businessPlan.deleteMany({
          where: { id: { in: planIds } },
        });
      }
    },
  );

  it.each(['prompt tokens', 'cost'] as const)(
    'stops paid admissions at the per-plan %s threshold or when usage is missing',
    async (budget) => {
      const now = Date.now();
      const threshold =
        budget === 'cost'
          ? { aiDailyCostThresholdMicros: 1_000 }
          : { aiDailyPromptTokenThreshold: 100 };
      const plan = await app
        .get(BusinessCommerceService)
        .createPlan(platformOwnerId, {
          code: `AUDIT_${randomUUID().replaceAll('-', '')}`,
          name: 'Metered integration plan',
          currency: 'USD',
          billingPeriod: 'MONTHLY',
          priceMinor: 100,
          ...threshold,
        });
      const reserve = () =>
        reservePortfolioAiAttempt(database.client, clinicId, randomUUID());
      const fullyReported = {
        providerCalls: 1,
        meteredCalls: 1,
        promptTokens: 40,
        completionTokens: 5,
        costReportedCalls: 1,
        providerCostCredits: 0.0004,
      };
      const expire = () =>
        database.client.portfolioAiReplyAttempt.updateMany({
          where: { clinicId },
          data: { createdAt: new Date(now - 25 * 60 * 60_000) },
        });
      try {
        expect(plan).toMatchObject(threshold);
        await database.client.businessSubscription.create({
          data: {
            businessId: clinicId,
            planId: plan.id,
            agreedPriceMinor: 100,
            currency: 'USD',
            startsAt: new Date(now - 2000),
            endsAt: new Date(now + 300_000),
          },
        });
        const attempts = await Promise.all([reserve(), reserve(), reserve()]);
        const admitted = attempts.filter((id) => id !== null);
        expect(admitted).toHaveLength(1);
        const first = admitted[0];
        if (!first) throw new Error('Missing first reservation');
        await expect(
          reservePortfolioAiAttempt(
            database.client,
            otherClinicId,
            randomUUID(),
          ),
        ).resolves.toEqual(expect.any(String));
        await finishPortfolioAiAttempt(
          database.client,
          clinicId,
          first,
          fullyReported,
        );
        const second = await reserve();
        if (!second)
          throw new Error('Missing second reservation below threshold');
        await finishPortfolioAiAttempt(database.client, clinicId, second, {
          ...fullyReported,
          promptTokens: 60,
          providerCostCredits: 0.0006,
        });
        await expect(reserve()).resolves.toBeNull();
        await expire();
        const unmetered = await reserve();
        if (!unmetered)
          throw new Error('Missing reservation after window rolled');
        await finishPortfolioAiAttempt(database.client, clinicId, unmetered, {
          ...fullyReported,
          ...(budget === 'cost'
            ? { costReportedCalls: 0, providerCostCredits: 0 }
            : { meteredCalls: 0, promptTokens: 0 }),
        });
        await expect(reserve()).resolves.toBeNull();
        await expire();
        await expect(reserve()).resolves.toEqual(expect.any(String));
      } finally {
        await database.client.portfolioAiReplyAttempt.deleteMany({
          where: { clinicId: { in: [clinicId, otherClinicId] } },
        });
        await database.client.businessSubscription.deleteMany({
          where: { businessId: clinicId },
        });
        await database.client.businessPlan.delete({ where: { id: plan.id } });
      }
    },
  );

  it('emails an opted-in verified owner once and retries a failed handoff alert with the same key', async () => {
    const now = new Date();
    const email = `handoff-${randomUUID()}@example.test`;
    const owner = await database.client.user.create({
      data: {
        email,
        emailVerifiedAt: now,
        name: 'Verified alert owner',
        memberships: { create: { clinicId, role: 'OWNER' } },
      },
    });
    try {
      await database.client.clinic.update({
        where: { id: clinicId },
        data: { portfolioActivatedAt: now },
      });
      await database.client.portfolioAssistant.create({
        data: { clinicId, welcomeText: 'Welcome', fallbackText: 'Please wait' },
      });
      await database.client.conversation.update({
        where: { id: conversationId },
        data: {
          mode: 'HUMAN',
          handoffReason: 'AI_FALLBACK',
          handoffRequestedAt: now,
        },
      });
      const send = vi.fn().mockRejectedValueOnce(new Error('Unavailable'));
      const config = new ConfigService({
        ADMIN_BASE_URL: 'https://admin.example.test/',
      });
      const mail = new MailService({ send }, config);
      const first = new PortfolioHandoffEmailService(database, mail, config);
      const second = new PortfolioHandoffEmailService(database, mail, config);
      await first.reconcile(now);
      expect(send).not.toHaveBeenCalled();
      await database.client.portfolioAssistant.update({
        where: { clinicId },
        data: { handoffEmailEnabled: true },
      });
      await database.client.user.update({
        where: { id: owner.id },
        data: { emailVerifiedAt: null },
      });
      await first.reconcile(now);
      expect(send).not.toHaveBeenCalled();
      await database.client.user.update({
        where: { id: owner.id },
        data: { emailVerifiedAt: now },
      });
      await Promise.all([first.reconcile(now), second.reconcile(now)]);
      expect(send).toHaveBeenCalledTimes(1);
      const retryAt = new Date(now.getTime() + 5 * 60_000);
      await first.reconcile(new Date(retryAt.getTime() - 1));
      expect(send).toHaveBeenCalledTimes(1);
      await Promise.all([first.reconcile(retryAt), second.reconcile(retryAt)]);
      expect(send).toHaveBeenCalledTimes(2);
      expect(send.mock.calls[1]).toEqual(send.mock.calls[0]);
      expect(send).toHaveBeenLastCalledWith(
        expect.objectContaining({
          to: email,
          text: 'A WhatsApp conversation is waiting for your reply.\n\nOpen Inbox\nhttps://admin.example.test/?view=Inbox',
        }),
      );
      await first.reconcile(new Date(retryAt.getTime() + 5 * 60_000));
      expect(send).toHaveBeenCalledTimes(2);
      const notified = await database.client.conversation.findUniqueOrThrow({
        where: { id: conversationId },
        select: { handoffNotifiedAt: true },
      });
      expect(notified.handoffNotifiedAt).toBeInstanceOf(Date);
    } finally {
      await database.client.conversation.update({
        where: { id: conversationId },
        data: {
          mode: 'BOT',
          handoffReason: null,
          handoffRequestedAt: null,
          handoffNotifiedAt: null,
          handoffEmailAttemptAt: null,
        },
      });
      await database.client.portfolioAssistant.deleteMany({
        where: { clinicId },
      });
      await database.client.clinic.update({
        where: { id: clinicId },
        data: { portfolioActivatedAt: null },
      });
      await database.client.user.delete({ where: { id: owner.id } });
    }
  });

  it('resolves an unmatched business question after queueing and hands off when AI has no answer', async () => {
    await database.client.clinic.update({
      where: { id: clinicId },
      data: { businessWorkspace: true, portfolioActivatedAt: new Date() },
    });
    await database.client.conversation.update({
      where: { id: conversationId },
      data: { mode: 'BOT' },
    });
    await database.client.portfolioAssistant.create({
      data: {
        clinicId,
        aiEnabled: true,
        welcomeText: 'Welcome!',
        responseTargetMinutes: 30,
        fallbackText: 'The owner can help with that.',
        itemsJson: [
          {
            id: randomUUID(),
            enabled: true,
            showInMenu: true,
            question: 'Do you accept UPI?',
            answer: 'We accept UPI.',
            keywords: [],
          },
          {
            id: randomUUID(),
            enabled: false,
            showInMenu: false,
            question: 'What is the private partner discount?',
            answer: 'Internal discount.',
            keywords: [],
          },
        ],
      },
    });
    vi.stubEnv('PORTFOLIO_CONTEXTUAL_PLANNER_ENABLED', 'false');
    vi.stubEnv('OPENROUTER_API_KEY', 'local-integration-only');
    vi.stubEnv('OPENROUTER_MODEL', 'test/model');
    vi.stubEnv('PORTFOLIO_AI_CONTACT_ATTEMPTS_PER_MINUTE', '20');
    const openRouter = vi.fn<typeof fetch>();
    vi.stubGlobal('fetch', openRouter);
    try {
      async function receive(
        text: string,
        occurredAt = new Date(),
        receivedAt = new Date(),
      ) {
        const source = `wamid.ai.${randomUUID()}`;
        const webhook = await database.client.webhookEvent.create({
          data: {
            clinicId,
            eventKey: source,
            payloadHash: randomUUID().replaceAll('-', ''),
            payloadJson: {
              content: { type: 'TEXT', text },
              fromE164: '+14155550100',
              occurredAt: occurredAt.toISOString(),
              phoneNumberId: '800000000001',
              providerEventId: source,
              type: 'INBOUND_MESSAGE',
            },
            provider: META_PROVIDER_NAME,
            receivedAt,
            whatsappConnectionId: connectionId,
          },
        });
        const oldJobs = new Set(queue.jobs.keys());
        await webhookProcessor.process({
          clinicId,
          webhookEventId: webhook.id,
          whatsappConnectionId: connectionId,
        });
        const job = [...queue.jobs.values()].find(
          (candidate) => !oldJobs.has(candidate.messageId),
        );
        if (!job) throw new Error('Expected a queued business reply.');
        return { job, source, webhookEventId: webhook.id };
      }

      function modelResult(content: object) {
        return Response.json({
          usage: { prompt_tokens: 30, completion_tokens: 5, cost: 0.001 },
          choices: [
            {
              finish_reason: 'stop',
              message: { content: JSON.stringify(content) },
            },
          ],
        });
      }
      const paymentModel = (
        _url: unknown,
        init?: RequestInit,
      ): Promise<Response> => {
        const request = JSON.parse(init?.body as string) as {
          messages: { content: string }[];
        };
        const input = JSON.parse(request.messages[1]?.content ?? '{}') as {
          requiredRequestSegments: string[];
        };
        return Promise.resolve(
          modelResult({
            factIds: [1],
            reply: 'We accept UPI.',
            complete: true,
            requestCoverage: input.requiredRequestSegments.map(
              (excerpt, index) => ({
                excerpt,
                disposition: index === 0 ? 'ANSWERED' : 'CUSTOMER_FACT',
                factIds: index === 0 ? [1] : [],
              }),
            ),
          }),
        );
      };
      openRouter
        .mockImplementationOnce(paymentModel)
        .mockResolvedValueOnce(modelResult({ supported: true }));
      const paymentQuestion =
        'Can I pay via Unified Payments Interface? My email is customer@example.test';
      await database.client.conversation.update({
        where: { id: conversationId },
        data: { botState: 'IDLE', botContextJson: {} },
      });
      const otherContact = await database.client.patient.create({
        data: { clinicId: otherClinicId, whatsappE164: '+14155550100' },
      });
      const introduction = await receive('My name is Priya Sharma');
      await processor.process(introduction.job);
      expect(openRouter).not.toHaveBeenCalled();
      await expect(
        database.client.message.findUniqueOrThrow({
          where: { id: introduction.job.messageId },
        }),
      ).resolves.toMatchObject({
        status: 'SENT',
        textBody: expect.stringContaining(
          'Mishti, the AI assistant for',
        ) as unknown,
      });
      const unknown = await receive(paymentQuestion);
      const jobCount = queue.jobs.size;
      await webhookProcessor.process({
        clinicId,
        webhookEventId: unknown.webhookEventId,
        whatsappConnectionId: connectionId,
      });
      expect(queue.jobs.size).toBe(jobCount);
      await expect(
        database.client.conversation.findUniqueOrThrow({
          where: { id: conversationId },
          include: { patient: true },
        }),
      ).resolves.toMatchObject({ patient: { name: 'Priya Sharma', clinicId } });
      await expect(
        database.client.patient.findUniqueOrThrow({
          where: { id: otherContact.id },
        }),
      ).resolves.toMatchObject({ name: null, clinicId: otherClinicId });
      expect(
        await database.client.auditLog.count({
          where: { clinicId, action: 'CUSTOMER_NAME_COLLECTED' },
        }),
      ).toBe(1);
      expect(openRouter).not.toHaveBeenCalled();
      await expect(
        database.client.message.findUniqueOrThrow({
          where: { id: unknown.job.messageId },
          select: { structuredPayloadJson: true },
        }),
      ).resolves.toMatchObject({
        structuredPayloadJson: { portfolioAiSource: unknown.source },
      });
      await processor.process(unknown.job);
      await processor.process(unknown.job);
      expect(openRouter).toHaveBeenCalledTimes(2);
      const metering =
        await database.client.portfolioAiReplyAttempt.findFirstOrThrow({
          where: { clinicId, conversationId, finishedAt: { not: null } },
          orderBy: { createdAt: 'desc' },
        });
      expect(metering).toMatchObject({
        providerCalls: 2,
        meteredCalls: 2,
        generationOutcome: 'response_received',
        verificationOutcome: 'response_received',
        replyOutcome: 'verified',
        promptTokens: 60,
        completionTokens: 10,
        costReportedCalls: 2,
      });
      expect(metering.providerCostCredits.toString()).toBe('0.002');

      const requestBody = openRouter.mock.calls[0]?.[1]?.body;
      expect(requestBody).toEqual(expect.stringContaining('We accept UPI.'));
      expect(requestBody).not.toEqual(
        expect.stringContaining('Internal discount.'),
      );
      expect(requestBody).not.toEqual(
        expect.stringContaining('customer@example.test'),
      );
      await expect(
        database.client.message.findUniqueOrThrow({
          where: { id: unknown.job.messageId },
          select: { textBody: true, status: true },
        }),
      ).resolves.toEqual({ textBody: 'We accept UPI.', status: 'SENT' });

      const attemptsBeforeRepeat =
        await database.client.portfolioAiReplyAttempt.count({
          where: { clinicId, conversationId },
        });
      // A fresh inbound includes new conversational context; its answer must
      // be verified again rather than reusing a different context's cache key.
      openRouter
        .mockImplementationOnce(paymentModel)
        .mockResolvedValueOnce(modelResult({ supported: true }));
      const repeated = await receive(paymentQuestion);
      await processor.process(repeated.job);
      expect(openRouter).toHaveBeenCalledTimes(4);
      await expect(
        database.client.portfolioAiReplyAttempt.count({
          where: { clinicId, conversationId },
        }),
      ).resolves.toBe(attemptsBeforeRepeat + 1);
      await expect(
        database.client.message.findUniqueOrThrow({
          where: { id: repeated.job.messageId },
          select: { textBody: true, status: true },
        }),
      ).resolves.toEqual({ textBody: 'We accept UPI.', status: 'SENT' });

      const owner = app.get(ConversationsService);
      const beforeResume = await receive(paymentQuestion);
      await owner.handoff(clinicId, conversationId, platformOwnerId);
      await owner.resumeBot(clinicId, conversationId, platformOwnerId);
      await processor.process(beforeResume.job);
      expect(openRouter).toHaveBeenCalledTimes(4);
      await expect(
        database.client.message.findUniqueOrThrow({
          where: { id: beforeResume.job.messageId },
          select: { status: true, failureCode: true },
        }),
      ).resolves.toEqual({
        status: 'FAILED',
        failureCode: 'BUSINESS_AI_REPLY_SUPERSEDED',
      });

      const superseded = await receive('Is UPI accepted here?');
      openRouter
        .mockImplementationOnce(async () => {
          await owner.handoff(clinicId, conversationId, platformOwnerId);
          await owner.resumeBot(clinicId, conversationId, platformOwnerId);
          return modelResult({
            factIds: [1],
            reply: 'We accept UPI.',
            complete: true,
          });
        })
        .mockResolvedValueOnce(modelResult({ supported: true }));
      await processor.process(superseded.job);
      expect(openRouter).toHaveBeenCalledTimes(6);
      await expect(
        database.client.message.findUniqueOrThrow({
          where: { id: superseded.job.messageId },
          select: { status: true, failureCode: true },
        }),
      ).resolves.toEqual({
        status: 'FAILED',
        failureCode: 'BUSINESS_AI_REPLY_SUPERSEDED',
      });
      await database.client.conversation.update({
        where: { id: conversationId },
        data: { mode: 'BOT' },
      });

      const tiedTimestamp = new Date();
      const older = await receive(
        'Is UPI an option?',
        tiedTimestamp,
        tiedTimestamp,
      );
      const newer = await receive(
        'Is UPI accepted?',
        tiedTimestamp,
        new Date(tiedTimestamp.getTime() + 1),
      );
      const attemptCount = await database.client.portfolioAiReplyAttempt.count({
        where: { clinicId, conversationId },
      });
      await processor.process(older.job);
      expect(openRouter).toHaveBeenCalledTimes(6);
      expect(
        await database.client.portfolioAiReplyAttempt.count({
          where: { clinicId, conversationId },
        }),
      ).toBe(attemptCount);
      await expect(
        database.client.message.findUniqueOrThrow({
          where: { id: older.job.messageId },
          select: { status: true, failureCode: true },
        }),
      ).resolves.toEqual({
        status: 'FAILED',
        failureCode: 'BUSINESS_AI_REPLY_SUPERSEDED',
      });

      openRouter
        .mockResolvedValueOnce(
          modelResult({
            factIds: [1],
            reply: 'We accept UPI.',
            complete: true,
          }),
        )
        .mockResolvedValueOnce(modelResult({ supported: true }));
      await processor.process(newer.job);
      await expect(
        database.client.message.findUniqueOrThrow({
          where: { id: newer.job.messageId },
          select: { status: true },
        }),
      ).resolves.toEqual({ status: 'SENT' });

      openRouter
        .mockResolvedValueOnce(
          modelResult({
            factIds: [1],
            reply: 'We accept UPI.',
            complete: true,
          }),
        )
        .mockResolvedValueOnce(modelResult({ supported: true }));
      const saved = await receive('Do you accept UPI?');
      await processor.process(saved.job);
      await expect(
        database.client.message.findUniqueOrThrow({
          where: { id: saved.job.messageId },
          select: { status: true, textBody: true },
        }),
      ).resolves.toEqual({ status: 'SENT', textBody: 'We accept UPI.' });
      await expect(
        database.client.conversation.findUniqueOrThrow({
          where: { id: conversationId },
          select: { mode: true },
        }),
      ).resolves.toEqual({ mode: 'BOT' });

      openRouter
        .mockResolvedValueOnce(
          modelResult({
            factIds: [1],
            reply: 'We accept UPI.',
            complete: true,
          }),
        )
        .mockResolvedValueOnce(modelResult({ supported: true }));
      const retry = await receive('Is UPI an option to pay?');
      http.responses.push({
        body: { error: { code: 2 } },
        headers: {},
        status: 500,
      });
      await expect(processor.process(retry.job)).rejects.toThrow();
      await database.client.conversation.update({
        where: { id: conversationId },
        data: { mode: 'HUMAN' },
      });
      await processor.process(retry.job);
      await expect(
        database.client.message.findUniqueOrThrow({
          where: { id: retry.job.messageId },
          select: { status: true, failureCode: true },
        }),
      ).resolves.toEqual({
        status: 'FAILED',
        failureCode: 'BUSINESS_AI_REPLY_SUPERSEDED',
      });
      await database.client.conversation.update({
        where: { id: conversationId },
        data: { mode: 'BOT' },
      });

      openRouter.mockResolvedValueOnce(new Response(null, { status: 429 }));
      const temporary = await receive('Can I use UPI for this project?');
      await processor.process(temporary.job);
      expect(
        await database.client.conversation.findUniqueOrThrow({
          where: { id: conversationId },
          select: { mode: true },
        }),
      ).toEqual({ mode: 'BOT' });
      expect(
        await database.client.message.findUniqueOrThrow({
          where: { id: temporary.job.messageId },
          select: { status: true, textBody: true },
        }),
      ).toEqual({ status: 'SENT', textBody: 'The owner can help with that.' });
      openRouter.mockResolvedValueOnce(
        modelResult({ factIds: [], reply: '', complete: false }),
      );
      const fallback = await receive(
        'Do you accept UPI and can I sell some old furniture?',
      );
      await processor.process(fallback.job);
      expect(openRouter).toHaveBeenCalledTimes(14);
      // Unverifiable FAQ creates a durable owner case, not a silent
      // BOT-to-HUMAN mode transition. The customer can keep chatting.
      const ownerFollowUp =
        await database.client.conversation.findUniqueOrThrow({
          where: { id: conversationId },
          select: { mode: true },
        });
      expect(ownerFollowUp).toEqual({ mode: 'BOT' });
      await expect(
        database.client.portfolioInquiry.findFirstOrThrow({
          where: { clinicId, customerPhone: '+14155550100' },
          select: { subject: true },
        }),
      ).resolves.toMatchObject({
        subject: 'Do you accept UPI and can I sell some old furniture?',
      });
      await expect(
        database.client.message.findUniqueOrThrow({
          where: { id: fallback.job.messageId },
          select: { status: true, textBody: true },
        }),
      ).resolves.toMatchObject({
        status: 'SENT',
        textBody: expect.stringContaining('The owner can help') as unknown,
      });
      expect(
        await database.client.portfolioInquiry.count({ where: { clinicId } }),
      ).toBe(1);
      await database.client.conversation.update({
        where: { id: conversationId },
        data: { mode: 'BOT', botContextJson: {} },
      });
      for (const [index, text] of [
        'Hi',
        'services',
        'INQUIRY',
        'Asha',
        'Weekend service',
        'Could you help this weekend?',
      ].entries()) {
        const occurredAt = new Date(Date.now() + index + 10);
        await receive(text, occurredAt, occurredAt);
        expect(
          await database.client.portfolioInquiry.count({ where: { clinicId } }),
        ).toBe(1);
      }
      await expect(
        database.client.portfolioInquiry.findFirstOrThrow({
          where: { clinicId },
          select: { customerName: true, subject: true },
        }),
      ).resolves.toEqual({ customerName: 'Asha', subject: 'Weekend service' });

      await app
        .get(ConversationsService)
        .handoff(clinicId, conversationId, platformOwnerId);
      await app
        .get(ConversationsService)
        .sendManualMessage(
          clinicId,
          conversationId,
          platformOwnerId,
          'Thanks, I can help.',
        );
      await expect(
        database.client.conversation.findUniqueOrThrow({
          where: { id: conversationId },
          select: { mode: true, takenOverByUserId: true, takenOverAt: true },
        }),
      ).resolves.toMatchObject({
        mode: 'HUMAN',
        takenOverByUserId: platformOwnerId,
        takenOverAt: expect.any(Date) as unknown,
      });

      await database.client.whatsAppConnection.update({
        where: { id: connectionId },
        data: { connectionStatus: 'ERROR' },
      });
      await expect(
        database.client.$transaction((tx) =>
          service.stageAutomationMessage(tx, {
            clinicId,
            conversationId,
            senderType: 'BOT',
            content: {
              type: 'TEXT',
              text: 'The owner can help with that.',
            },
          }),
        ),
      ).rejects.toThrow('BUSINESS_DYNAMIC_REPLY_REQUIRED');
      // A published answer remains eligible for manual recovery when Meta is
      // unavailable; an unverified handoff acknowledgement grants no authority.
      const previousMessages = await database.client.message.findMany({
        where: { clinicId, conversationId },
        select: { id: true },
      });
      const staged = await database.client.$transaction((tx) =>
        service.stageAutomationMessage(tx, {
          clinicId,
          conversationId,
          senderType: 'BOT',
          content: { type: 'TEXT', text: 'We accept UPI.' },
        }),
      );
      expect(staged).toBeNull();
      const manual = await database.client.message.findFirstOrThrow({
        where: {
          clinicId,
          conversationId,
          id: { notIn: previousMessages.map((message) => message.id) },
          textBody: 'We accept UPI.',
          status: 'FAILED',
        },
      });
      expect(manual).toMatchObject({
        status: 'FAILED',
        outboundSendState: 'REJECTED',
        failureCode: 'BUSINESS_REPLY_MANUAL_REQUIRED',
      });
      await database.client.whatsAppConnection.update({
        where: { id: connectionId },
        data: { connectionStatus: 'CONNECTED' },
      });
      await dispatcher.reconcile();
      expect(queue.jobs.has(manual.id)).toBe(false);

      // Once Meta has a request in flight, a takeover can stop future bot
      // replies but cannot retract this request.
      await database.client.conversation.update({
        where: { id: conversationId },
        data: {
          mode: 'BOT',
          handoffRequestedAt: null,
          takenOverAt: null,
          takenOverByUserId: null,
        },
      });
      const inFlight = await receive('Is UPI supported?');
      openRouter
        .mockResolvedValueOnce(
          modelResult({
            factIds: [1],
            reply: 'We accept UPI.',
            complete: true,
          }),
        )
        .mockResolvedValueOnce(modelResult({ supported: true }));
      const requestCount = http.requests.length;
      const response = http.deferNextResponse();
      const sending = processor.process(inFlight.job);
      try {
        await vi.waitFor(() => {
          expect(http.requests).toHaveLength(requestCount + 1);
        });
        await database.client.conversation.update({
          where: { id: conversationId },
          data: { mode: 'HUMAN' },
        });
      } finally {
        response.resolve({
          status: 200,
          headers: {},
          body: {
            contacts: [{ wa_id: '14155550100' }],
            messages: [{ id: `wamid.sent.${randomUUID()}` }],
          },
        });
        await sending;
      }
      await processor.process(inFlight.job);
      expect(http.requests).toHaveLength(requestCount + 1);

      await owner.resumeBot(clinicId, conversationId, platformOwnerId);
      const slowVerification = await receive('Is UPI supported?');
      const timeout = new AbortController();
      const deadline = vi
        .spyOn(AbortSignal, 'timeout')
        .mockImplementationOnce(() => new AbortController().signal)
        .mockImplementationOnce(() => timeout.signal);
      openRouter
        .mockResolvedValueOnce(
          modelResult({
            factIds: [1],
            reply: 'We accept UPI.',
            complete: true,
          }),
        )
        .mockImplementationOnce(() => {
          timeout.abort();
          return Promise.resolve(modelResult({ supported: true }));
        });
      try {
        await processor.process(slowVerification.job);
        await processor.process(slowVerification.job);
      } finally {
        deadline.mockRestore();
      }
      expect(http.requests).toHaveLength(requestCount + 2);
      await expect(
        database.client.message.findUniqueOrThrow({
          where: { id: slowVerification.job.messageId },
          select: { status: true, textBody: true },
        }),
      ).resolves.toMatchObject({
        status: 'SENT',
        textBody: expect.stringContaining('The owner can help') as unknown,
      });
      const timedOut =
        await database.client.portfolioAiReplyAttempt.findFirstOrThrow({
          where: { clinicId, conversationId, replyOutcome: 'deadline' },
        });
      expect(timedOut).toMatchObject({
        providerCalls: 2,
        generationOutcome: 'response_received',
        verificationOutcome: 'timeout',
      });
      expect(timedOut.generationDurationMs).not.toBeNull();
      expect(timedOut.verificationDurationMs).not.toBeNull();

      await owner.resumeBot(clinicId, conversationId, platformOwnerId);
      const changedFacts = await receive('Is UPI supported?');
      const { updatedAt } =
        await database.client.portfolioAssistant.findUniqueOrThrow({
          where: { clinicId },
          select: { updatedAt: true },
        });
      openRouter
        .mockImplementationOnce(async () => {
          await database.client.portfolioAssistant.update({
            where: { clinicId },
            data: { itemsJson: [], updatedAt },
          });
          return modelResult({
            factIds: [1],
            reply: 'We accept UPI.',
            complete: true,
          });
        })
        .mockResolvedValueOnce(modelResult({ supported: true }));

      await processor.process(changedFacts.job);
      expect(http.requests).toHaveLength(requestCount + 2);
      await expect(
        database.client.message.findUniqueOrThrow({
          where: { id: changedFacts.job.messageId },
          select: { status: true, failureCode: true },
        }),
      ).resolves.toEqual({
        status: 'FAILED',
        failureCode: 'BUSINESS_AI_REPLY_SUPERSEDED',
      });
      const callsBeforeUnknown = openRouter.mock.calls.length;
      const attemptsBeforeUnknown =
        await database.client.portfolioAiReplyAttempt.count({
          where: { clinicId, conversationId },
        });
      const unrelated = await receive('Zebrafish migration routes?');
      openRouter.mockResolvedValueOnce(
        modelResult({ factIds: [], reply: '', complete: false }),
      );
      await processor.process(unrelated.job);
      expect(openRouter).toHaveBeenCalledTimes(callsBeforeUnknown + 1);
      expect(
        await database.client.portfolioAiReplyAttempt.count({
          where: { clinicId, conversationId },
        }),
      ).toBe(attemptsBeforeUnknown + 1);
      await expect(
        database.client.message.findUniqueOrThrow({
          where: { id: unrelated.job.messageId },
          select: { status: true, textBody: true },
        }),
      ).resolves.toMatchObject({
        status: 'SENT',
        textBody: expect.stringContaining('The owner can help') as unknown,
      });
    } finally {
      vi.unstubAllGlobals();
      vi.unstubAllEnvs();
    }
  });

  it.each([
    'accepted',
    'rejected',
    'unavailable',
    'invented',
    'disabled',
    'misconfigured',
    'missing-assistant',
  ])(
    'keeps the validated booking state and delivers its next step when AI is %s',
    async (verdict) => {
      const typeId = randomUUID();
      const business = await database.client.clinic.findUniqueOrThrow({
        where: { id: clinicId },
      });
      const previousConversation =
        await database.client.conversation.findUniqueOrThrow({
          where: { id: conversationId },
        });
      const calendar = await database.client.portfolioCalendar.create({
        data: {
          clinicId,
          timezone: 'UTC',
          mode: 'INSTANT',
          policyJson: {
            businessId: clinicId,
            mode: 'INSTANT',
            timezone: 'UTC',
            bufferBeforeMinutes: 0,
            bufferAfterMinutes: 0,
            minimumNoticeMinutes: 60,
            maximumAdvanceDays: 60,
            meetingTypes: [
              {
                id: typeId,
                name: 'Published consultation',
                durationMinutes: 30,
                active: true,
              },
            ],
            weeklyHours: Array.from({ length: 7 }, (_, weekday) => ({
              weekday,
              windows: [{ startMinute: 540, endMinute: 1020 }],
              breaks: [],
            })),
            closedDates: [],
            updatedAt: new Date().toISOString(),
          },
        },
      });
      vi.stubEnv('OPENROUTER_API_KEY', 'local-integration-only');
      vi.stubEnv('OPENROUTER_MODEL', 'test/model');
      vi.stubEnv('PORTFOLIO_AI_CONTACT_ATTEMPTS_PER_MINUTE', '100');
      if (verdict === 'misconfigured') vi.stubEnv('OPENROUTER_API_KEY', '');
      const model = vi.fn((_url: unknown, init?: RequestInit) => {
        if (verdict === 'unavailable')
          return Promise.reject(new Error('Provider unavailable'));
        if (typeof init?.body !== 'string')
          throw new Error('Expected a JSON model request.');
        const payload = JSON.parse(init.body) as {
          response_format: { json_schema: { name: string } };
          messages: { content: string }[];
        };
        const supplied = JSON.parse(payload.messages[1]?.content ?? '{}') as {
          facts?: { answer: string }[];
        };
        const content =
          payload.response_format.json_schema.name ===
          'business_reply_verification'
            ? { supported: verdict === 'accepted' }
            : {
                factIds: [1],
                reply:
                  verdict === 'invented'
                    ? 'Your appointment is confirmed for 999 rupees.'
                    : (supplied.facts?.[0]?.answer ?? ''),
                complete: true,
              };
        return Promise.resolve(
          Response.json({
            usage: { prompt_tokens: 30, completion_tokens: 5, cost: 0.001 },
            choices: [
              {
                finish_reason: 'stop',
                message: { content: JSON.stringify(content) },
              },
            ],
          }),
        );
      });
      vi.stubGlobal('fetch', model);
      try {
        await database.client.clinic.update({
          where: { id: clinicId },
          data: { businessWorkspace: true, portfolioActivatedAt: new Date() },
        });
        await database.client.portfolioAssistant.upsert({
          where: { clinicId },
          update: {
            aiEnabled: verdict !== 'disabled',
            fallbackText: 'The owner can reply.',
          },
          create: {
            clinicId,
            aiEnabled: verdict !== 'disabled',
            welcomeText: 'Welcome!',
            fallbackText: 'The owner can reply.',
            itemsJson: [],
          },
        });
        if (verdict === 'missing-assistant')
          await database.client.portfolioAssistant.delete({
            where: { clinicId },
          });
        await database.client.conversation.update({
          where: { id: conversationId },
          data: { mode: 'BOT', botState: 'PORTFOLIO_MENU', botContextJson: {} },
        });
        const occurredAt = new Date(
          Math.max(
            Date.now(),
            previousConversation.lastInboundAt?.getTime() ?? 0,
          ) + 1,
        );
        const source = `wamid.booking-routing.${randomUUID()}`;
        const webhook = await database.client.webhookEvent.create({
          data: {
            clinicId,
            eventKey: source,
            payloadHash: randomUUID().replaceAll('-', ''),
            payloadJson: {
              content: {
                type: 'TEXT',
                text: 'I need appointment',
              },
              fromE164: '+14155550100',
              occurredAt: occurredAt.toISOString(),
              phoneNumberId: '800000000001',
              providerEventId: source,
              type: 'INBOUND_MESSAGE',
            },
            provider: META_PROVIDER_NAME,
            receivedAt: occurredAt,
            whatsappConnectionId: connectionId,
          },
        });
        const jobKeys = new Set(queue.jobs.keys());
        const beforeMeetings = await database.client.portfolioMeeting.count({
          where: { clinicId },
        });
        const requestCount = http.requests.length;
        const data = {
          clinicId,
          webhookEventId: webhook.id,
          whatsappConnectionId: connectionId,
        };
        await webhookProcessor.process(data);
        await webhookProcessor.process(data);
        const jobs = [...queue.jobs.values()].filter(
          (job) => !jobKeys.has(job.messageId),
        );
        expect(jobs).toHaveLength(1);
        const job = jobs[0];
        if (!job) throw new Error('Expected a queued booking workflow reply.');
        await expect(
          database.client.conversation.findUniqueOrThrow({
            where: { id: conversationId },
          }),
        ).resolves.toMatchObject({
          mode: 'BOT',
          botContextJson: { stage: 'DATE', meetingTypeId: typeId },
        });
        await expect(
          database.client.message.findUniqueOrThrow({
            where: { id: job.messageId },
          }),
        ).resolves.toMatchObject({
          structuredPayloadJson: {
            portfolioAiWorkflow: true,
            portfolioAiSource: source,
          },
        });
        await processor.process(job);
        await processor.process(job);
        expect(model).toHaveBeenCalledTimes(
          ['accepted', 'rejected'].includes(verdict)
            ? 2
            : ['disabled', 'misconfigured', 'missing-assistant'].includes(
                  verdict,
                )
              ? 0
              : 1,
        );
        await expect(
          database.client.conversation.findUniqueOrThrow({
            where: { id: conversationId },
          }),
        ).resolves.toMatchObject({
          mode: 'BOT',
          botContextJson: { stage: 'DATE', meetingTypeId: typeId },
        });
        expect(
          await database.client.auditLog.count({
            where: {
              clinicId,
              entityId: conversationId,
              action: 'PORTFOLIO_WORKFLOW_REPLY_RECOVERED',
              afterJson: { path: ['source'], equals: source },
            },
          }),
        ).toBe(verdict === 'accepted' ? 0 : 1);
        expect(http.requests).toHaveLength(requestCount + 1);
        await expect(
          database.client.message.findUniqueOrThrow({
            where: { id: job.messageId },
          }),
        ).resolves.toMatchObject({
          status: 'SENT',
          textBody: expect.stringContaining(
            'Which day would you like to meet?',
          ) as unknown,
        });
        expect(
          await database.client.portfolioMeeting.count({ where: { clinicId } }),
        ).toBe(beforeMeetings);
      } finally {
        vi.unstubAllGlobals();
        vi.unstubAllEnvs();
        await database.client.portfolioCalendar.delete({
          where: { id: calendar.id },
        });
        await database.client.clinic.update({
          where: { id: clinicId },
          data: {
            businessWorkspace: business.businessWorkspace,
            portfolioActivatedAt: business.portfolioActivatedAt,
          },
        });
      }
    },
  );
  async function setupContactJourney() {
    await database.client.clinic.update({
      where: { id: clinicId },
      data: {
        businessWorkspace: true,
        portfolioActivatedAt: new Date(),
        timezone: 'UTC',
        email: 'owner@example.test',
        phone: '+14155550123',
      },
    });
    await database.client.portfolioCalendar.deleteMany({ where: { clinicId } });
    const assistant = {
      aiEnabled: false,
      welcomeText: defaultBusinessAssistantText.welcomeText,
      fallbackText: 'Your request has been saved. The owner can reply here.',
      itemsJson: [],
    };
    await database.client.portfolioAssistant.upsert({
      where: { clinicId },
      create: { clinicId, ...assistant },
      update: assistant,
    });
    const conversation = await database.client.conversation.update({
      where: { id: conversationId },
      data: {
        mode: 'BOT',
        botState: 'IDLE',
        botContextJson: {},
        handoffReason: null,
        handoffRequestedAt: null,
        takenOverAt: null,
        takenOverByUserId: null,
      },
    });
    await database.client.patient.update({
      where: { id: conversation.patientId },
      data: { name: null },
    });
  }

  async function receiveContactText(
    text: string,
    at?: Date,
    receivedAt = new Date(),
    media?: { type: 'IMAGE'; mediaId: string; caption: string },
  ) {
    const current = await database.client.conversation.findUniqueOrThrow({
      where: { id: conversationId },
    });
    const occurredAt =
      at ??
      new Date(Math.max(Date.now(), current.lastInboundAt?.getTime() ?? 0) + 1);
    const source = `wamid.contact.${randomUUID()}`;
    const event = await database.client.webhookEvent.create({
      data: {
        clinicId,
        eventKey: source,
        payloadHash: randomUUID().replaceAll('-', ''),
        provider: META_PROVIDER_NAME,
        receivedAt,
        whatsappConnectionId: connectionId,
        payloadJson: {
          type: 'INBOUND_MESSAGE',
          providerEventId: source,
          phoneNumberId: '800000000001',
          fromE164: '+14155550100',
          occurredAt: occurredAt.toISOString(),
          content: media ?? { type: 'TEXT', text },
        },
      },
    });
    const oldJobs = new Set(queue.jobs.keys());
    const input = {
      clinicId,
      webhookEventId: event.id,
      whatsappConnectionId: connectionId,
    };
    await webhookProcessor.process(input);
    await webhookProcessor.process(input);
    const jobs = [...queue.jobs.values()].filter(
      (job) => !oldJobs.has(job.messageId),
    );
    expect(jobs.length).toBeLessThanOrEqual(1);
    return { source, job: jobs[0], occurredAt };
  }

  it('continues the reported WhatsApp conversation when the provider is unavailable', async () => {
    await setupContactJourney();
    await database.client.portfolioAssistant.update({
      where: { clinicId },
      data: { aiEnabled: true },
    });
    vi.stubEnv('PORTFOLIO_CONTEXTUAL_PLANNER_ENABLED', undefined);
    vi.stubEnv('OPENROUTER_API_KEY', 'local-integration-only');
    vi.stubEnv('OPENROUTER_MODEL', 'test/model');
    vi.stubEnv('PORTFOLIO_AI_CONTACT_ATTEMPTS_PER_MINUTE', '100');
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(new Response(null, { status: 404 })),
    );
    try {
      const sentBefore = http.requests.length;
      const meetingsBefore = await database.client.portfolioMeeting.count({
        where: { clinicId },
      });
      const turns = [
        [
          'Do you know which type of site i want ?',
          'What would you like to build?',
          0,
        ],
        [
          'I am looking for a website',
          'What would you like the project to achieve?',
          1,
        ],
        ['An online store', 'Which features would you like to start with?', 1],
        [
          'Ok i want website of ecommerce',
          'What would you like the project to achieve?',
          1,
        ],
        [
          'Do you know which type of site i want ?',
          'You mentioned “website of ecommerce”.',
          0,
        ],
        [
          "No I don't have any examples I just want talk to your owner",
          'I’ve passed your request to the owner.',
          1,
        ],
        [
          'Can you schedule the appointment',
          'What name should the business use',
          1,
        ],
      ] as const;
      for (const [message, expectedReply, inquiryEvents] of turns) {
        const turn = await receiveContactText(message);
        if (!turn.job) throw new Error('Expected a queued workflow reply.');
        await processor.process(turn.job);
        await processor.process(turn.job);
        await expect(
          database.client.message.findUniqueOrThrow({
            where: { id: turn.job.messageId },
          }),
        ).resolves.toMatchObject({
          status: 'SENT',
          textBody: expect.stringContaining(expectedReply) as unknown,
        });
        await expect(
          database.client.portfolioInquiryEvent.count({
            where: { clinicId, sourceMessageId: turn.source },
          }),
        ).resolves.toBe(inquiryEvents);
      }
      expect(http.requests).toHaveLength(sentBefore + turns.length);
      await expect(
        database.client.portfolioMeeting.count({ where: { clinicId } }),
      ).resolves.toBe(meetingsBefore);
      await expect(
        database.client.conversation.findUniqueOrThrow({
          where: { id: conversationId },
        }),
      ).resolves.toMatchObject({
        mode: 'BOT',
        botContextJson: {
          stage: 'INQUIRY_NAME',
          customerMemory: { requirement: { value: 'website of ecommerce' } },
        },
      });
    } finally {
      vi.unstubAllGlobals();
      vi.unstubAllEnvs();
    }
  });

  it('saves media for owner review without disabling the following booking request', async () => {
    await setupContactJourney();
    const before = http.requests.length;
    const media = await receiveContactText('', undefined, new Date(), {
      type: 'IMAGE',
      mediaId: 'fixture-media',
      caption: 'Project reference',
    });
    expect(media.job).toBeUndefined();
    await expect(
      database.client.portfolioInquiryEvent.findUniqueOrThrow({
        where: {
          clinicId_sourceMessageId: { clinicId, sourceMessageId: media.source },
        },
      }),
    ).resolves.toMatchObject({
      content: expect.stringContaining('Project reference') as unknown,
    });
    await expect(
      database.client.conversation.findUniqueOrThrow({
        where: { id: conversationId },
      }),
    ).resolves.toMatchObject({ mode: 'BOT', botState: 'IDLE' });
    const booking = await receiveContactText('BOOK');
    if (!booking.job)
      throw new Error('Expected the next booking request to continue.');
    await processor.process(booking.job);
    await processor.process(booking.job);
    expect(http.requests).toHaveLength(before + 1);
    await expect(
      database.client.conversation.findUniqueOrThrow({
        where: { id: conversationId },
      }),
    ).resolves.toMatchObject({
      mode: 'BOT',
      botContextJson: { stage: 'CONTACT_NAME' },
    });
  });

  it('persists a request-only meeting and sends one receipt per signed turn without AI', async () => {
    await setupContactJourney();
    const model = vi.fn();
    vi.stubGlobal('fetch', model);
    vi.stubEnv('OPENROUTER_API_KEY', '');
    try {
      const requests = http.requests.length;
      const steps = [
        ['Hi', 'MENU'],
        ['Meeting timings', 'INQUIRY_NAME'],
        ['How can I request?', 'INQUIRY_NAME'],
        ['Share the email id then or contact number', 'INQUIRY_NAME'],
        ['Ravi', 'INQUIRY_COMPANY'],
        ['Acme Digital', 'INQUIRY_DATE'],
        ['tomorrow afternoon', 'INQUIRY_DETAILS'],
        ['Discuss a business website', 'MENU'],
      ] as const;
      const expectedReplies = [
        null,
        'What name should the business use',
        'Please reply with your name',
        'Your request has been saved. The owner can reply here.',
        'What is your business or company name',
        'What date and time work best',
        'What would you like to discuss',
        'Your meeting request has been saved',
      ];
      let lastSource = '';
      for (const [index, [text, stage]] of steps.entries()) {
        const turn = await receiveContactText(text);
        if (!turn.job) throw new Error('Expected one queued workflow receipt.');
        await processor.process(turn.job);
        await processor.process(turn.job);
        const message = await database.client.message.findUniqueOrThrow({
          where: { id: turn.job.messageId },
        });
        expect(message.status).toBe('SENT');
        expect(http.requests).toHaveLength(requests + index + 1);
        await expect(
          database.client.conversation.findUniqueOrThrow({
            where: { id: conversationId },
          }),
        ).resolves.toMatchObject({ mode: 'BOT', botContextJson: { stage } });
        const expectedReply = expectedReplies[index];
        if (expectedReply) expect(message.textBody).toContain(expectedReply);
        lastSource = turn.source;
      }
      const event =
        await database.client.portfolioInquiryEvent.findUniqueOrThrow({
          where: {
            clinicId_sourceMessageId: { clinicId, sourceMessageId: lastSource },
          },
        });
      expect(event.content).toContain('Company: Acme Digital');
      expect(event.content).toContain('12:00–17:00');
      expect(event.content).toContain('Purpose: Discuss a business website');
      await expect(
        database.client.portfolioInquiry.findUniqueOrThrow({
          where: { id: event.inquiryId },
        }),
      ).resolves.toMatchObject({
        customerName: 'Ravi',
        subject: 'Meeting request',
        status: 'NEW',
      });
      expect(
        await database.client.portfolioInquiryEvent.count({
          where: { clinicId, sourceMessageId: lastSource },
        }),
      ).toBe(1);
      expect(
        await database.client.portfolioMeeting.count({ where: { clinicId } }),
      ).toBe(0);
      expect(model).not.toHaveBeenCalled();
    } finally {
      vi.unstubAllEnvs();
      vi.unstubAllGlobals();
    }
  });

  it.each([
    'current',
    'new-inbound',
    'staff',
    'resume',
    'tied-current',
    'tied-stale',
  ] as const)(
    'checks saved owner-case receipts, source freshness and takeover: %s',
    async (scenario) => {
      await setupContactJourney();
      if (scenario === 'tied-current') {
        const older = await receiveContactText('Hi');
        await database.client.message.updateMany({
          where: { clinicId, providerMessageId: older.source },
          data: { id: 'ffffffff-ffff-4fff-8fff-ffffffffffff' },
        });
      }
      const current = await database.client.conversation.findUniqueOrThrow({
        where: { id: conversationId },
      });
      const tiedAt =
        scenario === 'tied-current'
          ? (current.lastInboundAt ?? undefined)
          : undefined;
      const turn = await receiveContactText(
        'OWNER',
        tiedAt,
        new Date(Date.now() + 1000),
      );
      if (!turn.job)
        throw new Error('Expected a queued owner acknowledgement.');
      await expect(
        database.client.conversation.findUniqueOrThrow({
          where: { id: conversationId },
        }),
      ).resolves.toMatchObject({ mode: 'BOT' });
      expect(
        await database.client.portfolioInquiryEvent.count({
          where: { clinicId, sourceMessageId: turn.source },
        }),
      ).toBe(1);
      if (scenario === 'new-inbound')
        await receiveContactText('Please review my question');
      if (scenario === 'tied-stale') {
        await database.client.message.updateMany({
          where: { clinicId, providerMessageId: turn.source },
          data: { id: 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee' },
        });
        await receiveContactText(
          'A newer question',
          turn.occurredAt,
          new Date(Date.now() + 2000),
        );
      }
      if (scenario === 'staff')
        await database.client.conversation.update({
          where: { id: conversationId },
          data: {
            mode: 'HUMAN',
            takenOverAt: new Date(),
            takenOverByUserId: platformOwnerId,
          },
        });
      if (scenario === 'resume')
        await database.client.conversation.update({
          where: { id: conversationId },
          data: { mode: 'BOT', automationRevision: { increment: 1 } },
        });
      const count = http.requests.length;
      await processor.process(turn.job);
      await processor.process(turn.job);
      const deliver = scenario === 'current' || scenario === 'tied-current';
      expect(http.requests).toHaveLength(count + (deliver ? 1 : 0));
      await expect(
        database.client.message.findUniqueOrThrow({
          where: { id: turn.job.messageId },
        }),
      ).resolves.toMatchObject(
        deliver
          ? {
              status: 'SENT',
              textBody:
                'I’ve passed your request to the owner. They can reply here.',
            }
          : {
              status: 'FAILED',
              failureCode: 'BUSINESS_AI_REPLY_SUPERSEDED',
            },
      );
    },
  );

  it('rejects a handoff source without its signed tenant webhook', async () => {
    await setupContactJourney();
    const source = `wamid.unsigned.${randomUUID()}`;
    const at = new Date(Date.now() + 10_000);
    await database.client.conversation.update({
      where: { id: conversationId },
      data: {
        mode: 'HUMAN',
        handoffReason: 'OWNER_REQUESTED',
        handoffRequestedAt: at,
        lastInboundAt: at,
      },
    });
    await database.client.message.create({
      data: {
        clinicId,
        conversationId,
        providerMessageId: source,
        direction: 'INBOUND',
        senderType: 'PATIENT',
        messageType: 'TEXT',
        status: 'RECEIVED',
        textBody: 'OWNER',
        createdAt: at,
      },
    });
    await expect(
      database.client.$transaction((tx) =>
        service.stageAutomationMessage(tx, {
          clinicId,
          conversationId,
          senderType: 'BOT',
          portfolioOwnerHandoffSource: source,
          content: {
            type: 'TEXT',
            text: defaultBusinessAssistantText.fallbackText,
          },
        }),
      ),
    ).rejects.toMatchObject({ code: 'BUSINESS_HANDOFF_SOURCE_INVALID' });
  });

  it('keeps first-contact booking/location evidence internal and sends only the owner fallback without AI', async () => {
    await setupContactJourney();
    await database.client.portfolioProfile.upsert({
      where: { clinicId },
      create: {
        clinicId,
        ownerName: 'Fixture owner',
        category: 'OTHER',
        address: '123 Fixture Street',
      },
      update: { address: '123 Fixture Street' },
    });
    const before = http.requests.length;
    const turn = await receiveContactText(
      'I need appointment, where you are today',
    );
    if (!turn.job) throw new Error('Expected a combined workflow message.');
    await expect(
      database.client.message.findUniqueOrThrow({
        where: { id: turn.job.messageId },
      }),
    ).resolves.toMatchObject({
      structuredPayloadJson: {
        portfolioAiWorkflow: true,
        portfolioAiSource: turn.source,
      },
      textBody: expect.stringContaining('123 Fixture Street') as unknown,
    });
    await processor.process(turn.job);
    await processor.process(turn.job);
    expect(http.requests).toHaveLength(before + 1);
    await expect(
      database.client.message.findUniqueOrThrow({
        where: { id: turn.job.messageId },
      }),
    ).resolves.toMatchObject({
      status: 'SENT',
      textBody: 'Your request has been saved. The owner can reply here.',
    });
    await expect(
      database.client.conversation.findUniqueOrThrow({
        where: { id: conversationId },
      }),
    ).resolves.toMatchObject({
      mode: 'BOT',
      botContextJson: { stage: 'CONTACT_NAME' },
    });
  });

  it('captures the DMT project, clarifies time, saves one request and closes courtesy without AI', async () => {
    await setupContactJourney();
    const before = http.requests.length;
    const steps = [
      ['Hi', 'MENU'],
      ['I want a website like amazon type, my business name is DMT', 'MENU'],
      ['I want an appointment', 'INQUIRY_NAME'],
      ['My name is Ravi', 'INQUIRY_DATE'],
      ['Tomorrow morning, 1 PM', 'INQUIRY_DATE'],
      ['tomorrow 4 PM', 'INQUIRY_DETAILS'],
      ['Discuss the website requirements', 'MENU'],
      ['Ok thanks', 'MENU'],
    ] as const;
    const expectedReplies = [
      null,
      'DMT',
      'What name should the business use',
      'What date and time work best',
      'different times',
      'What would you like to discuss',
      'Your meeting request has been saved',
    ];
    let projectSource = '';
    for (const [index, [text, stage]] of steps.entries()) {
      const turn = await receiveContactText(text);
      if (text === 'Ok thanks') {
        expect(turn.job).toBeUndefined();
      } else {
        if (!turn.job) throw new Error('Expected a queued DMT workflow reply.');
        await processor.process(turn.job);
        await processor.process(turn.job);
        const message = await database.client.message.findUniqueOrThrow({
          where: { id: turn.job.messageId },
        });
        expect(message.status).toBe('SENT');
        if (index === 1) {
          projectSource = turn.source;
        }
        const expectedReply = expectedReplies[index];
        if (expectedReply) expect(message.textBody).toContain(expectedReply);
      }
      await expect(
        database.client.conversation.findUniqueOrThrow({
          where: { id: conversationId },
        }),
      ).resolves.toMatchObject({
        mode: 'BOT',
        botContextJson: {
          stage,
          ...(index >= 1
            ? {
                customerMemory: {
                  businessName: { value: 'DMT', source: projectSource },
                },
              }
            : {}),
        },
      });
    }
    expect(http.requests).toHaveLength(before + steps.length - 1);
    const project =
      await database.client.portfolioInquiryEvent.findUniqueOrThrow({
        where: {
          clinicId_sourceMessageId: {
            clinicId,
            sourceMessageId: projectSource,
          },
        },
      });
    const inquiry = await database.client.portfolioInquiry.findUniqueOrThrow({
      where: { id: project.inquiryId },
      include: { events: true },
    });
    expect(
      inquiry.events.filter((event) => event.content.includes('Company: DMT')),
    ).toHaveLength(1);
    expect(
      await database.client.portfolioMeeting.count({ where: { clinicId } }),
    ).toBe(0);
  });

  it.each([
    'accept',
    'accept-request',
    'decline',
    'supersede',
    'cancel',
  ] as const)(
    'persists a meeting offer and handles %s once without AI',
    async (decision) => {
      await setupContactJourney();
      const offer = await receiveContactText(
        'I want fintech website my business is Acme',
      );
      if (!offer.job) throw new Error('Expected a project receipt.');
      await processor.process(offer.job);
      await expect(
        database.client.conversation.findUniqueOrThrow({
          where: { id: conversationId },
        }),
      ).resolves.toMatchObject({
        botContextJson: {
          pendingOffer: {
            kind: 'MEETING_REQUEST',
            sourceMessageId: offer.source,
          },
        },
      });
      const turn = await receiveContactText(
        decision === 'accept'
          ? 'Yes'
          : decision === 'accept-request'
            ? 'Yes please request a meeting'
            : decision === 'decline'
              ? 'No thanks'
              : decision === 'cancel'
                ? 'Yes I want a meeting cancelled'
                : 'What is your pricing?',
      );
      if (!turn.job) throw new Error('Expected an offer decision reply.');
      const before = http.requests.length;
      await processor.process(turn.job);
      await processor.process(turn.job);
      expect(http.requests).toHaveLength(before + 1);
      const saved = await database.client.conversation.findUniqueOrThrow({
        where: { id: conversationId },
      });
      expect(saved).toMatchObject({
        mode: 'BOT',
        botContextJson: {
          stage: decision.startsWith('accept') ? 'INQUIRY_NAME' : 'MENU',
        },
      });
      expect(saved.botContextJson).not.toHaveProperty('pendingOffer');
      if (decision.startsWith('accept')) {
        expect(saved).toMatchObject({
          botContextJson: {
            customerMemory: {
              businessName: { value: 'Acme' },
              requirement: { value: 'fintech website' },
            },
          },
        });
        expect(
          await database.client.portfolioMeeting.count({ where: { clinicId } }),
        ).toBe(0);
      }
      if (decision === 'supersede') {
        const yes = await receiveContactText('Yes');
        if (!yes.job) throw new Error('Expected a context-free reply.');
        await processor.process(yes.job);
        await expect(
          database.client.conversation.findUniqueOrThrow({
            where: { id: conversationId },
          }),
        ).resolves.toMatchObject({ botContextJson: { stage: 'MENU' } });
      }
      expect(
        await database.client.portfolioMeeting.count({ where: { clinicId } }),
      ).toBe(0);
    },
  );

  it('persists fallback recovery across signed turns and keeps BOT available', async () => {
    await setupContactJourney();
    await database.client.portfolioAssistant.update({
      where: { clinicId },
      data: { aiEnabled: true },
    });
    vi.stubEnv('OPENROUTER_API_KEY', 'local-integration-only');
    vi.stubEnv('OPENROUTER_MODEL', 'test/model');
    vi.stubEnv('PORTFOLIO_CONTEXTUAL_PLANNER_ENABLED', 'false');
    vi.stubEnv('PORTFOLIO_AI_CONTACT_ATTEMPTS_PER_MINUTE', '100');
    vi.stubGlobal(
      'fetch',
      vi.fn(() => Promise.resolve(new Response('', { status: 503 }))),
    );
    try {
      for (const [index, text] of [
        'What is your unpublished refund policy?',
        'What is your unpublished warranty policy?',
      ].entries()) {
        const turn = await receiveContactText(text);
        if (!turn.job) throw new Error('Expected a grounded question reply.');
        await processor.process(turn.job);
        await processor.process(turn.job);
        const reply = await database.client.message.findUniqueOrThrow({
          where: { id: turn.job.messageId },
        });
        expect(reply.status).toBe('SENT');
        expect(reply.textBody).toBe(
          'Your request has been saved. The owner can reply here.',
        );
        await expect(
          database.client.conversation.findUniqueOrThrow({
            where: { id: conversationId },
          }),
        ).resolves.toMatchObject({
          mode: 'BOT',
          botContextJson: { fallbackCount: index + 1 },
        });
        await expect(
          database.client.portfolioInquiryEvent.findUniqueOrThrow({
            where: {
              clinicId_sourceMessageId: {
                clinicId,
                sourceMessageId: turn.source,
              },
            },
          }),
        ).resolves.toMatchObject({ sourceMessageId: turn.source });
      }
    } finally {
      vi.unstubAllGlobals();
      vi.unstubAllEnvs();
    }
  });

  it.each(['clarification', 'verifier-rejected', 'unsupported-price'] as const)(
    'handles website requirements with %s through signed intake and duplicate-safe delivery',
    async (scenario) => {
      await setupContactJourney();
      await database.client.portfolioAssistant.update({
        where: { clinicId },
        data: { aiEnabled: true },
      });
      vi.stubEnv('PORTFOLIO_CONTEXTUAL_PLANNER_ENABLED', 'false');
      vi.stubEnv('OPENROUTER_API_KEY', 'local-integration-only');
      vi.stubEnv('OPENROUTER_MODEL', 'test/model');
      vi.stubEnv('PORTFOLIO_AI_CONTACT_ATTEMPTS_PER_MINUTE', '100');
      const question = 'Can you help me with a website?';
      const clarification = 'What kind of website do you need?';
      const model = vi.fn((_url: unknown, init?: RequestInit) => {
        const request = JSON.parse(init?.body as string) as {
          response_format: { json_schema: { name: string } };
        };
        const verification =
          request.response_format.json_schema.name ===
          'business_reply_verification';
        if (!verification) {
          const payload = JSON.parse(init?.body as string) as {
            response_format: {
              json_schema: {
                schema: {
                  properties: {
                    requestCoverage: {
                      items: { properties: { excerpt: unknown } };
                    };
                  };
                };
              };
            };
          };
          expect(
            payload.response_format.json_schema.schema.properties
              .requestCoverage.items.properties.excerpt,
          ).toEqual({ type: 'string', enum: [question] });
        }
        const result = verification
          ? { supported: scenario !== 'verifier-rejected' }
          : {
              factIds: [],
              complete: false,
              missingTopics: scenario === 'clarification' ? [question] : [],
              ownerFollowUpRequired: scenario === 'clarification',
              reply:
                scenario === 'unsupported-price'
                  ? 'Our website price is ₹1234567.'
                  : clarification,
              matchedIntentIds: [],
              customerFactQuotes:
                scenario === 'clarification'
                  ? ['an unrelated previous request']
                  : [],
              requestCoverage: [
                {
                  excerpt: question,
                  disposition: 'NEEDS_CLARIFICATION',
                  factIds: [],
                },
              ],
            };
        return Promise.resolve(
          Response.json({
            usage: { prompt_tokens: 10, completion_tokens: 10, cost: 0.001 },
            choices: [
              {
                finish_reason: 'stop',
                message: { content: JSON.stringify(result) },
              },
            ],
          }),
        );
      });
      vi.stubGlobal('fetch', model);
      try {
        const before = http.requests.length;
        const turn = await receiveContactText(question);
        if (!turn.job) throw new Error('Expected a queued requirement reply.');
        await processor.process(turn.job);
        await processor.process(turn.job);
        expect(http.requests).toHaveLength(before + 1);
        expect(model).toHaveBeenCalledTimes(
          scenario === 'unsupported-price' ? 1 : 2,
        );
        await expect(
          database.client.message.findUniqueOrThrow({
            where: { id: turn.job.messageId },
          }),
        ).resolves.toMatchObject({
          status: 'SENT',
          textBody:
            scenario === 'clarification'
              ? clarification
              : 'Your request has been saved. The owner can reply here.',
        });
        await expect(
          database.client.conversation.findUniqueOrThrow({
            where: { id: conversationId },
          }),
        ).resolves.toMatchObject({ mode: 'BOT' });
        const customer = await database.client.conversation.findUniqueOrThrow({
          where: { id: conversationId },
          select: { patient: { select: { name: true } } },
        });
        expect(customer.patient.name).toBeNull();
        expect(
          await database.client.portfolioInquiryEvent.count({
            where: { clinicId, sourceMessageId: turn.source },
          }),
        ).toBe(1);
        expect(
          await database.client.portfolioMeeting.count({ where: { clinicId } }),
        ).toBe(0);
        await expect(
          database.client.portfolioAiReplyAttempt.findFirstOrThrow({
            where: { clinicId, conversationId },
            orderBy: { createdAt: 'desc' },
          }),
        ).resolves.toMatchObject({
          replyOutcome:
            scenario === 'clarification'
              ? 'verified'
              : scenario === 'verifier-rejected'
                ? 'verification_rejected'
                : 'invalid_evidence',
        });
      } finally {
        vi.unstubAllGlobals();
        vi.unstubAllEnvs();
      }
    },
  );

  it.each([
    ['Can the owner confirm a quote for a website like amazon?', null],
    ['Mujhe flipkart jaisi website banwana h', 'flipkart jaisi website'],
    ['I want flipkart type website', 'flipkart type website'],
  ] as const)(
    'continues a website clarification for %s',
    async (followUp, reference) => {
      await setupContactJourney();
      // Other journeys deliberately create future/tied provider timestamps in
      // this shared conversation. Start this context test outside that history
      // window so those fixtures cannot displace its own delivered first reply.
      const historyBefore = new Date(Date.now() - 48 * 60 * 60_000);
      await database.client.message.updateMany({
        where: { clinicId, conversationId },
        data: { createdAt: historyBefore },
      });
      await database.client.conversation.update({
        where: { id: conversationId },
        data: { lastInboundAt: historyBefore },
      });
      await database.client.portfolioAssistant.update({
        where: { clinicId },
        data: { aiEnabled: true },
      });
      vi.stubEnv('PORTFOLIO_CONTEXTUAL_PLANNER_ENABLED', 'false');
      vi.stubEnv('OPENROUTER_API_KEY', 'local-integration-only');
      vi.stubEnv('OPENROUTER_MODEL', 'test/model');
      vi.stubEnv('PORTFOLIO_AI_CONTACT_ATTEMPTS_PER_MINUTE', '100');
      const clarification = 'What kind of website do you need?';
      const ownerReply =
        'The owner needs to confirm the scope for that website.';
      const expectedReply = reference
        ? `Which features of ${reference} would you like? You can also request a meeting.`
        : ownerReply;
      const model = vi.fn((_url: unknown, init?: RequestInit) => {
        const body = init?.body;
        if (typeof body !== 'string') throw new Error('Expected JSON body');
        const request = JSON.parse(body) as {
          response_format: { json_schema: { name: string } };
          messages: { content: string }[];
        };
        const content = request.messages[1]?.content;
        if (!content) throw new Error('Expected model input');
        const input = JSON.parse(content) as {
          question: string;
          priorConversation?: { role: string; text: string }[];
          ownerFollowUpRequired?: boolean;
          customerContext?: { requirement?: string };
          facts?: { id: number; answer: string }[];
        };
        const verification =
          request.response_format.json_schema.name ===
          'business_reply_verification';
        const isFollowUp = input.question === followUp;
        if (isFollowUp) {
          if (reference) {
            expect(input.customerContext?.requirement).toBe(reference);
            expect(input.facts?.find(({ id }) => id === 1)?.answer).toContain(
              'What would you like the project to achieve?',
            );
          }
          expect(input.priorConversation).toEqual(
            expect.arrayContaining([{ role: 'business', text: clarification }]),
          );
          if (verification && !reference)
            expect(input.ownerFollowUpRequired).toBe(true);
        }
        return Promise.resolve(
          Response.json({
            usage: { prompt_tokens: 10, completion_tokens: 10, cost: 0.001 },
            choices: [
              {
                finish_reason: 'stop',
                message: {
                  content: JSON.stringify(
                    verification
                      ? { supported: true }
                      : {
                          factIds: isFollowUp && reference ? [1] : [],
                          customerFactQuotes:
                            isFollowUp && reference ? [reference] : [],
                          reply: isFollowUp ? expectedReply : clarification,
                          complete: Boolean(isFollowUp && reference),
                          missingTopics:
                            isFollowUp && !reference ? [followUp] : [],
                          ownerFollowUpRequired: false,
                          requestCoverage: [
                            {
                              excerpt: input.question,
                              disposition: isFollowUp
                                ? reference
                                  ? 'CUSTOMER_FACT'
                                  : 'OWNER_REQUIRED'
                                : 'NEEDS_CLARIFICATION',
                              factIds: [],
                            },
                          ],
                        },
                  ),
                },
              },
            ],
          }),
        );
      });
      vi.stubGlobal('fetch', model);
      try {
        const before = http.requests.length;
        const first = await receiveContactText(
          'Can you help me build a website?',
        );
        if (!first.job) throw new Error('Expected first reply');
        await processor.process(first.job);
        const second = await receiveContactText(followUp);
        if (!second.job) throw new Error('Expected follow-up reply');
        await processor.process(second.job);
        await processor.process(second.job);
        expect(model).toHaveBeenCalledTimes(4);
        expect(http.requests).toHaveLength(before + 2);
        await expect(
          database.client.message.findUniqueOrThrow({
            where: { id: second.job.messageId },
          }),
        ).resolves.toMatchObject({ status: 'SENT', textBody: expectedReply });
        expect(
          await database.client.portfolioInquiryEvent.count({
            where: { clinicId, sourceMessageId: second.source },
          }),
        ).toBe(1);
        expect(
          await database.client.portfolioMeeting.count({ where: { clinicId } }),
        ).toBe(0);
        await expect(
          database.client.conversation.findUniqueOrThrow({
            where: { id: conversationId },
          }),
        ).resolves.toMatchObject({
          mode: 'BOT',
          botContextJson: {
            ...(reference
              ? {
                  customerMemory: {
                    requirement: { value: reference, source: second.source },
                  },
                }
              : {
                  pendingOwnerTopics: [
                    { excerpt: followUp, source: second.source },
                  ],
                }),
          },
        });
      } finally {
        vi.unstubAllGlobals();
        vi.unstubAllEnvs();
      }
    },
  );

  it.each(['publish', 'owner-edit'] as const)(
    'claims intent compilation once across workers and handles %s safely',
    async (scenario) => {
      await setupContactJourney();
      await database.client.portfolioAiReplyAttempt.deleteMany({
        where: { clinicId },
      });
      const now = new Date();
      const saved = await database.client.portfolioAssistant.update({
        where: { clinicId },
        data: {
          aiEnabled: true,
          businessInstructions:
            'Published fixture policy for customer questions.',
          intentCatalogJson: {},
          intentIndexWorkJson: {},
          intentIndexRequestedAt: now,
          intentIndexNextAttemptAt: now,
          intentIndexClaimedAt: null,
          intentIndexAttempts: 0,
        },
      });
      vi.stubEnv('OPENROUTER_API_KEY', 'local-integration-only');
      vi.stubEnv('OPENROUTER_MODEL', 'test/model');
      vi.stubEnv('PORTFOLIO_AI_CONTACT_ATTEMPTS_PER_MINUTE', '100');
      let release: () => void = () => undefined;
      let entered: () => void = () => undefined;
      const gate = new Promise<void>((resolve) => {
        release = resolve;
      });
      const started = new Promise<void>((resolve) => {
        entered = resolve;
      });
      const model = vi.fn(async (_url: unknown, init?: RequestInit) => {
        const request = JSON.parse(init?.body as string) as {
          messages: { content: string }[];
        };
        const { sources } = JSON.parse(
          request.messages[1]?.content ?? '{}',
        ) as { sources: { sourceFactId: number }[] };
        entered();
        await gate;
        return Response.json({
          usage: { prompt_tokens: 10, completion_tokens: 10, cost: 0.001 },
          choices: [
            {
              finish_reason: 'stop',
              message: {
                content: JSON.stringify({
                  intents: sources.map(({ sourceFactId }) => ({
                    sourceFactId,
                    name: 'Published fixture fact',
                    meaning: 'Customer asks about this owner-published source.',
                  })),
                }),
              },
            },
          ],
        });
      });
      vi.stubGlobal('fetch', model);
      try {
        const first = new PortfolioIntentIndexerService(database).reconcile(
          now,
        );
        await started;
        await new PortfolioIntentIndexerService(database).reconcile(now);
        expect(model).toHaveBeenCalledOnce();
        if (scenario === 'owner-edit') {
          await database.client.portfolioAssistant.update({
            where: { clinicId },
            data: {
              businessInstructions: 'Newer published policy.',
              intentIndexClaimedAt: null,
              intentIndexWorkJson: {},
              intentIndexRequestedAt: now,
              intentIndexNextAttemptAt: now,
            },
          });
        }
        release();
        await first;
        if (scenario === 'owner-edit') {
          await expect(
            database.client.portfolioAssistant.findUniqueOrThrow({
              where: { clinicId },
            }),
          ).resolves.toMatchObject({
            businessInstructions: 'Newer published policy.',
            intentCatalogJson: {},
            intentIndexWorkJson: {},
            intentIndexRequestedAt: now,
          });
        } else {
          for (let batch = 1; batch <= 8; batch++) {
            await new PortfolioIntentIndexerService(database).reconcile(
              new Date(now.getTime() + batch * 30_000),
            );
          }
          await expect(
            app.get(PortfolioAssistantService).get(clinicId, 'OWNER'),
          ).resolves.toMatchObject({ intentLearningStatus: 'READY' });
          await expect(
            database.client.portfolioAssistant.findUniqueOrThrow({
              where: { clinicId },
            }),
          ).resolves.toMatchObject({
            updatedAt: saved.updatedAt,
            intentIndexRequestedAt: null,
            intentIndexClaimedAt: null,
          });
        }
        const attempts = await database.client.portfolioAiReplyAttempt.findMany(
          { where: { clinicId } },
        );
        expect(attempts).toHaveLength(model.mock.calls.length);
        expect(
          attempts.every(
            (attempt) =>
              attempt.reservedCompletionTokens === 2400 &&
              attempt.finishedAt !== null &&
              attempt.meteredCalls === 1,
          ),
        ).toBe(true);
      } finally {
        release();
        vi.unstubAllGlobals();
        vi.unstubAllEnvs();
      }
    },
  );

  it('runs the default metered planner outside webhook locks and applies sourced meeting details once', async () => {
    await setupContactJourney();
    await database.client.portfolioAssistant.update({
      where: { clinicId },
      data: { aiEnabled: true },
    });
    vi.stubEnv('PORTFOLIO_CONTEXTUAL_PLANNER_ENABLED', undefined);
    vi.stubEnv('OPENROUTER_API_KEY', 'local-integration-only');
    vi.stubEnv('OPENROUTER_MODEL', 'test/model');
    vi.stubEnv('PORTFOLIO_AI_CONTACT_ATTEMPTS_PER_MINUTE', '100');
    const model = vi.fn(async (_url: unknown, init?: RequestInit) => {
      const body = JSON.parse(init?.body as string) as {
        response_format: { json_schema: { name: string } };
        messages: { content: string }[];
      };
      let content: object;
      if (
        body.response_format.json_schema.name === 'portfolio_turn_understanding'
      ) {
        // This independent transaction would time out if model I/O held the
        // webhook's tenant lock. No external provider or production data is used.
        await database.client.$transaction(async (tx) => {
          await tx.$executeRaw`SET LOCAL lock_timeout = '500ms'`;
          await tx.$queryRaw`SELECT id FROM clinics WHERE id = ${clinicId}::uuid FOR UPDATE`;
        });
        content = {
          intent: 'BOOK',
          customerName: { value: 'Ravi', evidence: 'My name is Ravi' },
          businessName: { value: 'Acme', evidence: 'my business is Acme' },
          serviceInterest: null,
          requirement: null,
        };
      } else if (
        body.response_format.json_schema.name === 'business_reply_verification'
      ) {
        content = { supported: true };
      } else {
        const input = JSON.parse(body.messages[1]?.content ?? '{}') as {
          facts: { id: number; answer: string }[];
          requiredRequestSegments: string[];
        };
        content = {
          factIds: [input.facts[0]?.id],
          reply: input.facts[0]?.answer,
          complete: true,
          requestCoverage: input.requiredRequestSegments.map(
            (excerpt, index) => ({
              excerpt,
              disposition: index < 2 ? 'CUSTOMER_FACT' : 'ANSWERED',
              factIds: index < 2 ? [] : [input.facts[0]?.id],
            }),
          ),
        };
      }
      return Response.json({
        usage: { prompt_tokens: 20, completion_tokens: 10, cost: 0.001 },
        choices: [
          {
            finish_reason: 'stop',
            message: { content: JSON.stringify(content) },
          },
        ],
      });
    });
    vi.stubGlobal('fetch', model);
    try {
      const turn = await receiveContactText(
        'My name is Ravi and my business is Acme. Can you schedule the appointment tomorrow at 12 pm?',
      );
      if (!turn.job) throw new Error('Expected a planned workflow message.');
      await processor.process(turn.job);
      await processor.process(turn.job);
      expect(model).toHaveBeenCalledTimes(3);
      await expect(
        database.client.conversation.findUniqueOrThrow({
          where: { id: conversationId },
        }),
      ).resolves.toMatchObject({
        mode: 'BOT',
        botContextJson: {
          stage: 'INQUIRY_DETAILS',
          inquiryName: 'Ravi',
          inquiryCompany: 'Acme',
          inquiryPreference: { from: 720 },
          customerMemory: {
            businessName: { value: 'Acme', source: turn.source },
          },
        },
      });
      expect(
        await database.client.portfolioMeeting.count({ where: { clinicId } }),
      ).toBe(0);
      await expect(
        database.client.message.findUniqueOrThrow({
          where: { id: turn.job.messageId },
        }),
      ).resolves.toMatchObject({ status: 'SENT' });
      const attempt =
        await database.client.portfolioAiReplyAttempt.findFirstOrThrow({
          where: { clinicId, conversationId, providerCalls: 1 },
          orderBy: { createdAt: 'desc' },
        });
      expect(attempt.finishedAt).not.toBeNull();
      expect(attempt.meteredCalls).toBe(1);
    } finally {
      vi.unstubAllEnvs();
      vi.unstubAllGlobals();
    }
  });

  it('delivers verified workflow intake clarification with priorConversation context and Hinglish booking routing', async () => {
    await setupContactJourney();
    await database.client.portfolioAssistant.update({
      where: { clinicId },
      data: {
        aiEnabled: true,
        fallbackText: 'Owner custom fallback should not trigger here.',
      },
    });
    const clarificationText = 'What kind of website do you need?';
    await database.client.message.create({
      data: {
        clinicId,
        conversationId,
        direction: 'OUTBOUND',
        senderType: 'BOT',
        messageType: 'TEXT',
        textBody: clarificationText,
        status: 'SENT',
        providerMessageId: 'wamid.prior.bot.clarify',
        createdAt: new Date(Date.now() - 60_000),
      },
    });
    vi.stubEnv('PORTFOLIO_CONTEXTUAL_PLANNER_ENABLED', 'false');
    vi.stubEnv('OPENROUTER_API_KEY', 'local-integration-only');
    vi.stubEnv('OPENROUTER_MODEL', 'test/model');
    vi.stubEnv('PORTFOLIO_AI_CONTACT_ATTEMPTS_PER_MINUTE', '100');
    const verifiedReply =
      'Saved Vijay sales (flipkart likes website). Share key marketplace features you need or reply yes to request a meeting.';
    let capturedGeneration: {
      priorConversation?: { role: string; text: string }[];
      missingTopicsEnum?: string[];
    } = {};
    const model = vi.fn((_url: unknown, init?: RequestInit) => {
      const body = JSON.parse(init?.body as string) as {
        response_format: {
          json_schema: {
            name: string;
            schema: {
              properties: {
                missingTopics?: { items?: { enum?: string[] } };
              };
            };
          };
        };
        messages: { content: string }[];
      };
      if (
        body.response_format.json_schema.name === 'business_reply_verification'
      ) {
        return Promise.resolve(
          Response.json({
            choices: [
              {
                finish_reason: 'stop',
                message: {
                  content: JSON.stringify({
                    supported: true,
                    reason: 'supported',
                  }),
                },
              },
            ],
          }),
        );
      }
      const promptInput = JSON.parse(body.messages[1]?.content ?? '{}') as {
        priorConversation?: { role: string; text: string }[];
      };
      const missingTopicsEnum =
        body.response_format.json_schema.schema.properties.missingTopics?.items
          ?.enum;
      capturedGeneration = {
        ...(promptInput.priorConversation
          ? { priorConversation: promptInput.priorConversation }
          : {}),
        ...(missingTopicsEnum ? { missingTopicsEnum } : {}),
      };
      return Promise.resolve(
        Response.json({
          choices: [
            {
              finish_reason: 'stop',
              message: {
                content: JSON.stringify({
                  factIds: [1],
                  reply: verifiedReply,
                  complete: false,
                  missingTopics: ['I am looking for flipkart likes website'],
                  matchedIntentIds: [],
                  ownerFollowUpRequired: false,
                  customerFactQuotes: ['Vijay sales'],
                  requestCoverage: [
                    {
                      excerpt: 'My business name is Vijay sales',
                      disposition: 'CUSTOMER_FACT',
                      factIds: [],
                    },
                    {
                      excerpt: 'I am looking for flipkart likes website',
                      disposition: 'NEEDS_CLARIFICATION',
                      factIds: [],
                    },
                  ],
                }),
              },
            },
          ],
        }),
      );
    });
    vi.stubGlobal('fetch', model);
    try {
      const intakeTurn = await receiveContactText(
        'My business name is Vijay sales , and I am looking for flipkart likes website',
      );
      if (!intakeTurn.job) throw new Error('Expected a queued workflow reply.');
      await processor.process(intakeTurn.job);
      await processor.process(intakeTurn.job);
      expect(model).toHaveBeenCalledTimes(2);
      expect(capturedGeneration.priorConversation).toContainEqual({
        role: 'business',
        text: clarificationText,
      });
      expect(capturedGeneration.missingTopicsEnum).toEqual([
        'My business name is Vijay sales',
        'I am looking for flipkart likes website',
      ]);
      await expect(
        database.client.message.findUniqueOrThrow({
          where: { id: intakeTurn.job.messageId },
        }),
      ).resolves.toMatchObject({
        status: 'SENT',
        textBody: verifiedReply,
      });
      await expect(
        database.client.conversation.findUniqueOrThrow({
          where: { id: conversationId },
        }),
      ).resolves.toMatchObject({
        mode: 'BOT',
        botContextJson: {
          pendingOffer: { kind: 'MEETING_REQUEST' },
          customerMemory: {
            businessName: { value: 'Vijay sales', source: intakeTurn.source },
          },
        },
      });
      const bookingTurn = await receiveContactText(
        'Bs mujhe apne owner se meeting karwa dijiye',
      );
      if (!bookingTurn.job)
        throw new Error('Expected a booking workflow turn.');
      await expect(
        database.client.conversation.findUniqueOrThrow({
          where: { id: conversationId },
        }),
      ).resolves.toMatchObject({
        mode: 'BOT',
        botContextJson: { stage: 'INQUIRY_NAME' },
      });
    } finally {
      vi.unstubAllEnvs();
      vi.unstubAllGlobals();
    }
  });

  it.each(['tied-source', 'revision', 'tenant'] as const)(
    'rejects a stale contextual plan under the webhook lock: %s',
    async (kind) => {
      await setupContactJourney();
      const planner = vi.spyOn(app.get(PortfolioTurnPlannerService), 'prepare');
      let proposedSource = '';
      planner.mockImplementation(async (input) => {
        proposedSource = input.sourceMessageId;
        const conversation =
          await database.client.conversation.findUniqueOrThrow({
            where: { id: conversationId },
          });
        const latest = await latestPortfolioInbound(
          database.client,
          clinicId,
          conversationId,
        );
        return {
          clinicId: kind === 'tenant' ? otherClinicId : clinicId,
          sourceMessageId: input.sourceMessageId,
          conversationId,
          observedLastInboundAt:
            conversation.lastInboundAt?.toISOString() ?? null,
          observedLastInboundSource:
            kind === 'tied-source'
              ? 'wamid.wrong-same-timestamp'
              : (latest?.providerMessageId ?? null),
          observedAutomationRevision:
            kind === 'revision'
              ? conversation.automationRevision - 1
              : conversation.automationRevision,
          intent: 'BOOK',
          facts: {},
        };
      });
      try {
        await expect(
          receiveContactText('Could you please make my appointment?'),
        ).rejects.toMatchObject({ code: 'STALE_CONVERSATION_PLAN' });
        expect(
          await database.client.message.count({
            where: { clinicId, providerMessageId: proposedSource },
          }),
        ).toBe(0);
        expect(
          await database.client.portfolioMeeting.count({ where: { clinicId } }),
        ).toBe(0);
      } finally {
        planner.mockRestore();
      }
    },
  );

  it('answers transliterated questions and records AI timeouts and limits without disabling automation', async () => {
    const published = 'We build business websites and customer-support tools.';
    vi.stubEnv('PORTFOLIO_CONTEXTUAL_PLANNER_ENABLED', 'false');
    vi.stubEnv('OPENROUTER_API_KEY', 'local-integration-only');
    vi.stubEnv('OPENROUTER_MODEL', 'test/model');
    vi.stubEnv('PORTFOLIO_AI_CONTACT_ATTEMPTS_PER_MINUTE', '100');
    const model = vi.fn((_url: unknown, init?: RequestInit) => {
      if (typeof init?.body !== 'string')
        throw new Error('Expected a model request.');
      const payload = JSON.parse(init.body) as {
        response_format: { json_schema: { name: string } };
        messages: { content: string }[];
      };
      const supplied = JSON.parse(payload.messages[1]?.content ?? '{}') as {
        facts?: { id: number; answer: string }[];
      };
      const source = supplied.facts?.find((fact) => fact.answer === published);
      const result =
        payload.response_format.json_schema.name ===
        'business_reply_verification'
          ? { supported: true }
          : { factIds: [source?.id ?? 1], reply: published, complete: true };
      return Promise.resolve(
        Response.json({
          usage: { prompt_tokens: 30, completion_tokens: 5, cost: 0.001 },
          choices: [
            {
              finish_reason: 'stop',
              message: { content: JSON.stringify(result) },
            },
          ],
        }),
      );
    });
    vi.stubGlobal('fetch', model);
    try {
      await database.client.clinic.update({
        where: { id: clinicId },
        data: { businessWorkspace: true, portfolioActivatedAt: new Date() },
      });
      await database.client.portfolioProfile.upsert({
        where: { clinicId },
        create: {
          clinicId,
          ownerName: 'Fixture owner',
          category: 'OTHER',
          description: published,
        },
        update: { description: published },
      });
      await database.client.portfolioAssistant.upsert({
        where: { clinicId },
        create: {
          clinicId,
          aiEnabled: true,
          welcomeText: 'Welcome!',
          fallbackText: defaultBusinessAssistantText.fallbackText,
          itemsJson: [],
        },
        update: {
          aiEnabled: true,
          fallbackText: defaultBusinessAssistantText.fallbackText,
        },
      });
      await database.client.conversation.update({
        where: { id: conversationId },
        data: { mode: 'BOT', botState: 'PORTFOLIO_MENU', botContextJson: {} },
      });
      async function receive(text: string) {
        const latest = await database.client.conversation.findUniqueOrThrow({
          where: { id: conversationId },
        });
        const occurredAt = new Date(
          Math.max(Date.now(), latest.lastInboundAt?.getTime() ?? 0) + 1,
        );
        const source = `wamid.ai-reliability.${randomUUID()}`;
        const event = await database.client.webhookEvent.create({
          data: {
            clinicId,
            eventKey: source,
            payloadHash: randomUUID().replaceAll('-', ''),
            provider: META_PROVIDER_NAME,
            receivedAt: occurredAt,
            whatsappConnectionId: connectionId,
            payloadJson: {
              type: 'INBOUND_MESSAGE',
              providerEventId: source,
              phoneNumberId: '800000000001',
              fromE164: '+14155550100',
              occurredAt: occurredAt.toISOString(),
              content: { type: 'TEXT', text },
            },
          },
        });
        const previousJobs = new Set(queue.jobs.keys());
        await webhookProcessor.process({
          clinicId,
          webhookEventId: event.id,
          whatsappConnectionId: connectionId,
        });
        const job = [...queue.jobs.values()].find(
          (candidate) => !previousJobs.has(candidate.messageId),
        );
        if (!job) throw new Error('Expected a queued AI question.');
        return job;
      }
      const requests = http.requests.length;
      const question = await receive('Ap kya kam karte ho');
      await processor.process(question);
      await processor.process(question);
      expect(model).toHaveBeenCalledTimes(2);
      expect(http.requests).toHaveLength(requests + 1);
      await expect(
        database.client.message.findUniqueOrThrow({
          where: { id: question.messageId },
        }),
      ).resolves.toMatchObject({ status: 'SENT', textBody: published });
      // Read real persisted history, excluding stale, outbound and other-chat
      // text, then redact and bound it for both independent model requests.
      const currentConversation =
        await database.client.conversation.findUniqueOrThrow({
          where: { id: conversationId },
        });
      const otherConversation = await database.client.conversation.create({
        data: {
          clinicId,
          patientId: currentConversation.patientId,
          whatsappPhoneNumberId: '800000000002',
        },
      });
      const historyTime =
        Math.max(
          Date.now(),
          currentConversation.lastInboundAt?.getTime() ?? 0,
        ) + 5000;
      try {
        await database.client.message.createMany({
          data: [
            ...Array.from({ length: 4 }, (_, index) => ({
              textBody: `Business websites requirement ${String(index)}: buyer@example.test +919876543210 ${'x'.repeat(300)}`,
              createdAt: new Date(historyTime - 4000 + index * 1000),
              conversationId,
              direction: 'INBOUND' as const,
            })),
            {
              textBody: 'STALE_SECRET',
              createdAt: new Date(historyTime - 25 * 60 * 60_000),
              conversationId,
              direction: 'INBOUND' as const,
            },
            {
              textBody: 'OUTBOUND_SECRET',
              createdAt: new Date(historyTime),
              conversationId,
              direction: 'OUTBOUND' as const,
            },
            {
              textBody: 'OTHER_CHAT_SECRET',
              createdAt: new Date(historyTime),
              conversationId: otherConversation.id,
              direction: 'INBOUND' as const,
            },
          ].map((message) => ({
            ...message,
            clinicId,
            providerMessageId: `wamid.context.${randomUUID()}`,
            senderType: 'PATIENT' as const,
            messageType: 'TEXT' as const,
            status: 'DELIVERED' as const,
          })),
        });
        await database.client.conversation.update({
          where: { id: conversationId },
          data: { lastInboundAt: new Date(historyTime) },
        });
        const followUp = await receive('Iski pricing kitni hai?');
        const callsBefore = model.mock.calls.length;
        await processor.process(followUp);
        expect(model).toHaveBeenCalledTimes(callsBefore + 2);
        for (const [, init] of model.mock.calls.slice(callsBefore)) {
          const payload = JSON.parse(init?.body as string) as {
            messages: { content: string }[];
          };
          const supplied = JSON.parse(payload.messages[1]?.content ?? '{}') as {
            priorCustomerMessages: string[];
          };
          expect(supplied.priorCustomerMessages).toHaveLength(3);
          supplied.priorCustomerMessages.forEach((text, index) => {
            expect(text).toContain(
              `Business websites requirement ${String(index + 1)}`,
            );
            expect(text).toContain('[email] [number]');
            expect(text.length).toBeLessThanOrEqual(240);
          });
          expect(payload.messages[1]?.content).not.toMatch(
            /STALE_SECRET|OTHER_CHAT_SECRET|buyer@example|919876543210/,
          );
        }
      } finally {
        await database.client.conversation.delete({
          where: { id: otherConversation.id },
        });
      }
      const delayed = await receive('Aap kaun sa kaam karte hain');
      const verification = new AbortController();
      const timer = vi
        .spyOn(AbortSignal, 'timeout')
        .mockImplementationOnce(() => new AbortController().signal)
        .mockImplementationOnce(() => verification.signal);
      model
        .mockImplementationOnce((_url, init) => {
          if (typeof init?.body !== 'string') throw new Error('Expected JSON.');
          const request = JSON.parse(init.body) as {
            messages: { content: string }[];
          };
          const body = JSON.parse(request.messages[1]?.content ?? '{}') as {
            facts: { id: number; answer: string }[];
          };
          const source = body.facts.find((fact) => fact.answer === published);
          return Promise.resolve(
            Response.json({
              choices: [
                {
                  finish_reason: 'stop',
                  message: {
                    content: JSON.stringify({
                      factIds: [source?.id ?? 1],
                      reply: published,
                      complete: true,
                    }),
                  },
                },
              ],
            }),
          );
        })
        .mockImplementationOnce(() => {
          verification.abort();
          return Promise.resolve(
            Response.json({
              choices: [
                {
                  finish_reason: 'stop',
                  message: { content: JSON.stringify({ supported: true }) },
                },
              ],
            }),
          );
        });
      try {
        await processor.process(delayed);
      } finally {
        timer.mockRestore();
      }
      await expect(
        database.client.message.findUniqueOrThrow({
          where: { id: delayed.messageId },
        }),
      ).resolves.toMatchObject({
        status: 'FAILED',
        textBody: null,
        failureCode: 'BUSINESS_AI_DEADLINE',
      });
      await expect(
        database.client.conversation.findUniqueOrThrow({
          where: { id: conversationId },
        }),
      ).resolves.toMatchObject({ mode: 'BOT' });
      expect(http.requests).toHaveLength(requests + 2);
      vi.stubEnv('PORTFOLIO_AI_DAILY_ATTEMPTS', '0');
      const blocked = await receive('Aap kis tarah ka kaam karte hain');
      const calls = model.mock.calls.length;
      await processor.process(blocked);
      expect(model).toHaveBeenCalledTimes(calls);
      await expect(
        database.client.message.findUniqueOrThrow({
          where: { id: blocked.messageId },
        }),
      ).resolves.toMatchObject({
        status: 'FAILED',
        textBody: null,
        failureCode: 'BUSINESS_AI_BUDGET_UNAVAILABLE',
      });
      await expect(
        database.client.conversation.findUniqueOrThrow({
          where: { id: conversationId },
        }),
      ).resolves.toMatchObject({ mode: 'BOT' });
    } finally {
      vi.unstubAllEnvs();
      vi.unstubAllGlobals();
    }
  });

  it('enforces bookable timing checks, Hinglish owner+booking flow, and provider-vs-customer business isolation in PostgreSQL', async () => {
    await setupContactJourney();
    const originalClinic = await database.client.clinic.findUniqueOrThrow({
      where: { id: clinicId },
      select: { name: true },
    });
    const typeId = randomUUID();
    const emptyCalendarPolicy = {
      businessId: clinicId,
      mode: 'INSTANT',
      timezone: 'UTC',
      bufferBeforeMinutes: 0,
      bufferAfterMinutes: 0,
      minimumNoticeMinutes: 60,
      maximumAdvanceDays: 30,
      meetingTypes: [
        { id: typeId, name: 'Consultation', durationMinutes: 30, active: true },
      ],
      weeklyHours: Array.from({ length: 7 }, (_, weekday) => ({
        weekday,
        windows: [],
        breaks: [],
      })),
      closedDates: [],
      updatedAt: new Date().toISOString(),
    };
    const openCalendarPolicy = {
      ...emptyCalendarPolicy,
      mode: 'OWNER_APPROVAL',
      weeklyHours: Array.from({ length: 7 }, (_, weekday) => ({
        weekday,
        windows: [{ startMinute: 540, endMinute: 1020 }],
        breaks: [],
      })),
    };
    await database.client.clinic.update({
      where: { id: clinicId },
      data: { name: 'Studio Vertex' },
    });
    await database.client.portfolioProfile.upsert({
      where: { clinicId },
      create: {
        clinicId,
        ownerName: 'Kiran Patel',
        category: 'OTHER',
        description: 'Custom software engineering',
      },
      update: {
        ownerName: 'Kiran Patel',
        description: 'Custom software engineering',
      },
    });
    await database.client.portfolioAssistant.update({
      where: { clinicId },
      data: {
        aiEnabled: true,
        fallbackText: 'The owner can assist you here.',
      },
    });
    await database.client.portfolioCalendar.create({
      data: {
        clinicId,
        timezone: 'UTC',
        policyJson: emptyCalendarPolicy,
      },
    });
    const conv = await database.client.conversation.findUniqueOrThrow({
      where: { id: conversationId },
      select: { patientId: true },
    });
    await database.client.patient.update({
      where: { id: conv.patientId },
      data: { name: 'Customer A' },
    });
    await database.client.conversation.update({
      where: { id: conversationId },
      data: {
        mode: 'BOT',
        botState: 'PORTFOLIO_MENU',
        botContextJson: {
          flow: 'BUSINESS_WHATSAPP_V1',
          stage: 'MENU',
          customerMemory: {
            businessName: {
              value: 'Studio Vertex',
              source: 'wamid.stale.poison',
            },
          },
          updatedAt: new Date().toISOString(),
        },
      },
    });

    vi.stubEnv('PORTFOLIO_CONTEXTUAL_PLANNER_ENABLED', 'false');
    vi.stubEnv('OPENROUTER_API_KEY', 'local-integration-only');
    vi.stubEnv('OPENROUTER_MODEL', 'test/model');
    vi.stubEnv('PORTFOLIO_AI_CONTACT_ATTEMPTS_PER_MINUTE', '100');

    let nextMisattribute = false;
    const seenPayloads: Record<string, unknown>[] = [];
    const model = vi.fn((_url: unknown, init?: RequestInit) => {
      const payload = JSON.parse(init?.body as string) as {
        response_format: { json_schema: { name: string } };
        messages: { content: string }[];
      };
      const supplied = JSON.parse(
        payload.messages[1]?.content ?? '{}',
      ) as Record<string, unknown> & {
        facts?: { id: number; answer: string }[];
        requiredRequestSegments?: string[];
        question?: string;
      };
      seenPayloads.push({
        schema: payload.response_format.json_schema.name,
        ...supplied,
      });

      let result: object;
      if (
        payload.response_format.json_schema.name ===
        'business_reply_verification'
      ) {
        result = { supported: true, reason: 'supported' };
      } else if (nextMisattribute) {
        result = {
          factIds: [1],
          reply: 'Aapka business Studio Vertex hai.',
          complete: true,
          requestCoverage: [
            {
              excerpt: supplied.question ?? '',
              disposition: 'ANSWERED',
              factIds: [1],
            },
          ],
        };
      } else {
        const workflowAnswer = supplied.facts?.[0]?.answer ?? '';
        const isFaqQuestion = (supplied.question ?? '').includes('kaise hai');
        result = {
          factIds: [1],
          reply: isFaqQuestion
            ? 'Studio Vertex hamare business ka naam hai; aapke business ka naam abhi save nahi hai.'
            : workflowAnswer,
          complete: !workflowAnswer.includes('Choose a meeting type'),
          missingTopics: [],
          ownerFollowUpRequired: false,
          requestCoverage: (
            supplied.requiredRequestSegments ?? [supplied.question ?? '']
          ).map((excerpt) => ({
            excerpt,
            disposition: 'ANSWERED',
            factIds: [1],
          })),
        };
      }
      return Promise.resolve(
        Response.json({
          usage: { prompt_tokens: 25, completion_tokens: 15, cost: 0.001 },
          choices: [
            {
              finish_reason: 'stop',
              message: { content: JSON.stringify(result) },
            },
          ],
        }),
      );
    });
    vi.stubGlobal('fetch', model);

    try {
      const unconfigured = await receiveContactText(
        'Apke owner ka name kya hai mujhe appointment milne ka book kar do',
      );
      if (!unconfigured.job) {
        throw new Error('Expected outbound job for unconfigured timing turn.');
      }
      await processor.process(unconfigured.job);

      await expect(
        database.client.portfolioInquiryEvent.findUniqueOrThrow({
          where: {
            clinicId_sourceMessageId: {
              clinicId,
              sourceMessageId: unconfigured.source,
            },
          },
          include: { inquiry: true },
        }),
      ).resolves.toMatchObject({
        content:
          'Apke owner ka name kya hai mujhe appointment milne ka book kar do',
        inquiry: {
          subject: 'Meeting request (booking timings not configured)',
        },
      });

      await expect(
        database.client.message.findUniqueOrThrow({
          where: { id: unconfigured.job.messageId },
        }),
      ).resolves.toMatchObject({
        status: 'SENT',
        textBody: expect.stringMatching(
          /leave a meeting request for the owner to review[\s\S]*Kiran Patel/,
        ) as unknown,
      });

      await database.client.portfolioCalendar.update({
        where: { clinicId },
        data: { policyJson: openCalendarPolicy },
      });
      await database.client.conversation.update({
        where: { id: conversationId },
        data: { mode: 'BOT', botState: 'PORTFOLIO_MENU', botContextJson: {} },
      });

      const configured = await receiveContactText(
        'Apke owner ka name kya hai mujhe appointment milne ka book kar do',
      );
      if (!configured.job) {
        throw new Error('Expected outbound job for configured timing turn.');
      }
      await processor.process(configured.job);

      await expect(
        database.client.message.findUniqueOrThrow({
          where: { id: configured.job.messageId },
        }),
      ).resolves.toMatchObject({
        status: 'SENT',
        textBody: expect.stringMatching(
          /Consultation[\s\S]*Which day would you like to meet\?[\s\S]*Kiran Patel/,
        ) as unknown,
      });

      for (const message of [
        'Yes I want a meeting',
        'Yes please request a meeting',
        'Website discussion',
        'Meeting',
        'Tommorow at 3 PM',
        'Please schedule meeting Tommorow at 3 pm',
      ]) {
        const turn = await receiveContactText(message);
        if (!turn.job) throw new Error('Expected a booking workflow reply.');
        await processor.process(turn.job);
        const isDate = message.includes('Tommorow');
        await expect(
          database.client.message.findUniqueOrThrow({
            where: { id: turn.job.messageId },
          }),
        ).resolves.toMatchObject({
          status: 'SENT',
          textBody: expect.stringContaining(
            isDate ? '1. 3:00 PM' : 'day',
          ) as unknown,
        });
        await expect(
          database.client.conversation.findUniqueOrThrow({
            where: { id: conversationId },
          }),
        ).resolves.toMatchObject({
          botContextJson: {
            stage: isDate ? 'SLOT' : 'DATE',
            meetingTypeId: typeId,
          },
        });
      }

      await database.client.conversation.update({
        where: { id: conversationId },
        data: {
          botState: 'PORTFOLIO_MENU',
          botContextJson: {
            flow: 'BUSINESS_WHATSAPP_V1',
            stage: 'MENU',
            updatedAt: new Date().toISOString(),
            customerMemory: {
              businessName: {
                value: 'DMT',
                source: 'wamid.saved-customer-company',
              },
            },
          },
        },
      });
      const direct = await receiveContactText(
        'Please schedule meeting Tommorow at 3 pm',
      );
      if (!direct.job)
        throw new Error('Expected an immediate availability reply.');
      await processor.process(direct.job);
      await expect(
        database.client.message.findUniqueOrThrow({
          where: { id: direct.job.messageId },
        }),
      ).resolves.toMatchObject({
        status: 'SENT',
        textBody: expect.stringContaining('1. 3:00 PM') as unknown,
      });
      expect(
        await database.client.portfolioMeeting.count({
          where: { clinicId, meetingTypeId: typeId },
        }),
      ).toBe(0);
      const unavailableDate = new Date(direct.occurredAt);
      unavailableDate.setUTCDate(unavailableDate.getUTCDate() + 1);
      const unavailableDay = unavailableDate.toISOString().slice(0, 10);
      await database.client.portfolioCalendar.update({
        where: { clinicId },
        data: {
          policyJson: { ...openCalendarPolicy, closedDates: [unavailableDay] },
        },
      });
      const nextDay = new Date(unavailableDate);
      nextDay.setUTCDate(nextDay.getUTCDate() + 1);
      const alternativeInstant = `${nextDay.toISOString().slice(0, 10)}T15:00:00.000Z`;
      const unavailable = await receiveContactText('Tommorow at 3pm');
      if (!unavailable.job) throw new Error('Expected next-day alternatives.');
      await processor.process(unavailable.job);
      await expect(
        database.client.message.findUniqueOrThrow({
          where: { id: unavailable.job.messageId },
        }),
      ).resolves.toMatchObject({
        status: 'SENT',
        textBody: expect.stringMatching(
          /No openings on[\s\S]*next available options[\s\S]*1\. 3:00 PM/,
        ) as unknown,
      });
      await expect(
        database.client.conversation.findUniqueOrThrow({
          where: { id: conversationId },
        }),
      ).resolves.toMatchObject({
        botContextJson: {
          stage: 'SLOT',
          date: alternativeInstant.slice(0, 10),
          slotChoices: [alternativeInstant],
        },
      });
      for (const [message, nextPrompt] of [
        ['1', 'What email address'],
        ['customer@example.com', 'What would you like to discuss?'],
        ['Website discussion', 'until the business owner approves it'],
      ] as const) {
        const turn = await receiveContactText(message);
        if (!turn.job) throw new Error('Expected a booking intake reply.');
        await processor.process(turn.job);
        await processor.process(turn.job);
        const delivered = await database.client.message.findUniqueOrThrow({
          where: { id: turn.job.messageId },
        });
        expect(delivered).toMatchObject({
          status: 'SENT',
          textBody: expect.stringContaining(nextPrompt) as unknown,
        });
        if (message === 'customer@example.com')
          expect(delivered.textBody).not.toContain('include its name');
      }
      await expect(
        database.client.portfolioMeeting.findMany({
          where: { clinicId, meetingTypeId: typeId },
          select: {
            status: true,
            purpose: true,
            customerName: true,
            startsAt: true,
          },
        }),
      ).resolves.toEqual([
        {
          status: 'PENDING',
          purpose: 'Website discussion',
          customerName: 'Customer A',
          startsAt: new Date(alternativeInstant),
        },
      ]);

      await database.client.conversation.update({
        where: { id: conversationId },
        data: {
          mode: 'BOT',
          botState: 'PORTFOLIO_MENU',
          botContextJson: {
            flow: 'BUSINESS_WHATSAPP_V1',
            stage: 'MENU',
            customerMemory: {
              businessName: { value: 'Studio Vertex', source: 'wamid.stale.2' },
            },
            updatedAt: new Date().toISOString(),
          },
        },
      });
      nextMisattribute = true;
      const blocked = await receiveContactText(
        'To mere business ka name Studio Vertex kaise hai ?',
      );
      if (!blocked.job) {
        throw new Error('Expected outbound job for misattribution check.');
      }
      await processor.process(blocked.job);
      const afterBlockedConv =
        await database.client.conversation.findUniqueOrThrow({
          where: { id: conversationId },
          select: { botContextJson: true },
        });
      expect(JSON.stringify(afterBlockedConv.botContextJson)).not.toContain(
        'Studio Vertex',
      );

      await expect(
        database.client.message.findUniqueOrThrow({
          where: { id: blocked.job.messageId },
        }),
      ).resolves.toMatchObject({
        status: 'SENT',
        textBody: 'The owner can assist you here.',
      });

      nextMisattribute = false;
      const clarified = await receiveContactText(
        'To mere business ka name Studio Vertex kaise hai ?',
      );
      if (!clarified.job) {
        throw new Error('Expected outbound job for clarification check.');
      }
      await processor.process(clarified.job);

      await expect(
        database.client.message.findUniqueOrThrow({
          where: { id: clarified.job.messageId },
        }),
      ).resolves.toMatchObject({
        status: 'SENT',
        textBody:
          'Studio Vertex hamare business ka naam hai; aapke business ka naam abhi save nahi hai.',
      });

      const clarifyGen = seenPayloads.find(
        (entry) =>
          entry.schema === 'grounded_business_reply' &&
          typeof entry.question === 'string' &&
          entry.question.includes('kaise hai'),
      );
      expect(clarifyGen?.providerBusiness).toMatchObject({
        name: 'Studio Vertex',
        ownerName: 'Kiran Patel',
      });
      expect(clarifyGen?.customerContext).toMatchObject({
        name: 'Customer A',
        businessName: null,
      });
      for (const question of ['Do you know my name', 'Do you know me ?']) {
        const message = await receiveContactText(question);
        if (!message.job) throw new Error('Expected a saved-name response.');
        await processor.process(message.job);
        await expect(
          database.client.message.findUniqueOrThrow({
            where: { id: message.job.messageId },
          }),
        ).resolves.toMatchObject({
          status: 'SENT',
          textBody: 'I have your name as Customer A.',
        });
        expect(
          await database.client.portfolioInquiryEvent.count({
            where: { clinicId, sourceMessageId: message.source },
          }),
        ).toBe(0);
      }
      const namePrompt = seenPayloads.find(
        (entry) =>
          entry.schema === 'grounded_business_reply' &&
          entry.question === 'Do you know my name',
      );
      expect(namePrompt?.facts).toEqual([
        expect.objectContaining({
          id: 1,
          answer: 'I have your name as Customer A.',
        }),
      ]);
      expect(namePrompt).not.toHaveProperty('providerBusiness');
      expect(namePrompt).not.toHaveProperty('priorConversation');
      const { patientId } =
        await database.client.conversation.findUniqueOrThrow({
          where: { id: conversationId },
          select: { patientId: true },
        });
      await database.client.patient.update({
        where: { id: patientId },
        data: { name: null },
      });
      try {
        const unknown = await receiveContactText('Do you know me?');
        if (!unknown.job)
          throw new Error('Expected an honest missing-name response.');
        await processor.process(unknown.job);
        await expect(
          database.client.message.findUniqueOrThrow({
            where: { id: unknown.job.messageId },
          }),
        ).resolves.toMatchObject({
          status: 'SENT',
          textBody: expect.stringContaining(
            'I don’t have your name saved yet',
          ) as unknown,
        });
        expect(
          await database.client.portfolioInquiryEvent.count({
            where: { clinicId, sourceMessageId: unknown.source },
          }),
        ).toBe(0);
      } finally {
        await database.client.patient.update({
          where: { id: patientId },
          data: { name: 'Customer A' },
        });
      }
    } finally {
      vi.unstubAllEnvs();
      vi.unstubAllGlobals();
      await database.client.portfolioMeeting.deleteMany({
        where: { clinicId, meetingTypeId: typeId },
      });
      await database.client.portfolioCalendar.deleteMany({
        where: { clinicId },
      });
      await database.client.portfolioInquiry.deleteMany({
        where: { clinicId },
      });
      await database.client.clinic.update({
        where: { id: clinicId },
        data: { name: originalClinic.name },
      });
    }
  });
});
