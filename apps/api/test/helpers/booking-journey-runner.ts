import { createHmac, randomUUID } from 'node:crypto';
import type { Server } from 'node:http';
import type { INestApplication } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import request from 'supertest';
import { vi } from 'vitest';
import { authResponseSchema } from '@clinic/contracts';
import { Prisma } from '@clinic/database';
import { PasswordHasher } from '../../src/auth/password-hasher.service.js';
import type { DatabaseService } from '../../src/database/database.service.js';
import { DurableTurnStore } from '../../src/portfolio/turns/durable-turn-store.js';
import { PORTFOLIO_TURN_GROUP_POLICY } from '../../src/portfolio/turns/grouping-policy.js';
import { PortfolioTurnProcessorService } from '../../src/portfolio/turns/portfolio-turn-processor.service.js';
import { CredentialCipher } from '../../src/whatsapp/credentials/credential-cipher.js';
import type {
  MetaHttpClient,
  MetaHttpGetRequest,
  MetaHttpRequest,
  MetaHttpResponse,
} from '../../src/whatsapp/meta/meta-http-client.js';
import { META_PROVIDER_NAME } from '../../src/whatsapp/meta/meta.constants.js';
import type {
  OutboundMessageJobData,
  OutboundMessageQueue,
} from '../../src/whatsapp/outbound/outbound-message-queue.js';
import { OutboundMessageProcessor } from '../../src/whatsapp/outbound/outbound-message-processor.service.js';
import { WebhookEventProcessor } from '../../src/whatsapp/processing/webhook-event-processor.service.js';
import type {
  ReadReceiptJobData,
  ReadReceiptQueue,
} from '../../src/whatsapp/read-receipts/read-receipt-queue.js';
import type {
  WebhookJobData,
  WebhookQueue,
} from '../../src/whatsapp/webhooks/webhook-queue.js';

export class RecordingWebhookQueue implements WebhookQueue {
  readonly jobs = new Map<string, WebhookJobData>();
  enqueue(data: WebhookJobData): Promise<void> {
    this.jobs.set(data.webhookEventId, data);
    return Promise.resolve();
  }
}

export class RecordingOutboundQueue implements OutboundMessageQueue {
  readonly jobs = new Map<string, OutboundMessageJobData>();
  enqueue(data: OutboundMessageJobData): Promise<void> {
    this.jobs.set(data.messageId, data);
    return Promise.resolve();
  }
}

export class RecordingReadReceiptQueue implements ReadReceiptQueue {
  readonly jobs: ReadReceiptJobData[] = [];
  enqueue(data: ReadReceiptJobData): Promise<void> {
    this.jobs.push(data);
    return Promise.resolve();
  }
}

export class RecordingMetaHttpClient implements MetaHttpClient {
  readonly requests: MetaHttpRequest[] = [];
  nextFailure: { status: number; body: unknown } | null = null;
  nextThrow: Error | null = null;
  get(_input: MetaHttpGetRequest): Promise<MetaHttpResponse> {
    return Promise.reject(new Error('Unexpected Meta GET request.'));
  }
  post(input: MetaHttpRequest): Promise<MetaHttpResponse> {
    this.requests.push(input);
    if (this.nextThrow) {
      const err = this.nextThrow;
      this.nextThrow = null;
      return Promise.reject(err);
    }
    if (this.nextFailure) {
      const failure = this.nextFailure;
      this.nextFailure = null;
      return Promise.resolve({
        status: failure.status,
        headers: {},
        body: failure.body,
      });
    }
    return Promise.resolve({
      status: 200,
      headers: {},
      body: {
        contacts: [{ wa_id: '14155550100' }],
        messages: [{ id: `wamid.out.${randomUUID()}` }],
      },
    });
  }
}

export interface JourneyBusiness {
  clinicId: string;
  connectionId: string;
  phoneNumberId: string;
  meetingTypes: { id: string; name: string; durationMinutes: number }[];
  patientId: string;
  customerPhone: string;
  ownerId: string;
  ownerToken: string;
  timezone: string;
}

