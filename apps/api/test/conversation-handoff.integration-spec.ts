import { PortfolioObligationResolutionService } from '../src/portfolio/turns/portfolio-obligation-resolution.service.js';
import { DurableTurnStore } from '../src/portfolio/turns/durable-turn-store.js';
import { deferTurnWithObligations } from '../src/portfolio/turns/response-obligation-store.js';
import { withTenantTransaction } from '../src/database/tenant-transaction-context.js';
import { randomUUID } from 'node:crypto';

import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import {
  authResponseSchema,
  responseObligationSchema,
  conversationActionResultSchema,
  conversationSummarySchema,
  conversationTemplateOptionSchema,
  queuedManualMessageSchema,
} from '@clinic/contracts';

import { AppModule } from '../src/app.module.js';
import { configureApplication } from '../src/app.setup.js';
import { PasswordHasher } from '../src/auth/password-hasher.service.js';
import { ConversationsService } from '../src/conversations/conversations.service.js';
import { DatabaseService } from '../src/database/database.service.js';
import { CredentialCipher } from '../src/whatsapp/credentials/credential-cipher.js';
import { META_PROVIDER_NAME } from '../src/whatsapp/meta/meta.constants.js';
import {
  OUTBOUND_MESSAGE_QUEUE,
  type OutboundMessageJobData,
  type OutboundMessageQueue,
} from '../src/whatsapp/outbound/outbound-message-queue.js';

if (process.env.DATABASE_URL === undefined) {
  throw new Error('DATABASE_URL is required for handoff integration tests.');
}
process.env.AUTH_SECRET = 'test-only-auth-secret-at-least-32-characters';
process.env.TOKEN_ENCRYPTION_KEY = Buffer.alloc(32, 23).toString('base64url');
process.env.TOKEN_ENCRYPTION_KEY_VERSION = '1';

class RecordingOutboundQueue implements OutboundMessageQueue {
  readonly jobs = new Map<string, OutboundMessageJobData>();

  enqueue(data: OutboundMessageJobData): Promise<void> {
    this.jobs.set(data.messageId, data);
    return Promise.resolve();
  }
}

