import { randomUUID } from 'node:crypto';

import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { DateTime } from 'luxon';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import {
  appointmentNotificationDispatchSchema,
  appointmentNotificationStatusSchema,
  appointmentSchema,
  authResponseSchema,
} from '@clinic/contracts';

import { AppModule } from '../src/app.module.js';
import { configureApplication } from '../src/app.setup.js';
import { PasswordHasher } from '../src/auth/password-hasher.service.js';
import { DatabaseService } from '../src/database/database.service.js';
import { AppointmentNotificationService } from '../src/patient-portal/appointment-notification.service.js';
import { restorePriorGrantForFailedMessage } from '../src/patient-portal/appointment-link-rotation.js';
import { OutboundMessageDispatcher } from '../src/whatsapp/outbound/outbound-message-dispatcher.service.js';
import { hashPortalCredential } from '../src/patient-portal/portal-credential.js';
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

if (process.env.DATABASE_URL === undefined) {
  throw new Error(
    'DATABASE_URL is required for notification integration tests.',
  );
}
process.env.AUTH_SECRET = 'test-only-auth-secret-at-least-32-characters';
process.env.PATIENT_PORTAL_BASE_URL = 'https://portal.example.test';

class RecordingQueue implements OutboundMessageQueue {
  available = true;
  readonly jobs = new Map<string, OutboundMessageJobData>();

  enqueue(data: OutboundMessageJobData): Promise<void> {
    if (!this.available) return Promise.reject(new Error('Redis unavailable'));
    this.jobs.set(data.messageId, data);
    return Promise.resolve();
  }
}

class RecordingMetaHttpClient implements MetaHttpClient {
  readonly requests: MetaHttpRequest[] = [];
  responses: MetaHttpResponse[] = [];

  get(_input: MetaHttpGetRequest): Promise<MetaHttpResponse> {
    return Promise.reject(new Error('Unexpected Meta GET request.'));
  }

  post(input: MetaHttpRequest): Promise<MetaHttpResponse> {
    this.requests.push(input);
    return Promise.resolve(
      this.responses.shift() ?? {
        body: {
          contacts: [{ wa_id: '14155550199' }],
          messages: [{ id: `wamid.notification.${randomUUID()}` }],
        },
        headers: {},
        status: 200,
      },
    );
  }
}

