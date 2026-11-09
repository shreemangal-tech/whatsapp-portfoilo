import { createHmac, randomUUID } from 'node:crypto';

import type { INestApplication, MessageEvent } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { AppModule } from '../src/app.module.js';
import { configureApplication } from '../src/app.setup.js';
import { DatabaseService } from '../src/database/database.service.js';
import {
  CONVERSATION_LIVE_EVENT_BUS,
  type ConversationLiveEventBus,
} from '../src/live-events/conversation-live-events.service.js';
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
import { OutboundMessageProcessor } from '../src/whatsapp/outbound/outbound-message-processor.service.js';
import { WebhookEventProcessor } from '../src/whatsapp/processing/webhook-event-processor.service.js';
import {
  READ_RECEIPT_QUEUE,
  type ReadReceiptJobData,
  type ReadReceiptQueue,
} from '../src/whatsapp/read-receipts/read-receipt-queue.js';
import { ReadReceiptProcessor } from '../src/whatsapp/read-receipts/read-receipt-processor.service.js';
import {
  WEBHOOK_QUEUE,
  type WebhookJobData,
  type WebhookQueue,
} from '../src/whatsapp/webhooks/webhook-queue.js';

if (process.env.DATABASE_URL === undefined) {
  throw new Error('DATABASE_URL is required for the two-clinic simulation.');
}
process.env.AUTH_SECRET = 'test-only-auth-secret-at-least-32-characters';
process.env.META_APP_SECRET = 'two-clinic-meta-application-secret';
process.env.TOKEN_ENCRYPTION_KEY = Buffer.alloc(32, 73).toString('base64url');
process.env.TOKEN_ENCRYPTION_KEY_VERSION = '1';

