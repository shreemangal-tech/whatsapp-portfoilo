import { randomUUID } from 'node:crypto';

import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { DateTime } from 'luxon';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { AppModule } from '../src/app.module.js';
import { configureApplication } from '../src/app.setup.js';
import { DatabaseService } from '../src/database/database.service.js';
import {
  REMINDER_QUEUE,
  type ReminderJobData,
  type ReminderQueue,
} from '../src/reminders/reminder-queue.js';
import { ReminderProcessor } from '../src/reminders/reminder-processor.service.js';
import { ReminderReconciler } from '../src/reminders/reminder-reconciler.service.js';
import { CredentialCipher } from '../src/whatsapp/credentials/credential-cipher.js';
import { META_HTTP_CLIENT } from '../src/whatsapp/meta/meta-http-client.js';
import type {
  MetaHttpClient,
  MetaHttpGetRequest,
  MetaHttpRequest,
  MetaHttpResponse,
} from '../src/whatsapp/meta/meta-http-client.js';
import { META_PROVIDER_NAME } from '../src/whatsapp/meta/meta.constants.js';
import {
  OUTBOUND_MESSAGE_QUEUE,
  type OutboundMessageJobData,
  type OutboundMessageQueue,
} from '../src/whatsapp/outbound/outbound-message-queue.js';
import { OutboundMessageProcessor } from '../src/whatsapp/outbound/outbound-message-processor.service.js';

if (process.env.DATABASE_URL === undefined) {
  throw new Error('DATABASE_URL is required for reminder integration tests.');
}
process.env.AUTH_SECRET = 'test-only-auth-secret-at-least-32-characters';
process.env.TOKEN_ENCRYPTION_KEY = Buffer.alloc(32, 29).toString('base64url');
process.env.TOKEN_ENCRYPTION_KEY_VERSION = '1';
process.env.QUEUE_WORKERS_ENABLED = 'false';

class RecordingReminderQueue implements ReminderQueue {
  readonly jobs = new Map<string, { data: ReminderJobData; runAt: Date }>();

  cancel(reminderId: string): Promise<void> {
    this.jobs.delete(reminderId);
    return Promise.resolve();
  }