export interface ModelTurnPayload {
  spans: {
    id: string;
    messageId: string;
    startUtf16: number;
    endUtf16: number;
    text: string | null;
  }[];
  currentInputs: { id: string; text: string; receivedAt: string }[];
  clock: {
    observedAt: string;
    timezone: string;
    localDate: string;
    localTime: string;
  };
  bookingConfiguration: {
    bookable: boolean;
    timezone: string;
    meetingTypes: { id: string; name: string; durationMinutes: number }[];
  };
  customerIdentity: { contactId: string; name: string | null };
  customerMeetings: {
    evidenceId: string;
    id: string;
    meetingTypeId: string;
    startsAt: string;
    endsAt: string;
    status: string;
    localDate: string;
    localStart: string;
    localEnd: string;
  }[];
  offeredSlots: {
    slotRef: string;
    meetingTypeId: string;
    startsAt: string;
    localDate: string;
    localTime: string;
  }[];
  customerFacts: {
    id: string;
    factRef: string;
    inquiryId: string | null;
    field: string;
    valueText: string;
  }[];
  customerRecallEvidence: {
    evidenceId: string;
    factId: string | null;
    inquiryId: string | null;
    field: string;
    text: string;
  }[];
  objectives: { id: string; subject: string; status: string }[];
  obligations: {
    id: string;
    sourceSpanId: string;
    state: string;
    excerpt: string;
  }[];
  recentDialogue: { id: string; direction: string; text: string }[];
  publishedFacts: { id: string; question: string; answer: string }[];
  proposedActions?: {
    id: string;
    spanIds: string[];
    action: { capability: string; input: Record<string, unknown> };
  }[];
  readResults?: {
    evidenceId: string;
    segmentId: string;
    meetingTypeId: string;
    date: string;
    timezone: string;
    slots: string[];
    requestedTimeCheck?: {
      requestedLocalTime: string;
      available: boolean;
      reason: string;
      existingStatus?: string;
      matchingSlotRef?: string;
      closestStartsAt?: string[];
      closestSlotRefs: string[];
    };
    localSlots: {
      startsAt: string;
      localDate: string;
      localTime: string;
      slotRef?: string;
    }[];
  }[];
  actionResults?: {
    evidenceId: string;
    segmentId: string;
    capability: string;
    status: string;
    existingStatus?: string;
    meetingId?: string;
    localDate?: string;
    localStart?: string;
    timezone?: string;
    confirmed?: boolean;
    pendingOwnerApproval?: boolean;
  }[];
  memoryActionResults?: {
    evidenceId: string;
    segmentId: string;
    capability: string;
    status: string;
    inquiryId?: string;
    factId?: string;
    field?: string;
    valueText?: string;
  }[];
  workflowText?: string;
  structuralReasons?: { reason: string }[];
  draft?: { units: { id: string; spanIds: string[]; text: string }[] };
  composedText?: string;
}

export function must<T>(
  value: T | null | undefined,
  label = 'Expected value',
): T {
  if (value === null || value === undefined) throw new Error(label);
  return value;
}

export function futureDayIso(daysAhead: number, timezone = 'UTC'): string {
  const target = new Date();
  target.setUTCDate(target.getUTCDate() + daysAhead);
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: timezone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(target);
}