class RecordingWebhookQueue implements WebhookQueue {
  readonly jobs = new Map<string, WebhookJobData>();
  enqueue(data: WebhookJobData): Promise<void> {
    this.jobs.set(data.webhookEventId, data);
    return Promise.resolve();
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
  readonly jobs: ReadReceiptJobData[] = [];
  enqueue(data: ReadReceiptJobData): Promise<void> {
    this.jobs.push(data);
    return Promise.resolve();
  }
}

class RecordingMetaHttpClient implements MetaHttpClient {
  readonly requests: MetaHttpRequest[] = [];
  get(_input: MetaHttpGetRequest): Promise<MetaHttpResponse> {
    return Promise.reject(new Error('Unexpected Meta GET request.'));
  }
  post(input: MetaHttpRequest): Promise<MetaHttpResponse> {
    this.requests.push(input);
    return Promise.resolve({
      body: {
        contacts: [{ wa_id: '14155550999' }],
        messages: [{ id: `wamid.outbound.${randomUUID()}` }],
      },
      headers: {},
      status: 200,
    });
  }
}

describe('mandatory two-clinic WhatsApp isolation simulation', () => {
  let app: INestApplication;
  let database: DatabaseService;
  let webhookProcessor: WebhookEventProcessor;
  let outboundProcessor: OutboundMessageProcessor;
  let webhookQueue: RecordingWebhookQueue;
  let outboundQueue: RecordingOutboundQueue;
  let readQueue: RecordingReadReceiptQueue;
  let readReceiptProcessor: ReadReceiptProcessor;
  let http: RecordingMetaHttpClient;
  let clinicA: string;
  let clinicB: string;
  let connectionA: string;
  let connectionB: string;
  let doctorA: string;
  let doctorB: string;
  let serviceA: string;
  let serviceB: string;
  const phoneA = '910000000001';
  const phoneB = '910000000002';
  const patientPhone = '+14155550999';

  beforeAll(async () => {
    webhookQueue = new RecordingWebhookQueue();
    outboundQueue = new RecordingOutboundQueue();
    readQueue = new RecordingReadReceiptQueue();
    http = new RecordingMetaHttpClient();
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(WEBHOOK_QUEUE)
      .useValue(webhookQueue)
      .overrideProvider(OUTBOUND_MESSAGE_QUEUE)
      .useValue(outboundQueue)
      .overrideProvider(READ_RECEIPT_QUEUE)
      .useValue(readQueue)
      .overrideProvider(META_HTTP_CLIENT)
      .useValue(http)
      .compile();
    app = moduleRef.createNestApplication({ rawBody: true });
    configureApplication(app);
    await app.init();
    database = app.get(DatabaseService);
    webhookProcessor = app.get(WebhookEventProcessor);
    outboundProcessor = app.get(OutboundMessageProcessor);
    readReceiptProcessor = app.get(ReadReceiptProcessor);
    const cipher = app.get(CredentialCipher);
    const created = await database.client.$transaction(async (transaction) => {
      const firstClinic = await transaction.clinic.create({
        data: {
          currency: 'USD',
          entitlementMode: 'LEGACY_FULL_ACCESS',
          name: 'Isolation Clinic A',
          slug: `isolation-a-${randomUUID()}`,
          timezone: 'America/Los_Angeles',
        },
      });
      const secondClinic = await transaction.clinic.create({
        data: {
          currency: 'USD',
          entitlementMode: 'LEGACY_FULL_ACCESS',
          name: 'Isolation Clinic B',
          slug: `isolation-b-${randomUUID()}`,
          timezone: 'America/New_York',
        },
      });
      const firstService = await transaction.service.create({
        data: {
          clinicId: firstClinic.id,
          currency: 'USD',
          durationMinutes: 30,
          feeMinor: 7500,
          name: 'Clinic A Heart Consultation',
        },
      });
      const secondService = await transaction.service.create({
        data: {
          clinicId: secondClinic.id,
          currency: 'USD',
          durationMinutes: 45,
          feeMinor: 9200,
          name: 'Clinic B Skin Consultation',
        },
      });
      const firstDoctor = await transaction.doctor.create({
        data: {
          clinicId: firstClinic.id,
          consultationFeeMinor: 7500,
          currency: 'USD',
          defaultSlotDurationMinutes: 30,
          name: 'Dr Clinic A',
          scheduleMode: 'CUSTOM',
        },
      });
      const secondDoctor = await transaction.doctor.create({
        data: {
          clinicId: secondClinic.id,
          consultationFeeMinor: 9200,
          currency: 'USD',
          defaultSlotDurationMinutes: 45,
          name: 'Dr Clinic B',
          scheduleMode: 'CUSTOM',
        },
      });
      await transaction.doctorService.createMany({
        data: [
          {
            clinicId: firstClinic.id,
            doctorId: firstDoctor.id,
            serviceId: firstService.id,
          },
          {
            clinicId: secondClinic.id,
            doctorId: secondDoctor.id,
            serviceId: secondService.id,
          },
        ],
      });
      await transaction.doctorWeeklySchedule.createMany({
        data: [
          {
            clinicId: firstClinic.id,
            doctorId: firstDoctor.id,
            endLocalTime: new Date('1970-01-01T12:00:00.000Z'),
            startLocalTime: new Date('1970-01-01T09:00:00.000Z'),
            weekday: 1,
          },
          {
            clinicId: secondClinic.id,
            doctorId: secondDoctor.id,
            endLocalTime: new Date('1970-01-01T18:00:00.000Z'),
            startLocalTime: new Date('1970-01-01T14:00:00.000Z'),
            weekday: 3,
          },
        ],
      });
      const tokenA = cipher.encrypt('clinic-a-distinct-provider-token');
      const tokenB = cipher.encrypt('clinic-b-distinct-provider-token');
      const verifyA = cipher.encrypt('clinic-a-distinct-verify-token');
      const verifyB = cipher.encrypt('clinic-b-distinct-verify-token');
      const firstConnection = await transaction.whatsAppConnection.create({
        data: {
          accessTokenCiphertext: tokenA.ciphertext,
          clinicId: firstClinic.id,
          connectionStatus: 'CONNECTED',
          displayPhoneNumber: '+1 415 555 1001',
          phoneNumberId: phoneA,
          provider: 'META',
          tokenKeyVersion: tokenA.keyVersion,
          verifyTokenCiphertext: verifyA.ciphertext,
          verifyTokenHash: cipher.hashLookup('clinic-a-distinct-verify-token'),
          wabaId: '810000000001',
        },
      });
      const secondConnection = await transaction.whatsAppConnection.create({
        data: {
          accessTokenCiphertext: tokenB.ciphertext,
          clinicId: secondClinic.id,
          connectionStatus: 'CONNECTED',
          displayPhoneNumber: '+1 415 555 1002',
          phoneNumberId: phoneB,
          provider: 'META',
          tokenKeyVersion: tokenB.keyVersion,
          verifyTokenCiphertext: verifyB.ciphertext,
          verifyTokenHash: cipher.hashLookup('clinic-b-distinct-verify-token'),
          wabaId: '810000000002',
        },
      });
      return {
        firstClinic,
        firstConnection,
        firstDoctor,
        firstService,
        secondClinic,
        secondConnection,
        secondDoctor,
        secondService,
      };
    });
    clinicA = created.firstClinic.id;
    clinicB = created.secondClinic.id;
    connectionA = created.firstConnection.id;
    connectionB = created.secondConnection.id;
    doctorA = created.firstDoctor.id;
    doctorB = created.secondDoctor.id;
    serviceA = created.firstService.id;
    serviceB = created.secondService.id;
  });

  afterAll(async () => {
    await database.client.appointment.deleteMany({
      where: { clinicId: { in: [clinicA, clinicB] } },
    });
    await database.client.webhookEvent.deleteMany({
      where: { clinicId: { in: [clinicA, clinicB] } },
    });
    await database.client.whatsAppConnection.deleteMany({
      where: { id: { in: [connectionA, connectionB] } },
    });
    await database.client.clinic.deleteMany({
      where: { id: { in: [clinicA, clinicB] } },
    });
    await app.close();
  });

  it('keeps equivalent traffic and outbound credentials isolated end to end', async () => {
    const bus = app.get<ConversationLiveEventBus>(CONVERSATION_LIVE_EVENT_BUS);
    const eventsA: MessageEvent[] = [];
    const eventsB: MessageEvent[] = [];
    const subscriptionA = bus.forClinic(clinicA).subscribe((event) => {
      if (event.type === 'conversation') eventsA.push(event);
    });
    const subscriptionB = bus.forClinic(clinicB).subscribe((event) => {
      if (event.type === 'conversation') eventsB.push(event);
    });
    const inboundA = `wamid.inbound.a.${randomUUID()}`;
    const inboundB = `wamid.inbound.b.${randomUUID()}`;

    await signedPost(inboundPayload(phoneA, inboundA)).expect(200);
    await signedPost(inboundPayload(phoneB, inboundB)).expect(200);
    const eventA = await database.client.webhookEvent.findFirstOrThrow({
      where: { clinicId: clinicA, eventKey: inboundA },
    });
    const eventB = await database.client.webhookEvent.findFirstOrThrow({
      where: { clinicId: clinicB, eventKey: inboundB },
    });
    const jobA = webhookQueue.jobs.get(eventA.id);
    const jobB = webhookQueue.jobs.get(eventB.id);
    if (jobA === undefined || jobB === undefined) {
      throw new Error('Expected both tenant webhook jobs.');
    }
    await webhookProcessor.process(jobA);
    await expect.poll(() => eventsA.length).toBe(1);
    expect(eventsB).toHaveLength(0);
    await webhookProcessor.process(jobB);
    await expect.poll(() => eventsB.length).toBe(1);
    expect(eventsA).toHaveLength(1);

    const patients = await database.client.patient.findMany({
      where: {
        clinicId: { in: [clinicA, clinicB] },
        whatsappE164: patientPhone,
      },
    });
    expect(patients).toHaveLength(2);
    expect(new Set(patients.map(({ clinicId }) => clinicId))).toEqual(
      new Set([clinicA, clinicB]),
    );
    expect(
      await database.client.conversation.count({
        where: { clinicId: clinicA, whatsappPhoneNumberId: phoneA },
      }),
    ).toBe(1);
    expect(
      await database.client.conversation.count({
        where: { clinicId: clinicB, whatsappPhoneNumberId: phoneB },
      }),
    ).toBe(1);
    expect(readQueue.jobs).toContainEqual({
      clinicId: clinicA,
      providerMessageId: inboundA,
      whatsappConnectionId: connectionA,
    });
    expect(readQueue.jobs).toContainEqual({
      clinicId: clinicB,
      providerMessageId: inboundB,
      whatsappConnectionId: connectionB,
    });

    const outboundA = [...outboundQueue.jobs.values()].find(
      (job) => job.clinicId === clinicA,
    );
    const outboundB = [...outboundQueue.jobs.values()].find(
      (job) => job.clinicId === clinicB,
    );
    if (outboundA === undefined || outboundB === undefined) {
      throw new Error('Expected deterministic outbound jobs for both clinics.');
    }
    await outboundProcessor.process(outboundA);
    await expect.poll(() => eventsA.length).toBe(2);
    expect(eventsB).toHaveLength(1);
    await outboundProcessor.process(outboundB);
    await expect.poll(() => eventsB.length).toBe(2);
    expect(eventsA).toHaveLength(2);

    const serviceInboundA = `wamid.inbound.service.a.${randomUUID()}`;
    const serviceInboundB = `wamid.inbound.service.b.${randomUUID()}`;
    await signedPost(inboundPayload(phoneA, serviceInboundA)).expect(200);
    await signedPost(inboundPayload(phoneB, serviceInboundB)).expect(200);
    const serviceEventA = await database.client.webhookEvent.findFirstOrThrow({
      where: { clinicId: clinicA, eventKey: serviceInboundA },
    });
    const serviceEventB = await database.client.webhookEvent.findFirstOrThrow({
      where: { clinicId: clinicB, eventKey: serviceInboundB },
    });
    const serviceJobA = webhookQueue.jobs.get(serviceEventA.id);
    const serviceJobB = webhookQueue.jobs.get(serviceEventB.id);
    if (serviceJobA === undefined || serviceJobB === undefined) {
      throw new Error('Expected both tenant service-selection webhook jobs.');
    }
    await webhookProcessor.process(serviceJobA);
    await expect.poll(() => eventsA.length).toBe(3);
    expect(eventsB).toHaveLength(2);
    await webhookProcessor.process(serviceJobB);
    await expect.poll(() => eventsB.length).toBe(3);
    expect(eventsA).toHaveLength(3);

    const serviceReplyA = await database.client.message.findFirstOrThrow({
      orderBy: { createdAt: 'desc' },
      where: { clinicId: clinicA, direction: 'OUTBOUND' },
    });
    const serviceReplyB = await database.client.message.findFirstOrThrow({
      orderBy: { createdAt: 'desc' },
      where: { clinicId: clinicB, direction: 'OUTBOUND' },
    });
    const replyPayloadA = JSON.stringify(serviceReplyA.structuredPayloadJson);
    const replyPayloadB = JSON.stringify(serviceReplyB.structuredPayloadJson);
    expect(replyPayloadA).toContain('Clinic A Heart');
    expect(replyPayloadA).not.toContain('Clinic B Skin');
    expect(replyPayloadB).toContain('Clinic B Skin');
    expect(replyPayloadB).not.toContain('Clinic A Heart');

    const serviceOutboundA = outboundQueue.jobs.get(serviceReplyA.id);
    const serviceOutboundB = outboundQueue.jobs.get(serviceReplyB.id);
    if (serviceOutboundA === undefined || serviceOutboundB === undefined) {
      throw new Error('Expected both tenant service-list outbound jobs.');
    }
    await outboundProcessor.process(serviceOutboundA);
    await expect.poll(() => eventsA.length).toBe(4);
    expect(eventsB).toHaveLength(3);
    await outboundProcessor.process(serviceOutboundB);
    await expect.poll(() => eventsB.length).toBe(4);
    expect(eventsA).toHaveLength(4);

    expect(http.requests).toHaveLength(4);
    expect(http.requests).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          accessToken: 'clinic-a-distinct-provider-token',
          url: expect.stringContaining(`/${phoneA}/messages`) as string,
        }),
        expect.objectContaining({
          accessToken: 'clinic-b-distinct-provider-token',
          url: expect.stringContaining(`/${phoneB}/messages`) as string,
        }),
      ]),
    );
    const readJobA = readQueue.jobs.find(
      (job) => job.providerMessageId === inboundA,
    );
    const readJobB = readQueue.jobs.find(
      (job) => job.providerMessageId === inboundB,
    );
    if (readJobA === undefined || readJobB === undefined) {
      throw new Error('Expected provider read jobs for both clinics.');
    }
    await readReceiptProcessor.process(readJobA);
    await readReceiptProcessor.process(readJobB);
    expect(http.requests[4]?.accessToken).toBe(
      'clinic-a-distinct-provider-token',
    );
    expect(http.requests[4]?.body).toEqual({
      message_id: inboundA,
      messaging_product: 'whatsapp',
      status: 'read',
    });
    expect(http.requests[5]?.accessToken).toBe(
      'clinic-b-distinct-provider-token',
    );
    expect(http.requests[5]?.body).toEqual({
      message_id: inboundB,
      messaging_product: 'whatsapp',
      status: 'read',
    });
    expect(
      await database.client.message.count({ where: { clinicId: clinicA } }),
    ).toBe(4);
    expect(
      await database.client.message.count({ where: { clinicId: clinicB } }),
    ).toBe(4);

    const patientA = patients.find((patient) => patient.clinicId === clinicA);
    const patientB = patients.find((patient) => patient.clinicId === clinicB);
    if (patientA === undefined || patientB === undefined) {
      throw new Error('Expected one separately scoped patient per clinic.');
    }
    const appointmentStart = new Date('2027-01-04T17:00:00.000Z');
    const appointmentEnd = new Date('2027-01-04T17:30:00.000Z');
    await database.client.appointment.createMany({
      data: [
        {
          bookingReference: `SIM-A-${randomUUID()}`,
          currency: 'USD',
          feeMinor: 5000,
          clinicId: clinicA,
          doctorId: doctorA,
          endAt: appointmentEnd,
          patientId: patientA.id,
          serviceId: serviceA,
          source: 'WHATSAPP_BOT',
          startAt: appointmentStart,
          timezone: 'America/Los_Angeles',
        },
        {
          bookingReference: `SIM-B-${randomUUID()}`,
          currency: 'USD',
          feeMinor: 5000,
          clinicId: clinicB,
          doctorId: doctorB,
          endAt: appointmentEnd,
          patientId: patientB.id,
          serviceId: serviceB,
          source: 'WHATSAPP_BOT',
          startAt: appointmentStart,
          timezone: 'America/New_York',
        },
      ],
    });
    const appointmentsA = await database.client.appointment.findMany({
      where: { clinicId: clinicA },
    });
    const appointmentsB = await database.client.appointment.findMany({
      where: { clinicId: clinicB },
    });
    expect(appointmentsA).toEqual([
      expect.objectContaining({
        clinicId: clinicA,
        doctorId: doctorA,
        patientId: patientA.id,
        serviceId: serviceA,
      }),
    ]);
    expect(appointmentsB).toEqual([
      expect.objectContaining({
        clinicId: clinicB,
        doctorId: doctorB,
        patientId: patientB.id,
        serviceId: serviceB,
      }),
    ]);

    subscriptionA.unsubscribe();
    subscriptionB.unsubscribe();
  });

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
});

function inboundPayload(phoneNumberId: string, eventId: string) {
  return {
    entry: [
      {
        changes: [
          {
            field: 'messages',
            value: {
              messages: [
                {
                  from: '14155550999',
                  id: eventId,
                  text: { body: 'Book appointment' },
                  timestamp: Math.floor(Date.now() / 1_000).toString(),
                  type: 'text',
                },
              ],
              metadata: { phone_number_id: phoneNumberId },
            },
          },
        ],
      },
    ],
    object: 'whatsapp_business_account',
  };
}