describe('conversation handoff and manual reply', () => {
  let accessToken: string;
  let app: INestApplication;
  let clinicId: string;
  let conversationId: string;
  let database: DatabaseService;
  let otherClinicId: string;
  let otherConversationId: string;
  let otherTemplateId: string;
  let queue: RecordingOutboundQueue;
  let templateId: string;
  let userId: string;
  let appointmentId: string;

  beforeAll(async () => {
    queue = new RecordingOutboundQueue();
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(OUTBOUND_MESSAGE_QUEUE)
      .useValue(queue)
      .compile();
    app = moduleRef.createNestApplication();
    configureApplication(app);
    await app.init();
    database = app.get(DatabaseService);
    const suffix = randomUUID();
    const phoneNumberId = suffix.replaceAll('-', '').slice(0, 15);
    const verifyToken = `handoff-verify-${suffix}`;
    const password = 'correct horse battery staple';
    const passwordHash = await new PasswordHasher().hash(password);
    const records = await database.client.$transaction(async (transaction) => {
      const user = await transaction.user.create({
        data: {
          email: `handoff-${suffix}@example.test`,
          name: 'Handoff Receptionist',
          passwordHash,
        },
      });
      const clinic = await transaction.clinic.create({
        data: {
          currency: 'USD',
          entitlementMode: 'LEGACY_FULL_ACCESS',
          name: 'Handoff Clinic',
          slug: `handoff-${suffix}`,
          timezone: 'UTC',
        },
      });
      const otherClinic = await transaction.clinic.create({
        data: {
          currency: 'USD',
          entitlementMode: 'LEGACY_FULL_ACCESS',
          name: 'Other Handoff Clinic',
          slug: `handoff-other-${suffix}`,
          timezone: 'UTC',
        },
      });
      await transaction.clinicUser.create({
        data: { clinicId: clinic.id, role: 'RECEPTIONIST', userId: user.id },
      });
      const patient = await transaction.patient.create({
        data: { clinicId: clinic.id, whatsappE164: '+14155550801' },
      });
      const otherPatient = await transaction.patient.create({
        data: { clinicId: otherClinic.id, whatsappE164: '+14155550802' },
      });
      const conversation = await transaction.conversation.create({
        data: {
          clinicId: clinic.id,
          lastInboundAt: new Date(),
          patientId: patient.id,
          unreadCount: 2,
          whatsappPhoneNumberId: phoneNumberId,
        },
      });
      const doctor = await transaction.doctor.create({
        data: {
          clinicId: clinic.id,
          consultationFeeMinor: 0,
          currency: 'USD',
          defaultSlotDurationMinutes: 30,
          name: 'Inbox Doctor',
        },
      });
      const appointment = await transaction.appointment.create({
        data: {
          bookingReference: `APT-INBOX-${suffix.slice(0, 8)}`,
          currency: 'USD',
          feeMinor: 5000,
          clinicId: clinic.id,
          doctorId: doctor.id,
          endAt: new Date(Date.now() + 90 * 60_000),
          patientId: patient.id,
          source: 'ADMIN',
          startAt: new Date(Date.now() + 60 * 60_000),
          status: 'CONFIRMED',
          timezone: 'UTC',
        },
      });
      const otherConversation = await transaction.conversation.create({
        data: {
          clinicId: otherClinic.id,
          lastInboundAt: new Date(),
          patientId: otherPatient.id,
          whatsappPhoneNumberId: '910000000002',
        },
      });
      const template = await transaction.messageTemplate.create({
        data: {
          approvalStatus: 'APPROVED',
          category: 'UTILITY',
          clinicId: clinic.id,
          componentsJson: [
            {
              text: 'Hello, you have a message from the clinic. Please reply to continue.',
              type: 'BODY',
            },
          ],
          languageCode: 'en_US',
          provider: 'META',
          providerTemplateName: 'patient_contact',
          purpose: 'PATIENT_CONTACT',
        },
      });
      await transaction.messageTemplate.create({
        data: {
          approvalStatus: 'PENDING',
          category: 'UTILITY',
          clinicId: clinic.id,
          componentsJson: [{ text: 'Still pending.', type: 'BODY' }],
          languageCode: 'en_US',
          provider: 'META',
          providerTemplateName: 'pending_contact',
          purpose: 'PATIENT_CONTACT',
        },
      });
      await transaction.messageTemplate.create({
        data: {
          approvalStatus: 'APPROVED',
          category: 'UTILITY',
          clinicId: clinic.id,
          componentsJson: [{ text: 'Unrelated utility sample.', type: 'BODY' }],
          languageCode: 'en_US',
          provider: 'META',
          providerTemplateName: 'unassigned_utility_sample',
          purpose: 'UNASSIGNED',
        },
      });
      const otherTemplate = await transaction.messageTemplate.create({
        data: {
          approvalStatus: 'APPROVED',
          category: 'UTILITY',
          clinicId: otherClinic.id,
          componentsJson: [{ text: 'Other clinic.', type: 'BODY' }],
          languageCode: 'en_US',
          provider: 'META',
          providerTemplateName: 'other_patient_contact',
          purpose: 'PATIENT_CONTACT',
        },
      });
      return {
        appointment,
        clinic,
        conversation,
        otherClinic,
        otherConversation,
        otherTemplate,
        template,
        user,
      };
    });
    clinicId = records.clinic.id;
    conversationId = records.conversation.id;
    otherClinicId = records.otherClinic.id;
    otherConversationId = records.otherConversation.id;
    otherTemplateId = records.otherTemplate.id;
    templateId = records.template.id;
    userId = records.user.id;
    appointmentId = records.appointment.id;

    const cipher = app.get(CredentialCipher);
    const accessTokenCipher = cipher.encrypt('handoff-access-token');
    const verifyTokenCipher = cipher.encrypt(verifyToken);
    await database.client.whatsAppConnection.create({
      data: {
        accessTokenCiphertext: accessTokenCipher.ciphertext,
        clinicId,
        connectionStatus: 'CONNECTED',
        displayPhoneNumber: '+14155550801',
        phoneNumberId,
        provider: META_PROVIDER_NAME,
        tokenKeyVersion: accessTokenCipher.keyVersion,
        verifyTokenCiphertext: verifyTokenCipher.ciphertext,
        verifyTokenHash: cipher.hashLookup(verifyToken),
        wabaId: 'handoff-waba',
      },
    });

    const login = await request(app.getHttpServer())
      .post('/api/v1/auth/login')
      .send({ identifier: `handoff-${suffix}@example.test`, password })
      .expect(200);
    accessToken = authResponseSchema.parse(login.body).accessToken;
  });

  afterAll(async () => {
    await database.client.auditLog.deleteMany({
      where: { clinicId: { in: [clinicId, otherClinicId] } },
    });
    await database.client.appointment.deleteMany({
      where: { clinicId: { in: [clinicId, otherClinicId] } },
    });
    await database.client.user.deleteMany({ where: { id: userId } });
    await database.client.clinic.deleteMany({
      where: { id: { in: [clinicId, otherClinicId] } },
    });
    await app.close();
  });

  it('restricts the response obligation ledger to the tenant owner', async () => {
    const endpoint = `/api/v1/conversations/${conversationId}/response-obligations`;
    const get = (path: string) =>
      request(app.getHttpServer())
        .get(path)
        .set('Authorization', `Bearer ${accessToken}`)
        .set('X-Clinic-Id', clinicId);
    await request(app.getHttpServer()).get(endpoint).expect(401);
    await get(endpoint).expect(403);
    await request(app.getHttpServer())
      .post(`${endpoint}/${randomUUID()}/resolve`)
      .set('Authorization', `Bearer ${accessToken}`)
      .set('X-Clinic-Id', clinicId)
      .send({ messageId: randomUUID(), confirmsRequestAnswered: true })
      .expect(403);

    await database.client.user.update({
      where: { id: userId },
      data: { emailVerifiedAt: new Date() },
    });
    await database.client.clinicUser.updateMany({
      where: { clinicId, userId },
      data: { role: 'OWNER' },
    });
    await database.client.clinic.update({
      where: { id: clinicId },
      data: { portfolioActivatedAt: new Date() },
    });
    let ledgerTurnId: string | undefined;
    try {
      const response = await get(endpoint).expect(200);
      expect(response.body).toEqual([]);
      const lane = await database.client.conversation.findUniqueOrThrow({
        where: { id: conversationId },
      });
      const scope = { clinicId, conversationId, contactId: lane.patientId };
      const messageIds: string[] = [];
      for (const textBody of [
        'First unanswered request',
        'Second unanswered request',
      ]) {
        const message = await database.client.message.create({
          data: {
            clinicId,
            conversationId,
            direction: 'INBOUND',
            senderType: 'PATIENT',
            messageType: 'TEXT',
            status: 'RECEIVED',
            textBody,
          },
        });
        messageIds.push(message.id);
      }
      const store = new DurableTurnStore(database.client);
      ledgerTurnId = (await store.stage(scope, messageIds)).turnId;
      const lease = await store.claim(scope, 'owner-ledger-fixture', 60_000);
      if (!lease) throw new Error('Expected ledger fixture lease');
      await withTenantTransaction(database.client, clinicId, (tx) =>
        deferTurnWithObligations(tx, scope, lease, 'MODEL_UNAVAILABLE'),
      );
      const firstPage = responseObligationSchema
        .array()
        .parse((await get(`${endpoint}?limit=1`).expect(200)).body);
      expect(firstPage).toHaveLength(1);
      const boundary = firstPage[0];
      if (!boundary) throw new Error('Expected ledger boundary');
      expect(boundary.state).toBe('OPEN');
      const secondPage = responseObligationSchema
        .array()
        .parse(
          (
            await get(
              `${endpoint}?limit=1&before=${encodeURIComponent(boundary.createdAt)}&beforeId=${boundary.id}`,
            ).expect(200)
          ).body,
        );
      expect(secondPage).toHaveLength(1);
      expect(secondPage[0]?.id).not.toBe(boundary.id);
      expect(
        [...firstPage, ...secondPage].map((row) => row.sourceMessageId).sort(),
      ).toEqual(messageIds.sort());

      await get(
        `/api/v1/conversations/${otherConversationId}/response-obligations`,
      ).expect(404);
      await get(`${endpoint}?limit=101`).expect(400);
      await get(`${endpoint}?beforeId=${randomUUID()}`).expect(400);
      await get(`${endpoint}?clinicId=${otherClinicId}`).expect(400);
      const resolvePath = `${endpoint}/${boundary.id}/resolve`;
      const resolve = (
        path: string,
        messageId: string,
        confirmsRequestAnswered = true,
      ) =>
        request(app.getHttpServer())
          .post(path)
          .set('Authorization', `Bearer ${accessToken}`)
          .set('X-Clinic-Id', clinicId)
          .send({ messageId, confirmsRequestAnswered });
      await request(app.getHttpServer()).post(resolvePath).send({}).expect(401);
      await resolve(resolvePath, boundary.sourceMessageId).expect(409);
      const reply = await database.client.message.create({
        data: {
          clinicId,
          conversationId,
          direction: 'OUTBOUND',
          senderType: 'USER',
          sentByUserId: userId,
          messageType: 'TEXT',
          status: 'SENT',
          textBody: 'Owner supplied answer fixture',
          providerMessageId: `wamid.owner.${randomUUID()}`,
        },
      });
      const foreignReply = await database.client.message.create({
        data: {
          clinicId: otherClinicId,
          conversationId: otherConversationId,
          direction: 'OUTBOUND',
          senderType: 'USER',
          sentByUserId: userId,
          messageType: 'TEXT',
          status: 'DELIVERED',
          textBody: 'Other tenant reply fixture',
        },
      });
      await resolve(resolvePath, foreignReply.id).expect(409);
      await resolve(resolvePath, reply.id, false).expect(400);
      await resolve(resolvePath, reply.id).expect(409);
      await database.client.message.update({
        where: { id: reply.id },
        data: { status: 'DELIVERED' },
      });
      await resolve(
        `/api/v1/conversations/${otherConversationId}/response-obligations/${boundary.id}/resolve`,
        reply.id,
      ).expect(404);
      await database.client.message.update({
        where: { id: reply.id },
        data: { senderType: 'BOT' },
      });
      await resolve(resolvePath, reply.id).expect(409);
      await database.client.message.update({
        where: { id: reply.id },
        data: {
          senderType: 'USER',
          createdAt: new Date('2000-01-01T00:00:00Z'),
        },
      });
      await resolve(resolvePath, reply.id).expect(409);
      await database.client.message.update({
        where: { id: reply.id },
        data: { createdAt: new Date() },
      });
      await database.client.message.update({
        where: { id: reply.id },
        data: { sentByUserId: null },
      });
      await resolve(resolvePath, reply.id).expect(409);
      await database.client.message.update({
        where: { id: reply.id },
        data: { sentByUserId: userId },
      });
      await expect(
        app.get(PortfolioObligationResolutionService).resolve(
          {
            clinicId,
            role: 'OWNER',
            readOnlySupport: true,
            membershipId: randomUUID(),
            permissions: ['CONVERSATION_WRITE'],
            timezone: 'UTC',
            currency: 'USD',
          },
          userId,
          conversationId,
          boundary.id,
          { messageId: reply.id, confirmsRequestAnswered: true },
        ),
      ).rejects.toMatchObject({ status: 403 });
      const queuedBefore = queue.jobs.size;
      await Promise.all([
        resolve(resolvePath, reply.id).expect(201),
        resolve(resolvePath, reply.id).expect(201),
      ]);
      expect(
        await database.client.auditLog.count({
          where: {
            clinicId,
            entityId: boundary.id,
            action: 'PORTFOLIO_REQUEST_RESOLVED',
          },
        }),
      ).toBe(1);
      expect(
        await database.client.responseObligation.findUniqueOrThrow({
          where: { id: boundary.id },
        }),
      ).toMatchObject({
        state: 'RESOLVED',
        resolutionEvidence: {
          kind: 'OWNER_CONFIRMED_DELIVERED_REPLY',
          messageId: reply.id,
          actorUserId: userId,
        },
      });
      expect(
        await database.client.conversationTurn.findUniqueOrThrow({
          where: { id: ledgerTurnId },
        }),
      ).toMatchObject({ status: 'DEFERRED' });
      const remaining = secondPage[0];
      if (!remaining) throw new Error('Expected second obligation');
      await resolve(`${endpoint}/${remaining.id}/resolve`, reply.id).expect(
        201,
      );
      expect(
        await database.client.conversationTurn.findUniqueOrThrow({
          where: { id: ledgerTurnId },
        }),
      ).toMatchObject({
        status: 'COMPLETED',
        terminalReason: 'OWNER_CONFIRMED_DELIVERED_REPLY',
      });
      expect(queue.jobs.size).toBe(queuedBefore);
    } finally {
      if (ledgerTurnId)
        await database.client.conversationTurn.deleteMany({
          where: { clinicId, id: ledgerTurnId },
        });
      await database.client.clinicUser.updateMany({
        where: { clinicId, userId },
        data: { role: 'RECEPTIONIST' },
      });
      await database.client.clinic.update({
        where: { id: clinicId },
        data: { portfolioActivatedAt: null },
      });
    }
  });

  it('retrieves conversations beyond the former 250-row cap', async () => {
    const markerId = randomUUID();
    const patients = Array.from({ length: 251 }, (_, index) => ({
      clinicId,
      id: randomUUID(),
      whatsappE164: `+1425${String(index).padStart(7, '0')}`,
    }));
    await database.client.patient.createMany({ data: patients });
    await database.client.conversation.createMany({
      data: patients.map((patient, index) => ({
        clinicId,
        id: index === 250 ? markerId : randomUUID(),
        lastMessageAt: new Date(Date.UTC(2035, 0, 1, 0, 0, 251 - index)),
        patientId: patient.id,
        whatsappPhoneNumberId: `page-test-${String(index)}`,
      })),
    });

    const retrieved: string[] = [];
    let cursor: string | undefined;
    do {
      const query = new URLSearchParams({ limit: '100' });
      if (cursor !== undefined) query.set('cursor', cursor);
      const page = conversationSummarySchema
        .array()
        .parse(
          (
            await request(app.getHttpServer())
              .get(`/api/v1/conversations?${query.toString()}`)
              .set('Authorization', `Bearer ${accessToken}`)
              .set('X-Clinic-Id', clinicId)
              .expect(200)
          ).body,
        );
      retrieved.push(...page.map(({ id }) => id));
      cursor = page.length === 100 ? page.at(-1)?.id : undefined;
    } while (cursor !== undefined);

    expect(retrieved.length).toBeGreaterThan(250);
    expect(retrieved).toContain(markerId);
  });

  it('serves the actionable business handoff queue oldest first across pages', async () => {
    const service = app.get(ConversationsService);
    const now = Date.now();
    const contact = await database.client.patient.create({
      data: {
        clinicId,
        whatsappE164: '+14155550817',
        name: 'Queue test contact',
      },
    });
    const ids: string[] = [];
    try {
      for (const [minutes, closed, claimed] of [
        [20, false, false],
        [50, false, false],
        [90, true, false],
        [100, false, true],
      ] as const) {
        const row = await database.client.conversation.create({
          data: {
            clinicId,
            patientId: contact.id,
            whatsappPhoneNumberId: randomUUID(),
            mode: 'HUMAN',
            status: closed ? 'CLOSED' : 'OPEN',
            handoffRequestedAt: new Date(now - minutes * 60_000),
            handoffReason: 'INQUIRY_SUBMITTED',
            ...(claimed ? { takenOverAt: new Date(now - 1000) } : {}),
            lastMessageAt: new Date(now - minutes * 60_000),
          },
        });
        ids.push(row.id);
      }
      const query = {
        handoffOnly: 'true' as const,
        search: 'Queue test contact',
        limit: 1,
      };
      const first = await service.list(clinicId, query, true);
      expect(first.map(({ id }) => id)).toEqual([ids[1]]);
      const oldest = first[0];
      if (!oldest) throw new Error('Expected the oldest request.');
      const next = await service.list(
        clinicId,
        { ...query, cursor: oldest.id },
        true,
      );
      expect(next.map(({ id }) => id)).toEqual([ids[0]]);
      expect(
        await service.list(clinicId, { ...query, limit: 100 }, true),
      ).toHaveLength(2);
      expect(oldest.handoffReason).toBe('INQUIRY_SUBMITTED');
      const claimed = await service.handoff(clinicId, oldest.id, userId);
      expect(claimed.handoffReason).toBe('INQUIRY_SUBMITTED');
      expect(claimed.takenOverAt).not.toBeNull();
      const resumed = await service.resumeBot(clinicId, oldest.id, userId);
      expect(resumed.handoffReason).toBeNull();
      await database.client.patient.update({
        where: { id: contact.id },
        data: { deletedAt: new Date() },
      });
      expect(await service.list(clinicId, query, true)).toEqual([]);
    } finally {
      await database.client.conversation.deleteMany({
        where: { clinicId, id: { in: ids } },
      });
      await database.client.patient.delete({ where: { id: contact.id } });
    }
  });

  it('requires HUMAN mode before a receptionist can send', async () => {
    const response = await request(app.getHttpServer())
      .post(`/api/v1/conversations/${conversationId}/messages`)
      .set('Authorization', `Bearer ${accessToken}`)
      .set('X-Clinic-Id', clinicId)
      .send({ text: 'Hello from reception.' })
      .expect(409);
    expect(response.body).toMatchObject({ code: 'CONVERSATION_MODE_CONFLICT' });
  });

  it('hands off, persists and audits a manual reply, then resumes the bot', async () => {
    const handoffResponse = await request(app.getHttpServer())
      .post(`/api/v1/conversations/${conversationId}/handoff`)
      .set('Authorization', `Bearer ${accessToken}`)
      .set('X-Clinic-Id', clinicId)
      .expect(201);
    expect(
      conversationActionResultSchema.parse(handoffResponse.body),
    ).toMatchObject({ botState: 'HANDOFF', mode: 'HUMAN' });

    const messageResponse = await request(app.getHttpServer())
      .post(`/api/v1/conversations/${conversationId}/messages`)
      .set('Authorization', `Bearer ${accessToken}`)
      .set('X-Clinic-Id', clinicId)
      .send({ text: ' Hello from reception. ' })
      .expect(201);
    const queued = queuedManualMessageSchema.parse(messageResponse.body);
    expect(queue.jobs.get(queued.id)).toMatchObject({
      clinicId,
      messageId: queued.id,
    });
    expect(
      await database.client.message.findUniqueOrThrow({
        where: { id: queued.id },
      }),
    ).toMatchObject({
      clinicId,
      conversationId,
      senderType: 'USER',
      sentByUserId: userId,
      status: 'QUEUED',
      textBody: 'Hello from reception.',
    });

    const resumedResponse = await request(app.getHttpServer())
      .post(`/api/v1/conversations/${conversationId}/resume-bot`)
      .set('Authorization', `Bearer ${accessToken}`)
      .set('X-Clinic-Id', clinicId)
      .expect(201);
    expect(
      conversationActionResultSchema.parse(resumedResponse.body),
    ).toMatchObject({
      botState: 'ROOT_MENU',
      handoffRequestedAt: null,
      mode: 'BOT',
    });
    const actions = await database.client.auditLog.findMany({
      select: { action: true },
      where: { clinicId, entityId: conversationId },
    });
    expect(actions.map(({ action }) => action)).toEqual(
      expect.arrayContaining([
        'CONVERSATION_HANDOFF',
        'CONVERSATION_MANUAL_MESSAGE_QUEUED',
        'CONVERSATION_BOT_RESUMED',
      ]),
    );
  });

  it('never resolves another tenant conversation through an owned clinic', async () => {
    const response = await request(app.getHttpServer())
      .post(`/api/v1/conversations/${otherConversationId}/handoff`)
      .set('Authorization', `Bearer ${accessToken}`)
      .set('X-Clinic-Id', clinicId)
      .expect(404);
    expect(response.body).toMatchObject({ code: 'CONVERSATION_NOT_FOUND' });
    expect(
      await database.client.conversation.findUniqueOrThrow({
        where: { id: otherConversationId },
      }),
    ).toMatchObject({ mode: 'BOT' });
  });

  it('returns a stable conflict when the free-form reply window is closed', async () => {
    await database.client.conversation.update({
      data: {
        lastInboundAt: new Date(Date.now() - 25 * 60 * 60 * 1_000),
        mode: 'HUMAN',
      },
      where: { id: conversationId },
    });
    const response = await request(app.getHttpServer())
      .post(`/api/v1/conversations/${conversationId}/messages`)
      .set('Authorization', `Bearer ${accessToken}`)
      .set('X-Clinic-Id', clinicId)
      .send({ text: 'This must not be persisted.' })
      .expect(409);
    expect(response.body).toMatchObject({ code: 'MESSAGING_WINDOW_CLOSED' });
    expect(
      await database.client.message.count({
        where: { conversationId, textBody: 'This must not be persisted.' },
      }),
    ).toBe(0);
    await database.client.conversation.update({
      data: { lastInboundAt: new Date(), mode: 'BOT' },
      where: { id: conversationId },
    });
  });

  it('lists and sends a clinic-scoped approved template when normal replies are closed', async () => {
    await database.client.conversation.update({
      data: {
        lastInboundAt: new Date(Date.now() - 25 * 60 * 60 * 1_000),
        mode: 'HUMAN',
      },
      where: { id: conversationId },
    });
    const optionsResponse = await request(app.getHttpServer())
      .get(`/api/v1/conversations/${conversationId}/templates`)
      .set('Authorization', `Bearer ${accessToken}`)
      .set('X-Clinic-Id', clinicId)
      .expect(200);
    const options = conversationTemplateOptionSchema
      .array()
      .parse(optionsResponse.body);
    expect(options).toEqual([
      expect.objectContaining({ id: templateId, name: 'patient_contact' }),
    ]);

    const sendResponse = await request(app.getHttpServer())
      .post(`/api/v1/conversations/${conversationId}/template-messages`)
      .set('Authorization', `Bearer ${accessToken}`)
      .set('X-Clinic-Id', clinicId)
      .send({ templateId })
      .expect(201);
    const queued = queuedManualMessageSchema.parse(sendResponse.body);
    expect(queue.jobs.get(queued.id)).toMatchObject({
      clinicId,
      messageId: queued.id,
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
      sentByUserId: userId,
      status: 'QUEUED',
      structuredPayloadJson: {
        languageCode: 'en_US',
        templateName: 'patient_contact',
        type: 'TEMPLATE',
      },
    });

    await request(app.getHttpServer())
      .post(`/api/v1/conversations/${conversationId}/template-messages`)
      .set('Authorization', `Bearer ${accessToken}`)
      .set('X-Clinic-Id', clinicId)
      .send({ templateId: otherTemplateId })
      .expect(404);
    await database.client.conversation.update({
      data: { lastInboundAt: new Date(), mode: 'BOT' },
      where: { id: conversationId },
    });
  });

  it('lists real thread context, assigns staff, and clears unread state', async () => {
    const listResponse = await request(app.getHttpServer())
      .get('/api/v1/conversations?search=%2B14155550801')
      .set('Authorization', `Bearer ${accessToken}`)
      .set('X-Clinic-Id', clinicId)
      .expect(200);
    expect(listResponse.body).toEqual([
      expect.objectContaining({
        clinicId,
        id: conversationId,
        unreadCount: 2,
      }),
    ]);

    const detailResponse = await request(app.getHttpServer())
      .get(`/api/v1/conversations/${conversationId}`)
      .set('Authorization', `Bearer ${accessToken}`)
      .set('X-Clinic-Id', clinicId)
      .expect(200);
    expect(detailResponse.body).toMatchObject({
      id: conversationId,
      upcomingAppointment: { id: appointmentId },
    });

    await database.client.message.create({
      data: {
        clinicId,
        conversationId,
        direction: 'INBOUND',
        messageType: 'INTERACTIVE',
        senderType: 'PATIENT',
        status: 'RECEIVED',
        structuredPayloadJson: {
          id: 'signed-action-not-for-display',
          title: 'Book Appointment',
          type: 'LIST_REPLY',
        },
      },
    });
    const messagesResponse = await request(app.getHttpServer())
      .get(`/api/v1/conversations/${conversationId}/messages`)
      .set('Authorization', `Bearer ${accessToken}`)
      .set('X-Clinic-Id', clinicId)
      .expect(200);
    expect(messagesResponse.body).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          conversationId,
          messageType: 'INTERACTIVE',
          textBody: 'Selected: Book Appointment',
        }),
        expect.objectContaining({
          conversationId,
          senderType: 'USER',
          textBody: 'Hello from reception.',
        }),
      ]),
    );

    await request(app.getHttpServer())
      .post(`/api/v1/conversations/${conversationId}/assign`)
      .set('Authorization', `Bearer ${accessToken}`)
      .set('X-Clinic-Id', clinicId)
      .send({ userId })
      .expect(201);
    await request(app.getHttpServer())
      .post(`/api/v1/conversations/${conversationId}/read`)
      .set('Authorization', `Bearer ${accessToken}`)
      .set('X-Clinic-Id', clinicId)
      .expect(201);
    expect(
      await database.client.conversation.findUniqueOrThrow({
        where: { id: conversationId },
      }),
    ).toMatchObject({ assignedUserId: userId, unreadCount: 0 });
  });

  it('paginates every message when the page boundary shares one timestamp', async () => {
    const sharedCreatedAt = new Date('2035-01-01T00:00:00.000Z');
    const collisionIds: string[] = [];
    for (let index = 0; index < 5; index += 1) {
      const message = await database.client.message.create({
        data: {
          clinicId,
          conversationId,
          createdAt: sharedCreatedAt,
          direction: 'INBOUND',
          messageType: 'TEXT',
          senderType: 'PATIENT',
          status: 'RECEIVED',
          textBody: `Boundary message ${String(index + 1)}`,
        },
      });
      collisionIds.push(message.id);
    }

    await request(app.getHttpServer())
      .get(
        `/api/v1/conversations/${conversationId}/messages?limit=2&before=${encodeURIComponent(sharedCreatedAt.toISOString())}`,
      )
      .set('Authorization', `Bearer ${accessToken}`)
      .set('X-Clinic-Id', clinicId)
      .expect(400);

    const receivedIds: string[] = [];
    let cursor = '';
    for (let page = 0; page < 4; page += 1) {
      const response = await request(app.getHttpServer())
        .get(
          `/api/v1/conversations/${conversationId}/messages?limit=2${cursor}`,
        )
        .set('Authorization', `Bearer ${accessToken}`)
        .set('X-Clinic-Id', clinicId)
        .expect(200);
      const messages = response.body as { createdAt: string; id: string }[];
      receivedIds.push(...messages.map(({ id }) => id));
      const boundary = messages[0];
      if (boundary === undefined) break;
      cursor = `&before=${encodeURIComponent(boundary.createdAt)}&beforeId=${boundary.id}`;
      if (collisionIds.every((id) => receivedIds.includes(id))) break;
    }

    const receivedCollisionIds = receivedIds.filter((id) =>
      collisionIds.includes(id),
    );
    expect(new Set(receivedCollisionIds)).toEqual(new Set(collisionIds));
    expect(receivedCollisionIds).toHaveLength(collisionIds.length);
  });
});