export async function setupJourneyBusiness(
  app: INestApplication,
  db: DatabaseService,
  tracker: { clinicIds: string[]; userIds: string[] },
  options: {
    mode: 'INSTANT' | 'OWNER_APPROVAL' | 'REQUEST_ONLY';
    timezone?: string;
    meetingTypeCount?: number;
    bufferBeforeMinutes?: number;
    bufferAfterMinutes?: number;
    minimumNoticeMinutes?: number;
    maximumAdvanceDays?: number;
    closedDates?: string[];
    windows?: { startMinute: number; endMinute: number }[];
    customerName?: string | null;
    customerPhone?: string;
    engineVersion?: 1 | 2;
    conversationMode?: 'BOT' | 'HUMAN';
    withOwnerToken?: boolean;
  },
): Promise<JourneyBusiness> {
  const timezone = options.timezone ?? 'UTC';
  const count = options.meetingTypeCount ?? 1;
  const typeDefs = [
    {
      id: randomUUID(),
      name: 'Discovery Call',
      durationMinutes: 30,
      active: true,
    },
    {
      id: randomUUID(),
      name: 'Strategy Session',
      durationMinutes: 60,
      active: true,
    },
    {
      id: randomUUID(),
      name: 'Executive Review',
      durationMinutes: 45,
      active: true,
    },
  ].slice(0, count);
  const phoneNumberId = String(8_000_000_000_100 + tracker.clinicIds.length);
  const clinic = await db.client.clinic.create({
    data: {
      name: 'Apex Advisory Studio',
      slug: `journey-${randomUUID()}`,
      currency: 'INR',
      timezone,
      email: 'studio@apex.example.test',
      phone: '+918000000001',
      businessWorkspace: true,
      portfolioActivatedAt: new Date(),
    },
  });
  tracker.clinicIds.push(clinic.id);
  await db.client.portfolioProfile.create({
    data: {
      clinicId: clinic.id,
      ownerName: 'Meera Kapoor',
      category: 'CONSULTANT',
      description: 'Product strategy and architecture advisory',
      address: '14 MG Road, Bengaluru',
      timezone,
    },
  });
  const cipher = app.get(CredentialCipher);
  const verifyPlain = `verify-${randomUUID()}`;
  const accessToken = cipher.encrypt('meta-token-synthetic');
  const verifyToken = cipher.encrypt(verifyPlain);
  const connection = await db.client.whatsAppConnection.create({
    data: {
      clinicId: clinic.id,
      provider: META_PROVIDER_NAME,
      connectionStatus: 'CONNECTED',
      displayPhoneNumber: `+1415555${String(tracker.clinicIds.length).padStart(4, '0')}`,
      phoneNumberId,
      wabaId: `waba-${randomUUID()}`,
      accessTokenCiphertext: accessToken.ciphertext,
      tokenKeyVersion: accessToken.keyVersion,
      verifyTokenCiphertext: verifyToken.ciphertext,
      verifyTokenHash: cipher.hashLookup(verifyPlain),
    },
  });
  const policy = {
    businessId: clinic.id,
    mode: options.mode,
    timezone,
    bufferBeforeMinutes: options.bufferBeforeMinutes ?? 0,
    bufferAfterMinutes: options.bufferAfterMinutes ?? 0,
    minimumNoticeMinutes: options.minimumNoticeMinutes ?? 0,
    maximumAdvanceDays: options.maximumAdvanceDays ?? 60,
    meetingTypes: typeDefs,
    weeklyHours: Array.from({ length: 7 }, (_, weekday) => ({
      weekday,
      windows: options.windows ?? [{ startMinute: 0, endMinute: 1440 }],
      breaks: [],
    })),
    closedDates: options.closedDates ?? [],
    updatedAt: new Date().toISOString(),
  };
  await db.client.portfolioCalendar.create({
    data: {
      clinicId: clinic.id,
      timezone,
      mode: options.mode,
      policyJson: policy,
    },
  });
  await db.client.portfolioAssistant.create({
    data: {
      clinicId: clinic.id,
      aiEnabled: true,
      welcomeText: 'Hello from Apex Advisory Studio.',
      fallbackText: 'I could not complete that right now. The owner can help.',
      itemsJson: [
        {
          id: randomUUID(),
          question: 'What are your published hours and remote support policy?',
          answer:
            'We operate 24/7 for scheduled calls and support remote projects worldwide.',
          keywords: ['hours', 'remote', 'office'],
          enabled: true,
          showInMenu: true,
        },
      ],
    },
  });
  await db.client.portfolioAutomationRuntime.create({
    data: {
      clinicId: clinic.id,
      engineVersion: options.engineVersion ?? 2,
      phase: 'ACTIVE',
    },
  });
  const customerPhone = options.customerPhone ?? '+14155550155';
  const patient = await db.client.patient.create({
    data: {
      clinicId: clinic.id,
      whatsappE164: customerPhone,
      name:
        options.customerName === undefined
          ? 'Asha Verma'
          : options.customerName,
    },
  });
  if (options.conversationMode === 'HUMAN') {
    await db.client.conversation.create({
      data: {
        clinicId: clinic.id,
        patientId: patient.id,
        whatsappPhoneNumberId: phoneNumberId,
        mode: 'HUMAN',
        takenOverAt: new Date(),
      },
    });
  }
  const password = 'Synthetic-Journey-Owner-Password';
  const email = `owner-${randomUUID()}@example.test`;
  const owner = await db.client.user.create({
    data: {
      email,
      name: 'Meera Kapoor',
      emailVerifiedAt: new Date(),
      passwordHash: await new PasswordHasher().hash(password),
      memberships: { create: { clinicId: clinic.id, role: 'OWNER' } },
    },
  });
  tracker.userIds.push(owner.id);
  let ownerToken = '';
  if (options.withOwnerToken) {
    const login = await request(app.getHttpServer() as Server)
      .post('/api/v1/auth/login')
      .send({ identifier: email, password })
      .expect(200);
    ownerToken = authResponseSchema.parse(login.body).accessToken;
  }
  return {
    clinicId: clinic.id,
    connectionId: connection.id,
    phoneNumberId,
    meetingTypes: typeDefs,
    patientId: patient.id,
    customerPhone,
    ownerId: owner.id,
    ownerToken,
    timezone,
  };
}