describe('reliable appointment confirmation delivery', () => {
  let app: INestApplication;
  let database: DatabaseService;
  let notifications: AppointmentNotificationService;
  let processor: OutboundMessageProcessor;
  let dispatcher: OutboundMessageDispatcher;
  let queue: RecordingQueue;
  let http: RecordingMetaHttpClient;
  let clinicId: string;
  let otherClinicId: string;
  let userId: string;
  let doctorId: string;
  let patientId: string;
  let serviceId: string;
  let conversationId: string;
  let accessToken: string;
  let appointmentId: string;
  const suffix = randomUUID();
  const localDate = DateTime.utc().plus({ days: 5 }).toISODate();

  beforeAll(async () => {
    queue = new RecordingQueue();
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
    notifications = app.get(AppointmentNotificationService);
    processor = app.get(OutboundMessageProcessor);
    dispatcher = app.get(OutboundMessageDispatcher);

    const password = 'correct horse battery staple';
    const passwordHash = await new PasswordHasher().hash(password);
    const weekday = DateTime.fromISO(localDate, { zone: 'UTC' }).weekday % 7;
    const created = await database.client.$transaction(async (transaction) => {
      const clinic = await transaction.clinic.create({
        data: {
          currency: 'USD',
          entitlementMode: 'LEGACY_FULL_ACCESS',
          defaultLeadTimeMinutes: 0,
          name: 'Notification Clinic',
          slug: `notification-${suffix}`,
          timezone: 'UTC',
        },
      });
      const otherClinic = await transaction.clinic.create({
        data: {
          currency: 'USD',
          entitlementMode: 'LEGACY_FULL_ACCESS',
          name: 'Other Notification Clinic',
          slug: `notification-other-${suffix}`,
          timezone: 'UTC',
        },
      });
      const user = await transaction.user.create({
        data: {
          email: `notification-${suffix}@example.test`,
          emailVerifiedAt: new Date(),
          name: 'Notification Owner',
          passwordHash,
        },
      });
      await transaction.clinicUser.createMany({
        data: [
          { clinicId: clinic.id, role: 'OWNER', userId: user.id },
          { clinicId: otherClinic.id, role: 'OWNER', userId: user.id },
        ],
      });
      const doctor = await transaction.doctor.create({
        data: {
          clinicId: clinic.id,
          consultationFeeMinor: 7500,
          currency: 'USD',
          defaultSlotDurationMinutes: 30,
          name: 'Notification Doctor',
          scheduleMode: 'CUSTOM',
        },
      });
      const service = await transaction.service.create({
        data: {
          clinicId: clinic.id,
          currency: 'USD',
          durationMinutes: 30,
          name: 'Notification Consultation',
        },
      });
      await transaction.doctorService.create({
        data: {
          clinicId: clinic.id,
          doctorId: doctor.id,
          serviceId: service.id,
        },
      });
      await transaction.doctorWeeklySchedule.create({
        data: {
          clinicId: clinic.id,
          doctorId: doctor.id,
          endLocalTime: new Date('1970-01-01T12:00:00.000Z'),
          startLocalTime: new Date('1970-01-01T09:00:00.000Z'),
          weekday,
        },
      });
      const patient = await transaction.patient.create({
        data: {
          clinicId: clinic.id,
          name: 'Notification Patient',
          whatsappE164: '+14155550199',
        },
      });
      const cipher = app.get(CredentialCipher);
      const providerAccess = cipher.encrypt(
        'notification-provider-access-token',
      );
      const verifyToken = cipher.encrypt('notification-provider-verify-token');
      const connection = await transaction.whatsAppConnection.create({
        data: {
          accessTokenCiphertext: providerAccess.ciphertext,
          clinicId: clinic.id,
          connectionStatus: 'CONNECTED',
          displayPhoneNumber: '+14155550000',
          phoneNumberId: '899900000001',
          provider: 'META',
          tokenKeyVersion: providerAccess.keyVersion,
          verifyTokenCiphertext: verifyToken.ciphertext,
          verifyTokenHash: cipher.hashLookup(
            'notification-provider-verify-token',
          ),
          wabaId: 'notification-waba',
        },
      });
      const conversation = await transaction.conversation.create({
        data: {
          clinicId: clinic.id,
          lastInboundAt: new Date(),
          patientId: patient.id,
          whatsappPhoneNumberId: connection.phoneNumberId,
        },
      });
      return {
        clinic,
        connection,
        conversation,
        doctor,
        otherClinic,
        patient,
        service,
        user,
      };
    });
    clinicId = created.clinic.id;
    otherClinicId = created.otherClinic.id;
    userId = created.user.id;
    doctorId = created.doctor.id;
    patientId = created.patient.id;
    serviceId = created.service.id;
    conversationId = created.conversation.id;
    const login = await request(app.getHttpServer())
      .post('/api/v1/auth/login')
      .send({ identifier: created.user.email, password })
      .expect(200);
    accessToken = authResponseSchema.parse(login.body).accessToken;
  });

  afterAll(async () => {
    await database.client.auditLog.deleteMany({ where: { clinicId } });
    await database.client.appointment.deleteMany({ where: { clinicId } });
    await database.client.user.delete({ where: { id: userId } });
    await database.client.clinic.deleteMany({
      where: { id: { in: [clinicId, otherClinicId] } },
    });
    await app.close();
  });

  function api(
    method: 'get' | 'post',
    path: string,
    selectedClinicId = clinicId,
  ) {
    return request(app.getHttpServer())
      [method](path)
      .set('Authorization', `Bearer ${accessToken}`)
      .set('X-Clinic-Id', selectedClinicId);
  }

  it('atomically creates a reception confirmation and sends the portal link without persisting plaintext', async () => {
    const created = appointmentSchema.parse(
      (
        await api('post', '/api/v1/appointments')
          .send({
            doctorId,
            patientId,
            serviceId,
            startAt: `${localDate}T09:00:00.000Z`,
          })
          .expect(201)
      ).body,
    );
    appointmentId = created.id;
    const notification =
      await database.client.appointmentNotification.findFirstOrThrow({
        where: { appointmentId, clinicId },
      });
    const grant = await database.client.appointmentPortalGrant.findFirstOrThrow(
      {
        where: { appointmentId, clinicId, status: 'ACTIVE' },
      },
    );
    const portalToken = app
      .get(CredentialCipher)
      .decrypt(
        notification.portalTokenCiphertext,
        notification.portalTokenKeyVersion,
      );
    expect(hashPortalCredential(portalToken)).toBe(grant.tokenHash);
    expect(notification).toMatchObject({
      generation: 1,
      messageId: null,
      status: 'PENDING',
    });
    expect(JSON.stringify({ notification, grant })).not.toContain(portalToken);

    await notifications.dispatch(notification.id);
    const staged =
      await database.client.appointmentNotification.findUniqueOrThrow({
        include: { message: true },
        where: { id: notification.id },
      });
    expect(staged.message?.structuredPayloadJson).toEqual({
      deliveryMode: 'TEXT',
      notificationId: notification.id,
      type: 'APPOINTMENT_CONFIRMATION',
    });
    expect(JSON.stringify(staged.message)).not.toContain(portalToken);
    const job =
      staged.messageId === null ? undefined : queue.jobs.get(staged.messageId);
    if (job === undefined)
      throw new Error('Expected a confirmation delivery job.');
    await processor.process(job);

    const sent =
      await database.client.appointmentNotification.findUniqueOrThrow({
        include: { message: true },
        where: { id: notification.id },
      });
    expect(sent).toMatchObject({ lastError: null, status: 'SENT' });
    expect(sent.message).toMatchObject({ status: 'SENT' });
    const providerBody = JSON.stringify(http.requests.at(-1)?.body);
    expect(providerBody).toContain(
      `https://portal.example.test/a#p=${portalToken}`,
    );
    expect(providerBody).toContain(created.bookingReference);
  });

  it('keeps the prior link active through queue failure and rotates only after provider acceptance', async () => {
    const oldGrant =
      await database.client.appointmentPortalGrant.findFirstOrThrow({
        where: { appointmentId, clinicId, status: 'ACTIVE' },
      });
    queue.available = false;
    const response = appointmentNotificationDispatchSchema.parse(
      (
        await api(
          'post',
          `/api/v1/appointments/${appointmentId}/send-new-link`,
        ).expect(201)
      ).body,
    );
    expect(response).toMatchObject({ status: 'QUEUED' });
    const failedStatus = appointmentNotificationStatusSchema.parse(
      (
        await api(
          'get',
          `/api/v1/appointments/${appointmentId}/notification`,
        ).expect(200)
      ).body,
    );
    expect(failedStatus).toMatchObject({
      failureCode: 'OUTBOUND_QUEUE_UNAVAILABLE',
      status: 'QUEUED',
    });
    expect(
      await database.client.appointmentPortalGrant.findUniqueOrThrow({
        where: { id: oldGrant.id },
      }),
    ).toMatchObject({ status: 'ACTIVE' });
    const replacementGrant =
      await database.client.appointmentPortalGrant.findFirstOrThrow({
        where: {
          appointmentId,
          clinicId,
          id: { not: oldGrant.id },
          status: 'PENDING',
        },
      });

    queue.available = true;
    await dispatcher.reconcile();
    const recovered =
      await database.client.appointmentNotification.findUniqueOrThrow({
        include: { message: true },
        where: { id: response.notificationId },
      });
    expect(recovered).toMatchObject({ lastError: null, status: 'QUEUED' });
    expect(recovered.message).toMatchObject({
      failureCode: null,
      outboundSendState: 'NOT_STARTED',
      status: 'QUEUED',
    });
    const job =
      recovered.messageId === null
        ? undefined
        : queue.jobs.get(recovered.messageId);
    if (job === undefined)
      throw new Error('Expected a recovered confirmation job.');
    await processor.process(job);
    expect(
      await database.client.appointmentNotification.findUniqueOrThrow({
        where: { id: recovered.id },
      }),
    ).toMatchObject({ status: 'SENT' });
    expect(
      await database.client.appointmentPortalGrant.findUniqueOrThrow({
        where: { id: oldGrant.id },
      }),
    ).toMatchObject({ status: 'REVOKED' });
    expect(
      await database.client.appointmentPortalGrant.findUniqueOrThrow({
        where: { id: replacementGrant.id },
      }),
    ).toMatchObject({ status: 'ACTIVE' });
    const recoveredMessageId = recovered.messageId;
    if (recoveredMessageId === null) throw new Error('Expected message ID.');
    await database.client.$transaction((transaction) =>
      restorePriorGrantForFailedMessage(transaction, recoveredMessageId),
    );
    expect(
      await database.client.appointmentPortalGrant.findUniqueOrThrow({
        where: { id: oldGrant.id },
      }),
    ).toMatchObject({ status: 'ACTIVE' });
    expect(
      await database.client.appointmentPortalGrant.findUniqueOrThrow({
        where: { id: replacementGrant.id },
      }),
    ).toMatchObject({ status: 'REVOKED' });
  });

  it('does not consume attempts while WhatsApp is disconnected and recovers after reconnect', async () => {
    await database.client.whatsAppConnection.updateMany({
      data: { connectionStatus: 'ERROR' },
      where: { clinicId },
    });
    const superseded = appointmentNotificationDispatchSchema.parse(
      (
        await api(
          'post',
          `/api/v1/appointments/${appointmentId}/send-new-link`,
        ).expect(201)
      ).body,
    );
    expect(
      await database.client.appointmentNotification.findUniqueOrThrow({
        where: { id: superseded.notificationId },
      }),
    ).toMatchObject({
      attempts: 0,
      lastError: 'WHATSAPP_CONNECTION_UNAVAILABLE',
      status: 'FAILED',
    });
    const blocked = appointmentNotificationDispatchSchema.parse(
      (
        await api(
          'post',
          `/api/v1/appointments/${appointmentId}/send-new-link`,
        ).expect(201)
      ).body,
    );
    expect(
      await database.client.appointmentNotification.findUniqueOrThrow({
        where: { id: superseded.notificationId },
      }),
    ).toMatchObject({
      lastError: 'APPOINTMENT_LINK_SUPERSEDED',
      status: 'FAILED',
    });

    await database.client.whatsAppConnection.updateMany({
      data: { connectionStatus: 'CONNECTED' },
      where: { clinicId },
    });
    await notifications.reconcile();
    const recovered =
      await database.client.appointmentNotification.findUniqueOrThrow({
        where: { id: blocked.notificationId },
      });
    const job =
      recovered.messageId === null
        ? undefined
        : queue.jobs.get(recovered.messageId);
    if (job === undefined) throw new Error('Expected a recovered link job.');
    await processor.process(job);
    expect(
      await database.client.appointmentNotification.findUniqueOrThrow({
        where: { id: blocked.notificationId },
      }),
    ).toMatchObject({ lastError: null, status: 'SENT' });
  });

  it('uses an approved template outside the service window and exposes a provider rejection', async () => {
    await database.client.conversation.update({
      data: { lastInboundAt: null },
      where: { id: conversationId },
    });
    const blocked = appointmentNotificationDispatchSchema.parse(
      (
        await api(
          'post',
          `/api/v1/appointments/${appointmentId}/send-new-link`,
        ).expect(201)
      ).body,
    );
    expect(blocked.status).toBe('FAILED');
    expect(
      await database.client.appointmentNotification.findUniqueOrThrow({
        where: { id: blocked.notificationId },
      }),
    ).toMatchObject({
      attempts: 0,
      lastError: 'APPOINTMENT_CONFIRMATION_TEMPLATE_UNAVAILABLE',
      status: 'FAILED',
    });
    await database.client.appointmentNotification.update({
      data: { attempts: 10 },
      where: { id: blocked.notificationId },
    });
    const validTemplate = await database.client.messageTemplate.create({
      data: {
        approvalStatus: 'APPROVED',
        category: 'UTILITY',
        clinicId,
        componentsJson: [
          { text: 'Hello {{1}}, manage your appointment: {{2}}', type: 'BODY' },
        ],
        isActive: true,
        languageCode: 'en_US',
        parameterMappingJson: ['PATIENT_NAME', 'PORTAL_URL'],
        provider: 'META',
        providerTemplateName: `appointment_confirmation_${suffix.replaceAll('-', '')}`,
        purpose: 'APPOINTMENT_CONFIRMATION',
      },
    });
    await new Promise((resolve) => setTimeout(resolve, 5));
    await database.client.messageTemplate.create({
      data: {
        approvalStatus: 'APPROVED',
        category: 'UTILITY',
        clinicId,
        componentsJson: [{ text: 'Hello {{1}}', type: 'BODY' }],
        isActive: true,
        languageCode: 'en_US',
        parameterMappingJson: ['PATIENT_NAME'],
        provider: 'META',
        providerTemplateName: `incompatible_confirmation_${suffix.replaceAll('-', '')}`,
        purpose: 'APPOINTMENT_CONFIRMATION',
      },
    });
    await notifications.reconcile();
    const notification =
      await database.client.appointmentNotification.findUniqueOrThrow({
        include: { message: true },
        where: { id: blocked.notificationId },
      });
    expect(notification.message?.structuredPayloadJson).toMatchObject({
      deliveryMode: 'TEMPLATE',
      parameterMappings: ['PATIENT_NAME', 'PORTAL_URL'],
      templateName: validTemplate.providerTemplateName,
      type: 'APPOINTMENT_CONFIRMATION',
    });
    const priorActiveGrant =
      await database.client.appointmentPortalGrant.findFirstOrThrow({
        where: { appointmentId, clinicId, status: 'ACTIVE' },
      });
    http.responses.push({
      body: { error: { code: 100, message: 'Recipient rejected by Meta.' } },
      headers: {},
      status: 400,
    });
    const job =
      notification.messageId === null
        ? undefined
        : queue.jobs.get(notification.messageId);
    if (job === undefined)
      throw new Error('Expected a template confirmation job.');
    await expect(processor.process(job)).rejects.toThrow(
      'PROVIDER_REQUEST_INVALID',
    );
    expect(
      await database.client.appointmentNotification.findUniqueOrThrow({
        where: { id: notification.id },
      }),
    ).toMatchObject({
      lastError: 'PROVIDER_REQUEST_INVALID',
      status: 'FAILED',
    });
    expect(http.requests.at(-1)?.body).toMatchObject({ type: 'template' });
    expect(
      await database.client.appointmentPortalGrant.findUniqueOrThrow({
        where: { id: priorActiveGrant.id },
      }),
    ).toMatchObject({ status: 'ACTIVE' });
  });

  it('does not expose or rotate another tenant appointment', async () => {
    const notificationCount =
      await database.client.appointmentNotification.count({
        where: { appointmentId, clinicId },
      });
    await api(
      'get',
      `/api/v1/appointments/${appointmentId}/notification`,
      otherClinicId,
    ).expect(404);
    await api(
      'post',
      `/api/v1/appointments/${appointmentId}/send-new-link`,
      otherClinicId,
    ).expect(401);
    expect(
      await database.client.appointmentNotification.count({
        where: { appointmentId, clinicId },
      }),
    ).toBe(notificationCount);
  });
});