  enqueue(data: ReminderJobData, scheduledFor: Date): Promise<void> {
    this.jobs.set(data.reminderId, { data, runAt: scheduledFor });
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

class RecordingMetaHttpClient implements MetaHttpClient {
  readonly requests: MetaHttpRequest[] = [];
  readonly responses: MetaHttpResponse[] = [];

  get(_input: MetaHttpGetRequest): Promise<MetaHttpResponse> {
    return Promise.reject(new Error('Unexpected Meta GET request.'));
  }

  post(input: MetaHttpRequest): Promise<MetaHttpResponse> {
    this.requests.push(input);
    return Promise.resolve(
      this.responses.shift() ?? {
        body: {
          contacts: [{ wa_id: '14155550999' }],
          messages: [{ id: `wamid.reminder.${randomUUID()}` }],
        },
        headers: {},
        status: 200,
      },
    );
  }
}

describe('durable appointment reminder engine', () => {
  let app: INestApplication;
  let database: DatabaseService;
  let reminderQueue: RecordingReminderQueue;
  let outboundQueue: RecordingOutboundQueue;
  let http: RecordingMetaHttpClient;
  let reconciler: ReminderReconciler;
  let reminderProcessor: ReminderProcessor;
  let outboundProcessor: OutboundMessageProcessor;
  let clinicId = '';
  let otherClinicId = '';
  let reminderId: string;
  let queueSessionStart: Date;
  let hiddenCapacityStart: Date;
  const phoneNumberId =
    '9' + String(Date.now()) + String(Math.floor(Math.random() * 10));
  const verifyTokenPlaintext = `reminder-verify-${randomUUID()}`;

  beforeAll(async () => {
    reminderQueue = new RecordingReminderQueue();
    outboundQueue = new RecordingOutboundQueue();
    http = new RecordingMetaHttpClient();
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(REMINDER_QUEUE)
      .useValue(reminderQueue)
      .overrideProvider(OUTBOUND_MESSAGE_QUEUE)
      .useValue(outboundQueue)
      .overrideProvider(META_HTTP_CLIENT)
      .useValue(http)
      .compile();
    app = moduleRef.createNestApplication();
    configureApplication(app);
    await app.init();
    database = app.get(DatabaseService);
    reconciler = app.get(ReminderReconciler);
    reminderProcessor = app.get(ReminderProcessor);
    outboundProcessor = app.get(OutboundMessageProcessor);

    const leakedClinics = await database.client.clinic.findMany({
      select: { id: true },
      where: { slug: { startsWith: 'reminder-' } },
    });
    const leakedClinicIds = leakedClinics.map((clinic) => clinic.id);
    await database.client.appointment.deleteMany({
      where: { clinicId: { in: leakedClinicIds } },
    });
    await database.client.clinic.deleteMany({
      where: { id: { in: leakedClinicIds } },
    });

    const cipher = app.get(CredentialCipher);
    const accessToken = cipher.encrypt('reminder-provider-access-token');
    const verifyToken = cipher.encrypt(verifyTokenPlaintext);
    queueSessionStart = new Date(Date.now() + 48 * 60 * 60_000);
    hiddenCapacityStart = new Date(Date.now() + 49 * 60 * 60_000);
    const created = await database.client.$transaction(async (transaction) => {
      const clinic = await transaction.clinic.create({
        data: {
          currency: 'USD',
          entitlementMode: 'LEGACY_FULL_ACCESS',
          name: 'Reminder Engine Clinic',
          slug: `reminder-${randomUUID()}`,
          timezone: 'UTC',
        },
      });
      const otherClinic = await transaction.clinic.create({
        data: {
          currency: 'USD',
          entitlementMode: 'LEGACY_FULL_ACCESS',
          name: 'Other Reminder Clinic',
          slug: `reminder-other-${randomUUID()}`,
          timezone: 'UTC',
        },
      });
      const patient = await transaction.patient.create({
        data: { clinicId: clinic.id, whatsappE164: '+14155550999' },
      });
      const doctor = await transaction.doctor.create({
        data: {
          bookingMode: 'TOKEN_QUEUE',
          clinicId: clinic.id,
          consultationFeeMinor: 10_000,
          currency: 'USD',
          defaultSlotDurationMinutes: 30,
          name: 'Reminder Doctor',
        },
      });
      const queueSession = await transaction.tokenQueueSession.create({
        data: {
          clinicId: clinic.id,
          doctorId: doctor.id,
          endsAt: new Date(queueSessionStart.getTime() + 3 * 60 * 60_000),
          localDate: new Date(
            `${queueSessionStart.toISOString().slice(0, 10)}T00:00:00.000Z`,
          ),
          startsAt: queueSessionStart,
          timezone: 'UTC',
        },
      });
      const appointment = await transaction.appointment.create({
        data: {
          bookingMode: 'TOKEN_QUEUE',
          bookingReference: `REM-${randomUUID()}`,
          currency: 'USD',
          feeMinor: 5000,
          clinicId: clinic.id,
          doctorId: doctor.id,
          endAt: new Date(hiddenCapacityStart.getTime() + 30 * 60_000),
          patientId: patient.id,
          source: 'ADMIN',
          startAt: hiddenCapacityStart,
          status: 'CONFIRMED',
          timezone: 'UTC',
        },
      });
      await transaction.tokenQueueEntry.create({
        data: {
          appointmentId: appointment.id,
          clinicId: clinic.id,
          queueSessionId: queueSession.id,
          tokenNumber: 3,
        },
      });
      const conversation = await transaction.conversation.create({
        data: {
          clinicId: clinic.id,
          patientId: patient.id,
          status: 'OPEN',
          whatsappPhoneNumberId: phoneNumberId,
        },
      });
      await transaction.whatsAppConnection.create({
        data: {
          accessTokenCiphertext: accessToken.ciphertext,
          clinicId: clinic.id,
          connectionStatus: 'CONNECTED',
          displayPhoneNumber: '+14155550999',
          phoneNumberId: conversation.whatsappPhoneNumberId,
          provider: META_PROVIDER_NAME,
          tokenKeyVersion: accessToken.keyVersion,
          verifyTokenCiphertext: verifyToken.ciphertext,
          verifyTokenHash: cipher.hashLookup(verifyTokenPlaintext),
          wabaId: 'reminder-waba',
        },
      });
      await transaction.messageTemplate.create({
        data: {
          approvalStatus: 'APPROVED',
          clinicId: clinic.id,
          componentsJson: [
            {
              text: 'Hi {{1}}, your appointment is {{2}}.',
              type: 'BODY',
            },
          ],
          languageCode: 'en_US',
          parameterMappingJson: ['PATIENT_NAME', 'APPOINTMENT_LOCAL_DATETIME'],
          provider: META_PROVIDER_NAME,
          providerTemplateName: 'appointment_reminder',
          purpose: 'APPOINTMENT_REMINDER',
        },
      });
      const reminder = await transaction.reminderRecord.create({
        data: {
          appointmentId: appointment.id,
          clinicId: clinic.id,
          reminderType: '24_HOUR',
          scheduledFor: new Date(Date.now() - 1_000),
        },
      });
      return { clinic, otherClinic, reminder };
    });
    clinicId = created.clinic.id;
    otherClinicId = created.otherClinic.id;
    reminderId = created.reminder.id;
  });

  afterAll(async () => {
    if (clinicId !== '') {
      await database.client.appointment.deleteMany({ where: { clinicId } });
      await database.client.clinic.deleteMany({
        where: { id: { in: [clinicId, otherClinicId] } },
      });
    }
    await app.close();
  });

  it('reconciles persisted records idempotently after a restart', async () => {
    await reconciler.reconcile();
    await reconciler.reconcile();
    expect(reminderQueue.jobs).toHaveLength(1);
    expect(reminderQueue.jobs.get(reminderId)?.data).toEqual({
      clinicId,
      reminderId,
    });
  });

  it('stages an approved template once and records the provider result', async () => {
    const data = { clinicId, reminderId };
    await reminderProcessor.process(data);
    await reminderProcessor.process(data);
    const reminder = await database.client.reminderRecord.findUniqueOrThrow({
      where: { id: reminderId },
    });
    expect(reminder.attempts).toBe(1);
    expect(reminder.messageId).not.toBeNull();
    expect(outboundQueue.jobs).toHaveLength(1);
    if (reminder.messageId === null)
      throw new Error('Expected reminder message.');
    const outboundJob = outboundQueue.jobs.get(reminder.messageId);
    if (outboundJob === undefined) throw new Error('Expected outbound job.');
    await outboundProcessor.process(outboundJob);
    await outboundProcessor.process(outboundJob);

    expect(
      await database.client.reminderRecord.findUniqueOrThrow({
        where: { id: reminderId },
      }),
    ).toMatchObject({
      lastError: null,
      status: 'SENT',
    });
    expect(http.requests).toHaveLength(1);
    expect(http.requests[0]?.body).toMatchObject({
      template: {
        components: [
          {
            parameters: [{ text: 'Patient', type: 'text' }, { type: 'text' }],
            type: 'body',
          },
        ],
        language: { code: 'en_US' },
        name: 'appointment_reminder',
      },
      type: 'template',
    });
    const requestText = JSON.stringify(http.requests[0]?.body);
    expect(requestText).toContain(
      DateTime.fromJSDate(queueSessionStart, { zone: 'UTC' }).toFormat(
        "ccc, LLL d 'at' h:mm a",
      ),
    );
    expect(requestText).not.toContain(
      DateTime.fromJSDate(hiddenCapacityStart, { zone: 'UTC' }).toFormat(
        "ccc, LLL d 'at' h:mm a",
      ),
    );
  });

  it('rejects a reminder through a mismatched tenant scope', async () => {
    await expect(
      reminderProcessor.process({ clinicId: otherClinicId, reminderId }),
    ).rejects.toThrow('REMINDER_NOT_FOUND');
  });

  it('cancels scheduled reminder work when WhatsApp reminders are not entitled', async () => {
    const source = await database.client.reminderRecord.findUniqueOrThrow({
      where: { id: reminderId },
    });
    const gated = await database.client.reminderRecord.create({
      data: {
        appointmentId: source.appointmentId,
        clinicId,
        reminderType: 'PLAN_GATE_TEST',
        scheduledFor: new Date(source.scheduledFor.getTime() + 2_000),
      },
    });
    await database.client.clinic.update({
      data: { entitlementMode: 'RESTRICTED' },
      where: { id: clinicId },
    });
    try {
      await reminderProcessor.process({ clinicId, reminderId: gated.id });
      await expect(
        database.client.reminderRecord.findUniqueOrThrow({
          where: { id: gated.id },
        }),
      ).resolves.toMatchObject({
        lastError: 'PLAN_FEATURE_NOT_AVAILABLE',
        messageId: null,
        status: 'CANCELLED',
      });
    } finally {
      await database.client.clinic.update({
        data: { entitlementMode: 'LEGACY_FULL_ACCESS' },
        where: { id: clinicId },
      });
    }
  });

  it('marks a linked reminder FAILED when provider retries are exhausted', async () => {
    const source = await database.client.reminderRecord.findUniqueOrThrow({
      where: { id: reminderId },
    });
    const retryReminder = await database.client.reminderRecord.create({
      data: {
        appointmentId: source.appointmentId,
        clinicId,
        reminderType: source.reminderType,
        scheduledFor: new Date(source.scheduledFor.getTime() + 1_000),
      },
    });
    await reminderProcessor.process({ clinicId, reminderId: retryReminder.id });
    const staged = await database.client.reminderRecord.findUniqueOrThrow({
      where: { id: retryReminder.id },
    });
    if (staged.messageId === null)
      throw new Error('Expected reminder message.');
    const outboundJob = outboundQueue.jobs.get(staged.messageId);
    if (outboundJob === undefined) throw new Error('Expected outbound job.');
    http.responses.push({
      body: { error: { code: 2 } },
      headers: {},
      status: 500,
    });
    await expect(outboundProcessor.process(outboundJob)).rejects.toThrow();
    await outboundProcessor.markRetryExhausted(outboundJob);
    expect(
      await database.client.reminderRecord.findUniqueOrThrow({
        where: { id: retryReminder.id },
      }),
    ).toMatchObject({
      lastError: 'OUTBOUND_RETRY_EXHAUSTED',
      status: 'FAILED',
    });
  });

  it('persists permanent template failures for operational visibility', async () => {
    const source = await database.client.reminderRecord.findUniqueOrThrow({
      where: { id: reminderId },
    });
    const missingTemplateReminder = await database.client.reminderRecord.create(
      {
        data: {
          appointmentId: source.appointmentId,
          clinicId,
          reminderType: 'MISSING_TEMPLATE_TEST',
          scheduledFor: new Date(Date.now() - 2_000),
        },
      },
    );
    await database.client.messageTemplate.updateMany({
      data: { isActive: false },
      where: { clinicId },
    });
    await reminderProcessor.process({
      clinicId,
      reminderId: missingTemplateReminder.id,
    });
    expect(
      await database.client.reminderRecord.findUniqueOrThrow({
        where: { id: missingTemplateReminder.id },
      }),
    ).toMatchObject({
      lastError: 'REMINDER_TEMPLATE_UNAVAILABLE',
      status: 'FAILED',
    });
  });
});