export function stubTurnModels(
  handler: (
    schemaName: string,
    input: ModelTurnPayload,
    callIndex: number,
  ) => unknown,
) {
  let index = 0;
  const fetchMock = vi.fn(async (_url: unknown, init?: RequestInit) => {
    if (typeof init?.body !== 'string') {
      throw new Error('Expected OpenRouter JSON body');
    }
    const parsed = JSON.parse(init.body) as {
      response_format: { json_schema: { name: string } };
      messages: { content: string }[];
    };
    const schemaName = parsed.response_format.json_schema.name;
    const payload = JSON.parse(
      parsed.messages[1]?.content ?? '{}',
    ) as ModelTurnPayload;
    try {
      const result = await handler(schemaName, payload, index++);
      return new Response(
        JSON.stringify({
          choices: [
            {
              finish_reason: 'stop',
              message: { content: JSON.stringify(result) },
            },
          ],
          usage: { prompt_tokens: 20, completion_tokens: 15, cost: 0.0001 },
        }),
        { status: 200 },
      );
    } catch (error) {
      const errObj =
        error && typeof error === 'object'
          ? (error as { status?: unknown })
          : null;
      const status =
        typeof errObj?.status === 'number' ? errObj.status : undefined;
      if (status) {
        return new Response(
          JSON.stringify({ error: { message: 'Synthetic provider fault' } }),
          { status },
        );
      }
      throw error;
    }
  });
  vi.stubGlobal('fetch', fetchMock);
  return fetchMock;
}

const lastBurstEndSecByClinic = new Map<string, number>();

export async function ingestSignedBurst(
  app: INestApplication,
  db: DatabaseService,
  webhookQueue: RecordingWebhookQueue,
  business: JourneyBusiness,
  messages: {
    text: string;
    messageType?: 'TEXT' | 'IMAGE' | 'AUDIO';
    deliveryCopies?: 1 | 2;
    workerCopies?: 1 | 2;
    providerTimestamp?: number;
  }[],
) {
  const prevEnd = lastBurstEndSecByClinic.get(business.clinicId) ?? 0;
  const baseSec = Math.max(Math.ceil(Date.now() / 1000) + 1, prevEnd + 1);
  lastBurstEndSecByClinic.set(business.clinicId, baseSec + messages.length);
  const appSecret =
    app.get(ConfigService).get<string>('META_APP_SECRET') ??
    process.env.META_APP_SECRET ??
    '';
  const messageIds: string[] = [];
  let conversationId = '';
  for (const [idx, msg] of messages.entries()) {
    const eventId = `wamid.in.${randomUUID()}`;
    const type = msg.messageType ?? 'TEXT';
    const rawBody = JSON.stringify({
      object: 'whatsapp_business_account',
      entry: [
        {
          changes: [
            {
              field: 'messages',
              value: {
                metadata: { phone_number_id: business.phoneNumberId },
                messages: [
                  {
                    from: business.customerPhone.replace(/^\+/, ''),
                    id: eventId,
                    type:
                      type === 'IMAGE'
                        ? 'image'
                        : type === 'AUDIO'
                          ? 'audio'
                          : 'text',
                    timestamp: String(msg.providerTimestamp ?? baseSec + idx),
                    ...(type === 'TEXT'
                      ? { text: { body: msg.text } }
                      : {
                          image: {
                            id: 'media-fixture-1',
                            mime_type: 'image/jpeg',
                            sha256: 'sha-fixture',
                          },
                        }),
                  },
                ],
              },
            },
          ],
        },
      ],
    });
    const sig =
      'sha256=' + createHmac('sha256', appSecret).update(rawBody).digest('hex');
    await Promise.all(
      Array.from({ length: msg.deliveryCopies ?? 1 }, () =>
        request(app.getHttpServer() as Server)
          .post('/webhooks/whatsapp')
          .set('Content-Type', 'application/json')
          .set('X-Hub-Signature-256', sig)
          .send(rawBody)
          .expect(200),
      ),
    );
    const event = await db.client.webhookEvent.findFirstOrThrow({
      where: { clinicId: business.clinicId, eventKey: eventId },
    });
    const job = must(webhookQueue.jobs.get(event.id), 'Expected webhook job');
    await Promise.all(
      Array.from({ length: msg.workerCopies ?? 1 }, () =>
        app.get(WebhookEventProcessor).process(job),
      ),
    );
    const persisted = await db.client.message.findFirstOrThrow({
      where: { clinicId: business.clinicId, providerMessageId: eventId },
    });
    messageIds.push(persisted.id);
    conversationId = persisted.conversationId;
  }
  return { conversationId, messageIds };
}

export async function agePendingAdmissionsForGrouping(
  db: DatabaseService,
  business: JourneyBusiness,
  conversationId: string,
) {
  await db.client.$executeRaw(
    Prisma.sql`UPDATE webhook_events w SET received_at = w.received_at - interval '15 seconds'
      FROM messages m, portfolio_turn_admissions a
      WHERE a.clinic_id = ${business.clinicId}::uuid
        AND a.conversation_id = ${conversationId}::uuid
        AND a.contact_id = ${business.patientId}::uuid
        AND a.state = 'PENDING'
        AND m.id = a.message_id
        AND w.clinic_id = m.clinic_id
        AND w.event_key = m.provider_message_id`,
  );
  await db.client.$executeRaw(
    Prisma.sql`UPDATE portfolio_turn_admissions SET created_at = created_at - interval '15 seconds'
      WHERE clinic_id = ${business.clinicId}::uuid
        AND conversation_id = ${conversationId}::uuid
        AND contact_id = ${business.patientId}::uuid
        AND state = 'PENDING'`,
  );
}

export async function processAdmittedTurnAndDeliver(
  app: INestApplication,
  db: DatabaseService,
  webhookQueue: RecordingWebhookQueue,
  outboundQueue: RecordingOutboundQueue,
  business: JourneyBusiness,
  conversationId: string,
  options: {
    deliveryStatus?: 'DELIVERED' | 'FAILED';
    skipOutbound?: boolean;
  } = {},
) {
  const scope = {
    clinicId: business.clinicId,
    conversationId,
    contactId: business.patientId,
  };
  const store = new DurableTurnStore(db.client);
  await agePendingAdmissionsForGrouping(db, business, conversationId);
  await db.client.$transaction((tx) =>
    store.stageAdmittedGroupInTransaction(
      tx,
      scope,
      PORTFOLIO_TURN_GROUP_POLICY,
    ),
  );
  await app.get(PortfolioTurnProcessorService).processNext(scope);
  const turn = await db.client.conversationTurn.findFirstOrThrow({
    where: scope,
    orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
  });
  const envelope = await db.client.portfolioTurnEnvelope.findFirst({
    where: { turnId: turn.id },
    include: { message: true },
  });
  if (envelope && !options.skipOutbound) {
    const outJob = outboundQueue.jobs.get(envelope.messageId) ?? {
      clinicId: business.clinicId,
      messageId: envelope.messageId,
      whatsappConnectionId: business.connectionId,
    };
    await app.get(OutboundMessageProcessor).process(outJob);
    const updatedOut = await db.client.message.findUniqueOrThrow({
      where: { id: envelope.messageId },
    });
    if (updatedOut.providerMessageId && options.deliveryStatus) {
      await applyProviderDeliveryStatus(
        app,
        db,
        webhookQueue,
        business,
        updatedOut.providerMessageId,
        options.deliveryStatus,
      );
    }
  }
  const latestTurn = await db.client.conversationTurn.findUniqueOrThrow({
    where: { id: turn.id },
  });
  const latestMsg = envelope
    ? await db.client.message.findUnique({ where: { id: envelope.messageId } })
    : null;
  return { turn: latestTurn, outboundMessage: latestMsg };
}

export async function applyProviderDeliveryStatus(
  app: INestApplication,
  db: DatabaseService,
  webhookQueue: RecordingWebhookQueue,
  business: JourneyBusiness,
  providerMessageId: string,
  status: 'SENT' | 'DELIVERED' | 'READ' | 'FAILED',
) {
  const rawBody = JSON.stringify({
    object: 'whatsapp_business_account',
    entry: [
      {
        changes: [
          {
            field: 'messages',
            value: {
              metadata: { phone_number_id: business.phoneNumberId },
              statuses: [
                {
                  id: providerMessageId,
                  status: status.toLowerCase(),
                  timestamp: String(Math.floor(Date.now() / 1000)),
                  recipient_id: business.customerPhone.replace(/^\+/, ''),
                  ...(status === 'FAILED'
                    ? {
                        errors: [
                          {
                            code: 131026,
                            title: 'Message undeliverable',
                            message: 'Message undeliverable',
                          },
                        ],
                      }
                    : {}),
                },
              ],
            },
          },
        ],
      },
    ],
  });
  const appSecret =
    app.get(ConfigService).get<string>('META_APP_SECRET') ??
    process.env.META_APP_SECRET ??
    '';
  const sig =
    'sha256=' + createHmac('sha256', appSecret).update(rawBody).digest('hex');
  await request(app.getHttpServer() as Server)
    .post('/webhooks/whatsapp')
    .set('Content-Type', 'application/json')
    .set('X-Hub-Signature-256', sig)
    .send(rawBody)
    .expect(200);
  const event = await db.client.webhookEvent.findFirstOrThrow({
    where: {
      clinicId: business.clinicId,
      eventKey: { startsWith: `${providerMessageId}:` },
    },
    orderBy: { receivedAt: 'desc' },
  });
  const job = must(webhookQueue.jobs.get(event.id), 'Expected status job');
  await app.get(WebhookEventProcessor).process(job);
}

export async function clearTurnStateForRetry(
  db: DatabaseService,
  turnId: string,
) {
  // Helper for tests verifying bounded transient backoff without waiting 10s wall-clock.
  await db.client.$executeRaw(
    Prisma.sql`UPDATE conversation_turns SET updated_at = updated_at - interval '120 seconds' WHERE id = ${turnId}::uuid`,
  );
}
