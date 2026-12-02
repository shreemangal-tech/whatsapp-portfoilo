import { Prisma } from '@clinic/database';
import {
  defaultDeferredAcknowledgement,
  mediaDeferredAcknowledgement,
  deferredAcknowledgementSchema,
} from '../src/portfolio/turns/turn-deferred-acknowledgement.js';
import { eraseContactMemory } from '../src/portfolio/turns/memory-store.js';
import { deferNoticeToActionReply } from '../src/portfolio/turns/turn-delivery-reconciliation.js';
import { replaySignedMetaInput } from './helpers/signed-meta-replay.js';
import { withTenantTransaction } from '../src/database/tenant-transaction-context.js';
import {
  PORTFOLIO_TURN_GROUP_POLICY,
  TurnGroupInputError,
} from '../src/portfolio/turns/grouping-policy.js';
import { actionJournalSchema } from '../src/portfolio/turns/turn-action-journal.js';
import {
  validateAnalysis,
  type ResponseAnalysis,
} from '../src/portfolio/turns/analysis-contract.js';
import {
  turnContextEvidence,
  turnAnalysisReferences,
} from '../src/portfolio/turns/turn-model-context.js';
import {
  availabilityReadSchema,
  readTurnAvailability,
  validateAvailabilityReads,
} from '../src/portfolio/turns/turn-availability.js';
import { executeTurnMemoryAndObjectiveActions } from '../src/portfolio/turns/turn-memory-objective-actions.js';
import { applyActionAuthorization } from '../src/portfolio/turns/turn-action-authorization.js';
import { createHash, createHmac, randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import {
  afterAll,
  afterEach,
  beforeAll,
  describe,
  expect,
  it,
  vi,
} from 'vitest';
import { AppModule } from '../src/app.module.js';
import { configureApplication } from '../src/app.setup.js';
import { DatabaseService } from '../src/database/database.service.js';
import { PortfolioApprovedRecoveryService } from '../src/portfolio/portfolio-approved-recovery.service.js';
import { PortfolioMeetingsService } from '../src/portfolio/portfolio-meetings.service.js';
import { PortfolioMeetingNotificationService } from '../src/portfolio/portfolio-meeting-notification.service.js';
import { PortfolioTurnPlannerService } from '../src/portfolio/portfolio-turn-planner.service.js';
import { calendarOfferChoices } from '../src/portfolio/turns/turn-calendar-offers.js';
import { committedReplyPlanSchema } from '../src/portfolio/turns/portfolio-frozen-reply.service.js';
import {
  ContextBuilder,
  offeredSlotRef,
} from '../src/portfolio/turns/context-builder.js';
import { DurableTurnStore } from '../src/portfolio/turns/durable-turn-store.js';
import { PortfolioTurnProcessorService } from '../src/portfolio/turns/portfolio-turn-processor.service.js';
import { PortfolioTurnModelService } from '../src/portfolio/turns/portfolio-turn-model.service.js';
import { OutboundMessageService } from '../src/whatsapp/outbound/outbound-message.service.js';
import {
  executeTurnBookingActions,
  type BookingActionResult,
} from '../src/portfolio/turns/turn-booking-actions.js';
import { buildTurnSpans } from '../src/portfolio/turns/turn-foundation.js';
import { alreadyAcknowledgedRecovery } from '../src/portfolio/turns/turn-recovery-policy.js';
import { CredentialCipher } from '../src/whatsapp/credentials/credential-cipher.js';
import {
  META_HTTP_CLIENT,
  type MetaHttpClient,
  type MetaHttpGetRequest,
  type MetaHttpRequest,
  type MetaHttpResponse,
} from '../src/whatsapp/meta/meta-http-client.js';
import { META_PROVIDER_NAME } from '../src/whatsapp/meta/meta.constants.js';
import {
  OUTBOUND_MESSAGE_QUEUE,
  type OutboundMessageJobData,
  type OutboundMessageQueue,
} from '../src/whatsapp/outbound/outbound-message-queue.js';
import { OutboundMessageProcessor } from '../src/whatsapp/outbound/outbound-message-processor.service.js';
import { outboundMessageContentSchema } from '../src/whatsapp/outbound/outbound-message.types.js';
import { WebhookEventProcessor } from '../src/whatsapp/processing/webhook-event-processor.service.js';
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

const connectionString = process.env.DATABASE_URL;
if (
  !connectionString ||
  !new URL(connectionString).pathname.endsWith('_test')
) {
  throw new Error('P2 booking action tests require a _test database.');
}

process.env.AUTH_SECRET = 'test-only-auth-secret-at-least-32-characters';
process.env.META_APP_SECRET = 'test-only-meta-application-secret';
process.env.QUEUE_WORKERS_ENABLED = 'false';
process.env.OPENROUTER_API_KEY = 'test-only-openrouter-key';
process.env.PORTFOLIO_ANALYZER_MODEL = 'test/analyzer-model';
process.env.PORTFOLIO_VERIFIER_MODEL = 'test/verifier-model';
process.env.PORTFOLIO_AI_CONTACT_ATTEMPTS_PER_MINUTE = '50';

function must<T>(value: T | null | undefined, message = 'Expected value'): T {
  if (value === null || value === undefined) throw new Error(message);
  return value;
}

function auditTrace(event: string, json: string): void {
  // Direct output survives the runner's suppression of successful console logs.
  // Callers serialize only synthetic fixture trace data, never credentials.
  process.stdout.write(event + ' ' + json + '\n');
}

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
      status: 200,
      headers: {},
      body: {
        contacts: [{ wa_id: '14155550100' }],
        messages: [{ id: `wamid.out.${randomUUID()}` }],
      },
    });
  }
}

interface AnalyzerTurnInput {
  analysis?: ResponseAnalysis;
  validatedAnalysis?: ResponseAnalysis;
  recentDialogue?: { direction: string; text: string }[];
  structuralReasons?: { reason: string }[];
  draft?: { units: { id: string; evidenceIds: string[]; text: string }[] };
  customerIdentity: { name: string | null };
  nonResolvingSpanIds?: string[];
  proposedActions?: { id: string }[];
  spans: {
    id: string;
    messageId: string;
    startUtf16: number;
    endUtf16: number;
  }[];
  customerMeetings: { id: string; startsAt: string; status: string }[];
  offeredSlots: { slotRef: string; meetingTypeId: string; startsAt: string }[];
  readResults?: {
    evidenceId: string;
    segmentId: string;
    available: boolean;
    requestedTimeCheck?: {
      requestedLocalTime: string;
      available: boolean;
      reason: string;
      existingStatus?: string;
      matchingSlotRef?: string;
      closestSlotRefs: string[];
    };
    slots: string[];
    localSlots: {
      startsAt: string;
      localDate: string;
      localTime: string;
      slotRef?: string;
    }[];
  }[];
  actionResults?: (BookingActionResult & { confirmed?: boolean })[];
  memoryActionResults?: { evidenceId: string; segmentId: string }[];
}

function futureDayIso(daysAhead = 3): string {
  const target = new Date();
  target.setUTCDate(target.getUTCDate() + daysAhead);
  return target.toISOString().slice(0, 10);
}

describe('P2 booking action execution, savepoints, invalidation and fallbacks', () => {
  let app: INestApplication;
  let db: DatabaseService;
  let webhookQueue: RecordingWebhookQueue;
  let outboundQueue: RecordingOutboundQueue;
  let metaHttp: RecordingMetaHttpClient;
  const clinicIds: string[] = [];
  const userIds: string[] = [];

  beforeAll(async () => {
    webhookQueue = new RecordingWebhookQueue();
    outboundQueue = new RecordingOutboundQueue();
    metaHttp = new RecordingMetaHttpClient();
    const module = await Test.createTestingModule({
      imports: [AppModule],
    })
      .overrideProvider(META_HTTP_CLIENT)
      .useValue(metaHttp)
      .overrideProvider(WEBHOOK_QUEUE)
      .useValue(webhookQueue)
      .overrideProvider(OUTBOUND_MESSAGE_QUEUE)
      .useValue(outboundQueue)
      .overrideProvider(READ_RECEIPT_QUEUE)
      .useValue(new RecordingReadReceiptQueue())
      .compile();
    app = module.createNestApplication({ rawBody: true });
    configureApplication(app);
    // Keep one listener alive: concurrent supertest requests must not race to
    // close the implicit shared server between duplicate webhook deliveries.
    await app.listen(0, '127.0.0.1');
    db = app.get(DatabaseService);
  });

  it('claims receipt order even when concurrent staging timestamps are reversed', async () => {
    const biz = await setupBusiness({ mode: 'INSTANT' });
    const timestamp = Math.floor(Date.now() / 1000);
    const first = await replaySignedMetaInput({
      app,
      business: biz,
      jobs: webhookQueue.jobs,
      text: 'First source',
      providerTimestamp: timestamp,
    });
    const second = await replaySignedMetaInput({
      app,
      business: biz,
      jobs: webhookQueue.jobs,
      text: 'Second source',
      providerTimestamp: timestamp,
    });
    const firstMessage = must(first.message);
    const secondMessage = must(second.message);
    expect(firstMessage.createdAt).toEqual(secondMessage.createdAt);
    const scope = {
      clinicId: biz.clinicId,
      conversationId: firstMessage.conversationId,
      contactId: biz.patientId,
    };
    const store = new DurableTurnStore(db.client);
    const policy = { quietMs: 0, maxWaitMs: 0, maxMessages: 15 };
    const earlier = await store.stageReadyGroup(
      scope,
      [firstMessage.id],
      policy,
    );
    const later = await store.stageReadyGroup(
      scope,
      [secondMessage.id],
      policy,
    );
    if (earlier.status !== 'READY' || later.status !== 'READY')
      throw new Error('Expected staged sources');
    await db.client.conversationTurn.update({
      where: { id: earlier.turnId },
      data: { createdAt: new Date(Date.now() + 1000) },
    });
    await db.client.conversationTurn.update({
      where: { id: later.turnId },
      data: { createdAt: new Date(Date.now() - 1000) },
    });
    const claimed = await store.claim(scope, 'receipt-order-fixture', 60_000);
    expect(claimed?.turnId).toBe(earlier.turnId);
    await expect(
      store.claim(scope, 'competing-fixture', 60_000),
    ).resolves.toBeNull();
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    metaHttp.requests.length = 0;
  });

  afterAll(async () => {
    vi.unstubAllGlobals();
    const where = { clinicId: { in: clinicIds } };
    await db.client.portfolioObligationEnvelope.deleteMany({ where });
    await db.client.portfolioTurnEnvelope.deleteMany({ where });
    await db.client.responseObligation.deleteMany({ where });
    await db.client.portfolioTurnAdmission.deleteMany({ where });
    await db.client.conversationTurn.deleteMany({ where });
    await db.client.portfolioMeetingNotice.deleteMany({ where });
    await db.client.portfolioMeeting.deleteMany({ where });
    await db.client.portfolioAiReplyAttempt.deleteMany({ where });
    await db.client.portfolioAutomationRuntime.deleteMany({ where });
    await db.client.portfolioCalendar.deleteMany({ where });
    await db.client.webhookEvent.deleteMany({ where });
    await db.client.auditLog.deleteMany({
      where: {
        OR: [{ clinicId: { in: clinicIds } }, { actorUserId: { in: userIds } }],
      },
    });
    await db.client.clinic.deleteMany({ where: { id: { in: clinicIds } } });
    await db.client.user.deleteMany({ where: { id: { in: userIds } } });
    await app.close();
  });

  // Assert the operational fallback independently of any action result. It
  // must not resolve a source obligation or impersonate a booking confirmation.
  async function expectTerminalAcknowledgement(turnId: string) {
    const turn = await db.client.conversationTurn.findUniqueOrThrow({
      where: { id: turnId },
    });
    expect(turn.status).toBe('DEFERRED');
    const plan = deferredAcknowledgementSchema.parse(turn.frozenReplyPlan);
    expect(plan.turnId).toBe(turnId);
    expect(plan.text).toBe(defaultDeferredAcknowledgement);
    const envelopes = await db.client.portfolioTurnEnvelope.findMany({
      where: { turnId },
      include: { message: true, obligations: true },
    });
    expect(envelopes).toHaveLength(1);
    const envelope = must(envelopes[0]);
    expect(envelope.messageId).toBe(plan.messageId);
    expect(envelope.message).toMatchObject({
      direction: 'OUTBOUND',
      senderType: 'BOT',
      textBody: defaultDeferredAcknowledgement,
      status: 'QUEUED',
      outboundSendState: 'NOT_STARTED',
      providerMessageId: null,
    });
    expect(envelope.obligations).toHaveLength(0);
    expect(outboundQueue.jobs.has(envelope.messageId)).toBe(true);
    return envelope;
  }

  // These crash fixtures simulate interruption before the terminal transaction.
  // Only remove the verified, never-dispatched fixture acknowledgement; leave
  // the actual committed action journal and outstanding obligations untouched.
  async function recreatePreAcknowledgementCrash(turnId: string) {
    const envelope = await expectTerminalAcknowledgement(turnId);
    await db.client.$transaction(async (tx) => {
      await tx.portfolioTurnEnvelope.deleteMany({
        where: { turnId, messageId: envelope.messageId },
      });
      await tx.message.delete({ where: { id: envelope.messageId } });
      await tx.conversationTurn.update({
        where: { id: turnId },
        data: { status: 'PENDING', frozenReplyPlan: Prisma.DbNull },
      });
    });
    outboundQueue.jobs.delete(envelope.messageId);
  }

  async function setupBusiness(options: {
    mode: 'INSTANT' | 'OWNER_APPROVAL' | 'REQUEST_ONLY';
    customerName?: string | null;
    windows?: { startMinute: number; endMinute: number }[];
    assistantItems?: {
      id: string;
      question: string;
      answer: string;
      keywords: string[];
      enabled: boolean;
      showInMenu: boolean;
    }[];
  }) {
    const typeId = randomUUID();
    const phoneNumberId = String(7_000_000_000_100 + clinicIds.length);
    const clinic = await db.client.clinic.create({
      data: {
        name: 'Booking Actions Studio',
        slug: `booking-v2-${randomUUID()}`,
        currency: 'USD',
        timezone: 'UTC',
        businessWorkspace: true,
        portfolioActivatedAt: new Date(),
      },
    });
    clinicIds.push(clinic.id);
    const cipher = app.get(CredentialCipher);
    const verifyPlain = `meta-verify-${randomUUID()}`;
    const accessToken = cipher.encrypt('meta-access-token');
    const verifyToken = cipher.encrypt(verifyPlain);
    const connection = await db.client.whatsAppConnection.create({
      data: {
        clinicId: clinic.id,
        provider: META_PROVIDER_NAME,
        connectionStatus: 'CONNECTED',
        displayPhoneNumber: `+1415555${String(clinicIds.length).padStart(4, '0')}`,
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
      timezone: 'UTC',
      bufferBeforeMinutes: 0,
      bufferAfterMinutes: 0,
      minimumNoticeMinutes: 0,
      maximumAdvanceDays: 30,
      meetingTypes: [
        { id: typeId, name: 'Consultation', durationMinutes: 30, active: true },
      ],
      weeklyHours: Array.from({ length: 7 }, (_, weekday) => ({
        weekday,
        windows: options.windows ?? [{ startMinute: 540, endMinute: 1020 }],
        breaks: [],
      })),
      closedDates: [],
      updatedAt: new Date().toISOString(),
    };
    await db.client.portfolioCalendar.create({
      data: {
        clinicId: clinic.id,
        timezone: 'UTC',
        mode: options.mode,
        policyJson: policy,
      },
    });
    await db.client.portfolioAssistant.create({
      data: {
        clinicId: clinic.id,
        aiEnabled: true,
        welcomeText: 'Hello from Booking Actions Studio.',
        fallbackText: 'Sorry, we could not answer that right now.',
        itemsJson: options.assistantItems ?? [],
      },
    });
    await db.client.portfolioAutomationRuntime.create({
      data: {
        clinicId: clinic.id,
        engineVersion: 2,
        phase: 'ACTIVE',
      },
    });
    const customerPhone = '+14155550155';
    const patient = await db.client.patient.create({
      data: {
        clinicId: clinic.id,
        whatsappE164: customerPhone,
        name:
          options.customerName === undefined
            ? 'Asha Rao'
            : options.customerName,
      },
    });
    const owner = await db.client.user.create({
      data: {
        email: `owner-${randomUUID()}@example.test`,
        name: 'Studio Owner',
        emailVerifiedAt: new Date(),
        passwordHash: 'hash',
        memberships: { create: { clinicId: clinic.id, role: 'OWNER' } },
      },
      include: { memberships: { select: { id: true } } },
    });
    userIds.push(owner.id);
    return {
      clinicId: clinic.id,
      connectionId: connection.id,
      phoneNumberId,
      typeId,
      patientId: patient.id,
      customerPhone,
      ownerId: owner.id,
      ownerMembershipId: must(owner.memberships[0]?.id, 'Expected membership'),
    };
  }

  async function ingestAndProcessTurn(
    business: Awaited<ReturnType<typeof setupBusiness>>,
    text: string,
    attachment = false,
  ) {
    const eventId = `wamid.in.${randomUUID()}`;
    const previousJobs = new Set(outboundQueue.jobs.keys());
    const payload = {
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
                    ...(attachment
                      ? {
                          image: {
                            id: 'fixture-media-id',
                            mime_type: 'image/jpeg',
                            sha256: 'fixture-digest',
                          },
                        }
                      : { text: { body: text } }),
                    // Model a later provider second: a customer cannot select
                    // an offer whose send starts after this input timestamp.
                    timestamp: Math.ceil(Date.now() / 1_000).toString(),
                    type: attachment ? 'image' : 'text',
                  },
                ],
              },
            },
          ],
        },
      ],
    };
    const rawBody = JSON.stringify(payload);
    const appSecret =
      app.get(ConfigService).get<string>('META_APP_SECRET') ??
      process.env.META_APP_SECRET ??
      '';
    const sig = `sha256=${createHmac('sha256', appSecret)
      .update(rawBody)
      .digest('hex')}`;
    await request(app.getHttpServer())
      .post('/webhooks/whatsapp')
      .set('Content-Type', 'application/json')
      .set('X-Hub-Signature-256', sig)
      .send(rawBody)
      .expect(200);
    const event = await db.client.webhookEvent.findFirstOrThrow({
      where: { eventKey: eventId },
    });
    const webhookJob = must(
      webhookQueue.jobs.get(event.id),
      'Expected inbound webhook job',
    );
    await app.get(WebhookEventProcessor).process(webhookJob);
    const aged = new Date(Date.now() - 10_000);
    await db.client.webhookEvent.updateMany({
      where: { clinicId: business.clinicId, eventKey: eventId },
      data: { receivedAt: aged },
    });
    await db.client.portfolioTurnAdmission.updateMany({
      where: { clinicId: business.clinicId, state: 'PENDING' },
      data: { createdAt: aged },
    });
    const inboundMsg = await db.client.message.findFirstOrThrow({
      where: { clinicId: business.clinicId, providerMessageId: eventId },
      select: { conversationId: true },
    });
    const scope = {
      clinicId: business.clinicId,
      conversationId: inboundMsg.conversationId,
      contactId: business.patientId,
    };
    // This fixture advances only its own lane. Prior negative cases can retain
    // bounded retries; running their model callbacks under this case is invalid.
    await withTenantTransaction(db.client, business.clinicId, (tx) =>
      new DurableTurnStore(db.client).stageAdmittedGroupInTransaction(
        tx,
        scope,
        PORTFOLIO_TURN_GROUP_POLICY,
      ),
    );
    await app.get(PortfolioTurnProcessorService).processNext(scope);
    const turnInput = await db.client.conversationTurnInput.findFirst({
      where: {
        clinicId: business.clinicId,
        conversationId: inboundMsg.conversationId,
        message: { providerMessageId: eventId },
      },
      select: { turnId: true },
    });
    const outbound = turnInput
      ? await db.client.message.findFirst({
          where: {
            clinicId: business.clinicId,
            conversationId: inboundMsg.conversationId,
            direction: 'OUTBOUND',
            structuredPayloadJson: {
              path: ['portfolioTurnId'],
              equals: turnInput.turnId,
            },
          },
          orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        })
      : await db.client.message.findFirst({
          where: {
            clinicId: business.clinicId,
            id: {
              in: [...outboundQueue.jobs.keys()].filter(
                (id) => !previousJobs.has(id),
              ),
            },
          },
        });
    if (turnInput) {
      const saved = await db.client.conversationTurn.findUniqueOrThrow({
        where: { id: turnInput.turnId },
        select: { segments: true },
      });
      const segments = saved.segments;
      if (
        segments &&
        typeof segments === 'object' &&
        !Array.isArray(segments) &&
        ((Array.isArray(segments.actionResults) &&
          segments.actionResults.length > 0) ||
          (Array.isArray(segments.memoryActionResults) &&
            segments.memoryActionResults.length > 0))
      ) {
        expect(segments).toMatchObject({
          actionJournal: {
            version: 1,
            scope: { clinicId: business.clinicId, turnId: turnInput.turnId },
          },
        });
      }
    }
    return { conversationId: inboundMsg.conversationId, outbound, eventId };
  }

  async function sendAvailabilityOffer(
    business: Awaited<ReturnType<typeof setupBusiness>>,
    text: string,
  ) {
    const turn = await ingestAndProcessTurn(business, text);
    const message = must(turn.outbound);
    await app.get(OutboundMessageProcessor).process({
      clinicId: business.clinicId,
      messageId: message.id,
      whatsappConnectionId: business.connectionId,
    });
    const sent = await db.client.message.findUniqueOrThrow({
      where: { id: message.id },
    });
    expect(sent.status).toBe('SENT');
    expect(sent.providerMessageId).not.toBeNull();
    return turn;
  }

  function stubOpenRouter(
    handler: (schemaName: string, input: AnalyzerTurnInput) => unknown,
    authorize: boolean | ((id: string) => boolean) = true,
  ) {
    const fetchMock = vi.fn(async (_url: unknown, init?: RequestInit) => {
      if (typeof init?.body !== 'string') {
        throw new Error('Expected OpenRouter JSON body');
      }
      const parsed = JSON.parse(init.body) as {
        response_format: { json_schema: { name: string } };
        messages: { content: string }[];
      };
      const schemaName = parsed.response_format.json_schema.name;
      const input = JSON.parse(
        parsed.messages[1]?.content ?? '{}',
      ) as AnalyzerTurnInput;
      const result =
        schemaName === 'portfolio_turn_action_verification'
          ? {
              decisions: (input.proposedActions ?? []).map(({ id }) => ({
                segmentId: id,
                authorized:
                  typeof authorize === 'function' ? authorize(id) : authorize,
              })),
            }
          : await Promise.resolve(handler(schemaName, input));
      return new Response(
        JSON.stringify({
          choices: [
            {
              finish_reason: 'stop',
              message: { content: JSON.stringify(result) },
            },
          ],
          usage: { prompt_tokens: 15, completion_tokens: 12, cost: 0.0001 },
        }),
        { status: 200 },
      );
    });
    vi.stubGlobal('fetch', fetchMock);
    return fetchMock;
  }

  async function deliverMessage(
    business: Awaited<ReturnType<typeof setupBusiness>>,
    sent: { id: string; providerMessageId: string | null },
    status: 'delivered' | 'failed' = 'delivered',
  ) {
    const providerId = must(sent.providerMessageId);
    const receiptBody = JSON.stringify({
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
                    id: providerId,
                    status,
                    timestamp: Math.ceil(Date.now() / 1000).toString(),
                    recipient_id: business.customerPhone.replace(/^\+/, ''),
                  },
                ],
              },
            },
          ],
        },
      ],
    });
    const secret = must(app.get(ConfigService).get<string>('META_APP_SECRET'));
    const signature = `sha256=${createHmac('sha256', secret).update(receiptBody).digest('hex')}`;
    for (let replay = 0; replay < 2; replay++)
      await request(app.getHttpServer())
        .post('/webhooks/whatsapp')
        .set('Content-Type', 'application/json')
        .set('X-Hub-Signature-256', signature)
        .send(receiptBody)
        .expect(200);
    const receipt = await db.client.webhookEvent.findFirstOrThrow({
      where: {
        clinicId: business.clinicId,
        eventKey: { startsWith: `${providerId}:` },
      },
    });
    const receiptJob = must(webhookQueue.jobs.get(receipt.id));
    await app.get(WebhookEventProcessor).process(receiptJob);
    await app.get(WebhookEventProcessor).process(receiptJob);
    const delivered = await db.client.message.findUniqueOrThrow({
      where: { id: sent.id },
    });
    expect(delivered.status).toBe(status === 'failed' ? 'FAILED' : 'DELIVERED');
    return delivered;
  }

  function buildReadAvailabilityReply(
    schemaName: string,
    input: AnalyzerTurnInput,
    meetingTypeId: string,
    day: string,
    slotCount = 1,
  ) {
    const span = must(input.spans[0], 'Expected inbound span');
    if (schemaName === 'portfolio_turn_analysis') {
      return {
        analysis: {
          segments: [
            {
              id: 's-read',
              spanIds: [span.id],
              topic: 'Check availability',
              kind: 'ACTION',
              evidenceRefs: ['business-profile'],
              action: {
                capability: 'READ_AVAILABILITY',
                input: { meetingTypeRef: meetingTypeId, date: day },
              },
            },
          ],
        },
        units: [
          {
            id: 'u-read',
            spanIds: [span.id],
            evidenceIds: ['business-profile'],
            text: 'Checking slots.',
          },
        ],
      };
    }
    if (schemaName === 'portfolio_turn_composition') {
      const read = must(input.readResults?.[0], 'Expected availability read');
      const times = read.localSlots
        .slice(0, slotCount)
        .map((slot) => `${slot.localDate} at ${slot.localTime}`)
        .join(', ');
      return {
        units: [
          {
            id: 'u-read',
            spanIds: [span.id],
            evidenceIds: [read.evidenceId],
            offeredSlotRefs: read.localSlots
              .slice(0, slotCount)
              .map((slot) => must(slot.slotRef)),
            text: `Consultation is available on ${times} UTC.`,
          },
        ],
      };
    }
    return { replyAccepted: true, units: [{ id: 'u-read', accepted: true }] };
  }

  it('diagnoses a future trusted arrival, rolls back admission and retries without duplicating input', async () => {
    const business = await setupBusiness({ mode: 'INSTANT' });
    const provider = stubOpenRouter(() => {
      throw new Error('Grouping fault must not call AI');
    });
    const replay = await replaySignedMetaInput({
      app,
      business,
      jobs: webhookQueue.jobs,
      text: 'Grouping chronology fault fixture',
      providerTimestamp: Math.floor(Date.now() / 1000),
      deliveryCopies: 2,
      process: false,
    });
    await db.client.webhookEvent.update({
      where: { id: replay.event.id },
      data: { receivedAt: new Date(Date.now() + 60_000) },
    });
    try {
      await app.get(WebhookEventProcessor).process(replay.job);
      expect.fail('Expected strict future-arrival rejection');
    } catch (error) {
      expect(error).toBeInstanceOf(TurnGroupInputError);
      if (!(error instanceof TurnGroupInputError)) throw error;
      expect(error.diagnostic.reason).toBe('RECEIVED_AFTER_CLOCK');
      expect(error.diagnostic.aheadByMs).toBeGreaterThan(30_000);
      expect(JSON.stringify(error.diagnostic)).not.toContain(
        'Grouping chronology fault fixture',
      );
    }
    expect(
      await db.client.message.count({ where: { clinicId: business.clinicId } }),
    ).toBe(0);
    expect(
      await db.client.portfolioTurnAdmission.count({
        where: { clinicId: business.clinicId },
      }),
    ).toBe(0);
    expect(
      await db.client.webhookEvent.findUniqueOrThrow({
        where: { id: replay.event.id },
      }),
    ).toMatchObject({ processingStatus: 'FAILED', retryCount: 1 });
    // Restore the recorded real first receipt, not the provider time or a sleep.
    await db.client.webhookEvent.update({
      where: { id: replay.event.id },
      data: { receivedAt: replay.event.receivedAt },
    });
    const retries = await Promise.allSettled(
      [0, 1].map(() => app.get(WebhookEventProcessor).process(replay.job)),
    );
    expect(
      retries.flatMap((result) =>
        result.status === 'rejected' ? [result.reason as unknown] : [],
      ),
    ).toEqual([]);
    expect(
      await db.client.message.count({
        where: { clinicId: business.clinicId, direction: 'INBOUND' },
      }),
    ).toBe(1);
    expect(
      await db.client.portfolioTurnAdmission.count({
        where: { clinicId: business.clinicId },
      }),
    ).toBe(1);
    expect(
      await db.client.webhookEvent.findUniqueOrThrow({
        where: { id: replay.event.id },
      }),
    ).toMatchObject({
      processingStatus: 'PROCESSED',
      retryCount: 1,
      error: null,
    });
    expect(provider).not.toHaveBeenCalled();
    expect(metaHttp.requests).toHaveLength(0);
  });

  it.each([1, 2])(
    'preserves scoped input and leased work under concurrent duplicate ingress (round %s)',
    async (round) => {
      const businesses: Awaited<ReturnType<typeof setupBusiness>>[] = [];
      for (let tenant = 0; tenant < 3; tenant++)
        businesses.push(await setupBusiness({ mode: 'INSTANT' }));
      let analyses = 0;
      let verifications = 0;
      const provider = stubOpenRouter((schemaName, input) => {
        if (schemaName === 'portfolio_turn_analysis') {
          analyses++;
          return {
            analysis: {
              segments: input.spans.map((span, index) => ({
                id: `clarification-${String(index)}`,
                spanIds: [span.id],
                topic: 'Fixture clarification',
                kind: 'CLARIFICATION',
                evidenceRefs: ['assistant-identity'],
                action: { capability: 'NO_ACTION', input: {} },
              })),
            },
            units: [
              {
                id: 'question',
                spanIds: input.spans.map((span) => span.id),
                evidenceIds: ['assistant-identity'],
                text: 'Which detail should I help you with?',
              },
            ],
          };
        }
        expect(schemaName).toBe('portfolio_turn_verification');
        verifications++;
        return {
          replyAccepted: true,
          units: [{ id: 'question', accepted: true }],
        };
      });
      const timestamp = Math.floor(Date.now() / 1000);
      const ingress = await Promise.allSettled(
        businesses.flatMap((business) =>
          Array.from({ length: 6 }, (_, index) =>
            replaySignedMetaInput({
              app,
              business,
              jobs: webhookQueue.jobs,
              text: `Concurrent fixture input ${String(index)}.`,
              providerTimestamp: timestamp,
              deliveryCopies: 2,
              workerCopies: 2,
            }),
          ),
        ),
      );
      expect(
        ingress.flatMap((result) =>
          result.status === 'rejected' ? [result.reason as unknown] : [],
        ),
      ).toEqual([]);
      const admitted = ingress.flatMap((result) =>
        result.status === 'fulfilled' ? [result.value] : [],
      );
      expect(admitted).toHaveLength(18);
      const workers = [
        app.get(PortfolioTurnProcessorService),
        new PortfolioTurnProcessorService(
          db,
          app.get(PortfolioTurnModelService),
          app.get(OutboundMessageService),
        ),
      ];
      const scopes = businesses.map((business) => {
        const source = must(
          admitted.find((entry) => entry.event.clinicId === business.clinicId)
            ?.message,
        );
        return {
          clinicId: business.clinicId,
          contactId: business.patientId,
          conversationId: source.conversationId,
        };
      });
      // Explicit fixture cut tests atomic membership, not the quiet-window timer.
      // A zero max-wait closes one source per group; keep draining all pending
      // admissions as well as already assigned turns. No input is truncated.
      for (let attempt = 0; attempt < 6; attempt++) {
        const stages = await Promise.allSettled(
          scopes.flatMap((scope) =>
            [0, 1].map(() =>
              withTenantTransaction(db.client, scope.clinicId, (tx) =>
                new DurableTurnStore(db.client).stageAdmittedGroupInTransaction(
                  tx,
                  scope,
                  { quietMs: 0, maxWaitMs: 0, maxMessages: 15 },
                ),
              ),
            ),
          ),
        );
        expect(
          stages.flatMap((result) =>
            result.status === 'rejected' ? [result.reason as unknown] : [],
          ),
        ).toEqual([]);
        const pending = await db.client.conversationTurn.count({
          where: {
            clinicId: { in: businesses.map((business) => business.clinicId) },
            status: { in: ['PENDING', 'CLAIMED'] },
          },
        });
        if (!pending) break;
        const claims = await Promise.allSettled(
          scopes.flatMap((scope) =>
            workers.map((worker) => worker.processNext(scope)),
          ),
        );
        expect(
          claims.flatMap((result) =>
            result.status === 'rejected' ? [result.reason as unknown] : [],
          ),
        ).toEqual([]);
      }
      let turns = 0;
      for (const scope of scopes) {
        const rows = await db.client.conversationTurn.findMany({
          where: scope,
          include: {
            inputs: { orderBy: { position: 'asc' } },
            envelopes: true,
          },
        });
        const messages = admitted
          .filter((entry) => entry.event.clinicId === scope.clinicId)
          .map((entry) => must(entry.message).id);
        expect(
          rows
            .flatMap((row) => row.inputs.map((entry) => entry.messageId))
            .sort(),
        ).toEqual(messages.sort());
        expect(
          rows.every(
            (row) =>
              row.status === 'COMMITTED' &&
              row.leaseFence === 1n &&
              row.envelopes.length === 1,
          ),
        ).toBe(true);
        expect(
          await db.client.portfolioTurnAdmission.count({
            where: { ...scope, state: 'ASSIGNED' },
          }),
        ).toBe(6);
        expect(
          await db.client.responseObligation.count({
            where: { ...scope, state: 'OPEN' },
          }),
        ).toBe(6);
        turns += rows.length;
      }
      expect(analyses).toBe(turns);
      expect(verifications).toBe(turns);
      expect(provider).toHaveBeenCalledTimes(turns * 2);
      expect(metaHttp.requests).toHaveLength(0);
      auditTrace(
        'AUDIT_CONCURRENT_INGRESS',
        JSON.stringify({
          round,
          tenants: businesses.length,
          inputs: admitted.length,
          httpDeliveries: admitted.length * 2,
          workerInvocations: admitted.length * 2,
          committedTurns: turns,
          analyses,
          verifications,
          timing: admitted.map((entry) => entry.timing),
        }),
      );
    },
  );

  it.each(
    ([1, 2] as const).flatMap((engineVersion) => [
      {
        engineVersion,
        language: 'original',
        messages: [
          'whats your name ?',
          'i want a wevsite',
          'i want a website',
          'yes please schedule the meething',
        ],
      },
      {
        engineVersion,
        language: 'Hindi follow-ups',
        messages: [
          'whats your name ?',
          'मुझे वेबसाइट चाहिए',
          'मुझे एक वेबसाइट बनवानी है',
          'हाँ, कृपया एक मीटिंग तय करें',
        ],
      },
      {
        engineVersion,
        language: 'Hinglish follow-ups',
        messages: [
          'whats your name ?',
          'mujhe website chahiye',
          'ek website banwani hai',
          'haan please meeting schedule kar dijiye',
        ],
      },
    ]),
  )(
    'replays the four-message incident with fixture models: engine $engineVersion / $language',
    async ({ engineVersion, language, messages }) => {
      const factId = randomUUID();
      const published =
        'We design and build websites from customer requirements.';
      const business = await setupBusiness({
        mode: 'OWNER_APPROVAL',
        assistantItems: [
          {
            id: factId,
            question: 'What services are published?',
            answer: published,
            keywords: [],
            enabled: true,
            showInMenu: false,
          },
        ],
      });
      if (engineVersion === 1)
        await db.client.portfolioAutomationRuntime.delete({
          where: { clinicId: business.clinicId },
        });
      vi.stubEnv('PORTFOLIO_CONTEXTUAL_PLANNER_ENABLED', undefined);
      vi.stubEnv('PORTFOLIO_AI_CONTACT_ATTEMPTS_PER_MINUTE', '100');
      vi.stubEnv('OPENROUTER_MODEL', 'test/legacy-model');
      const planner = vi.spyOn(app.get(PortfolioTurnPlannerService), 'prepare');
      let step = 0;
      const stages: string[][] = messages.map(() => []);
      const trace: object[] = [];
      const views = new Map<
        number,
        {
          prior: string[];
          rememberedRequirement?: string | undefined;
        }
      >();
      type Input = AnalyzerTurnInput & {
        currentMessage?: string;
        priorContext?: { role: string; content: string }[];
        priorConversation?: { role: string; text: string }[];
        rememberedFacts?: { requirement?: { value: string } };
        recentDialogue?: { text: string }[];
        currentInputs?: { text: string }[];
        facts?: { id: number; answer: string }[];
        requiredCoverageExcerpt?: string;
        requiredRequestSegments?: string[];
        draft?: { units: { id: string }[] };
        composedText?: string;
      };
      const model = vi.fn((_url: unknown, init?: RequestInit) => {
        if (typeof init?.body !== 'string')
          throw new Error('Expected structured fixture request body');
        const body = JSON.parse(init.body) as {
          response_format: { json_schema: { name: string } };
          messages: { content: string }[];
        };
        const stage = body.response_format.json_schema.name;
        const input = JSON.parse(must(body.messages[1]).content) as Input;
        must(stages[step]).push(stage);
        let result: object;
        if (stage === 'portfolio_turn_understanding') {
          expect(input.currentMessage).toBe(messages[step]);
          views.set(step, {
            prior: input.priorContext?.map((item) => item.content) ?? [],
            rememberedRequirement: input.rememberedFacts?.requirement?.value,
          });
          result = {
            intent: step === 3 ? 'BOOK' : 'PROVIDE_DETAILS',
            businessName: null,
            customerName: null,
            serviceInterest: null,
            requirement:
              step === 3
                ? null
                : {
                    value: messages[step],
                    evidence: messages[step],
                  },
          };
        } else if (stage === 'grounded_business_reply') {
          if (!views.has(step))
            views.set(step, {
              prior: input.priorConversation?.map((item) => item.text) ?? [],
            });
          const fact = must(input.facts?.[0]);
          const excerpts = input.requiredRequestSegments ?? [
            must(input.requiredCoverageExcerpt),
          ];
          result = {
            factIds: [fact.id],
            reply: fact.answer,
            complete: true,
            missingTopics: [],
            matchedIntentIds: [],
            ownerFollowUpRequired: false,
            requestCoverage: excerpts.map((excerpt) => ({
              excerpt,
              disposition: 'ANSWERED',
              factIds: [fact.id],
            })),
            customerFactQuotes: [],
          };
        } else if (stage === 'business_reply_verification') {
          result = { supported: true };
        } else if (stage === 'portfolio_turn_analysis') {
          expect(input.currentInputs?.map((item) => item.text)).toContain(
            messages[step],
          );
          views.set(step, {
            prior: input.recentDialogue?.map((item) => item.text) ?? [],
          });
          const span = must(input.spans[0]);
          result = {
            analysis: {
              segments: [
                {
                  id: 'incident',
                  spanIds: [span.id],
                  topic: 'Current customer request',
                  kind: step === 3 ? 'ACTION' : 'QUESTION',
                  evidenceRefs: [factId],
                  action:
                    step === 3
                      ? {
                          capability: 'START_BOOKING',
                          input: { meetingTypeRef: business.typeId },
                        }
                      : { capability: 'NO_ACTION', input: {} },
                },
              ],
            },
            units: [
              {
                id: 'incident-reply',
                spanIds: [span.id],
                evidenceIds: [factId],
                text: published,
              },
            ],
          };
        } else if (stage === 'portfolio_turn_action_verification') {
          expect(step).toBe(3);
          result = {
            decisions: input.proposedActions?.map(({ id }) => ({
              segmentId: id,
              authorized: true,
            })),
          };
        } else if (stage === 'portfolio_turn_composition') {
          const action = must(input.actionResults?.[0]);
          expect(action.status).toBe('READY');
          result = {
            units: [
              {
                id: 'incident-reply',
                spanIds: [must(input.spans[0]).id],
                evidenceIds: [action.evidenceId],
                text: `Which date would you prefer for ${must(action.meetingTypeName)}?`,
              },
            ],
          };
        } else {
          expect(stage).toBe('portfolio_turn_verification');
          result = {
            replyAccepted: true,
            units: [{ id: 'incident-reply', accepted: true }],
          };
        }
        return Promise.resolve(
          Response.json({
            choices: [
              {
                finish_reason: 'stop',
                message: { content: JSON.stringify(result) },
              },
            ],
            usage: { prompt_tokens: 20, completion_tokens: 20, cost: 0.0001 },
          }),
        );
      });
      vi.stubGlobal('fetch', model);
      try {
        for (step = 0; step < messages.length; step++) {
          const message = must(messages[step]);
          const turn = await ingestAndProcessTurn(business, message);
          const outbound = must(
            turn.outbound,
            `No reply at incident step ${String(step)}`,
          );
          const sends = metaHttp.requests.length;
          const job = must(outboundQueue.jobs.get(outbound.id));
          await app.get(OutboundMessageProcessor).process(job);
          await app.get(OutboundMessageProcessor).process(job);
          expect(metaHttp.requests).toHaveLength(sends + 1);
          const sent = await db.client.message.findUniqueOrThrow({
            where: { id: outbound.id },
          });
          expect(sent.status).toBe('SENT');
          if (step > 1)
            expect(views.get(step)?.prior).toContain(messages[step - 1]);
          expect(sent.textBody).not.toBe(
            'Sorry, we could not answer that right now.',
          );
          if (step === 0) expect(sent.textBody).toContain('Mishti');
          const inbound = await db.client.message.findFirstOrThrow({
            where: {
              clinicId: business.clinicId,
              providerMessageId: turn.eventId,
            },
          });
          const admission = await db.client.portfolioTurnAdmission.findUnique({
            where: {
              clinicId_messageId: {
                clinicId: business.clinicId,
                messageId: inbound.id,
              },
            },
          });
          expect(admission?.engineVersion ?? 1).toBe(engineVersion);
          const conversation = await db.client.conversation.findUniqueOrThrow({
            where: { id: turn.conversationId },
          });
          if (engineVersion === 1 && step === 3)
            expect(conversation.botContextJson).toMatchObject({
              customerMemory: { requirement: { value: messages[2] } },
            });
          const delivered = await deliverMessage(business, sent);
          const obligations = await db.client.responseObligation.findMany({
            where: { clinicId: business.clinicId, sourceMessageId: inbound.id },
            select: { state: true },
          });
          trace.push({
            step,
            engineVersion,
            source: turn.eventId,
            admission: admission?.state ?? 'V1',
            stages: stages[step],
            status: delivered.status,
            obligations,
            workflow: conversation.botContextJson,
          });
          if (step === 3)
            expect(conversation.botContextJson).toMatchObject({
              stage: engineVersion === 1 ? 'DATE' : 'SELECT_DATE',
            });
        }
        expect(planner).toHaveBeenCalledTimes(engineVersion === 1 ? 4 : 0);
        expect(
          await db.client.portfolioMeeting.count({
            where: { clinicId: business.clinicId },
          }),
        ).toBe(0);
        auditTrace('AUDIT_M03_FIXTURE_TRACE', JSON.stringify(trace));
      } finally {
        auditTrace(
          'AUDIT_M03_FIXTURE_STAGES',
          JSON.stringify({
            engineVersion,
            language,
            stages,
            views: [...views],
          }),
        );
        planner.mockRestore();
        vi.unstubAllEnvs();
      }
    },
  );

  it.each(['complete', 'missing-id', 'missing-answer'] as const)(
    'keeps a same-span FAQ and calendar read together (%s)',
    async (scenario) => {
      const faqId = randomUUID();
      const biz = await setupBusiness({
        mode: 'INSTANT',
        assistantItems: [
          {
            id: faqId,
            question: 'What is your consultation fee?',
            answer: 'Consultations start at 500 USD.',
            keywords: [],
            enabled: true,
            showInMenu: false,
          },
        ],
      });
      const day = futureDayIso(3);
      stubOpenRouter((schemaName, input) => {
        const span = must(input.spans[0]);
        expect(input.spans).toHaveLength(1);
        if (schemaName === 'portfolio_turn_analysis') {
          return {
            analysis: {
              segments: [
                {
                  id: 'info',
                  spanIds: [span.id],
                  topic: 'Published service fee',
                  kind: 'QUESTION',
                  evidenceRefs: [faqId],
                  action: { capability: 'NO_ACTION', input: {} },
                },
                {
                  id: 'read',
                  spanIds: [span.id],
                  topic: 'Requested calendar availability',
                  kind: 'ACTION',
                  evidenceRefs: [],
                  action: {
                    capability: 'READ_AVAILABILITY',
                    input: { meetingTypeRef: biz.typeId, date: day },
                  },
                },
              ],
            },
            units: [
              {
                id: 'combined',
                spanIds: [span.id],
                evidenceIds: [faqId],
                text: 'Consultations start at 500 USD.',
              },
            ],
          };
        }
        if (schemaName === 'portfolio_turn_composition') {
          const read = must(input.readResults?.[0]);
          const slot = must(read.localSlots[0]);
          return {
            units: [
              {
                id: 'combined',
                spanIds: [span.id],
                evidenceIds:
                  scenario === 'complete' ? [faqId, read.evidenceId] : [faqId],
                text:
                  scenario === 'missing-answer'
                    ? 'Consultations start at 500 USD.'
                    : `Consultations start at 500 USD. Available on ${slot.localDate} at ${slot.localTime} UTC.`,
              },
            ],
          };
        }
        expect(schemaName).toBe('portfolio_turn_verification');
        expect(input.draft?.units[0]?.evidenceIds).toEqual([
          faqId,
          must(input.readResults?.[0]).evidenceId,
        ]);
        // Hydration repairs citations, not missing answers. The independent
        // verifier must still reject an omitted intent in the composed text.
        return {
          replyAccepted: scenario !== 'missing-answer',
          units: [{ id: 'combined', accepted: scenario !== 'missing-answer' }],
        };
      });
      const { outbound } = await ingestAndProcessTurn(
        biz,
        `What is the fee and are you available on ${day}?`,
      );
      if (scenario !== 'missing-answer') {
        const reply = outboundMessageContentSchema.parse(
          must(outbound).structuredPayloadJson,
        );
        expect(reply.type === 'TEXT' && reply.text).toContain('500 USD');
        expect(reply.type === 'TEXT' && reply.text).toContain(day);
      } else {
        expect(outbound?.textBody).toBe(defaultDeferredAcknowledgement);
      }
      expect(
        await db.client.portfolioMeeting.count({
          where: { clinicId: biz.clinicId },
        }),
      ).toBe(0);
    },
  );

  it('stages one truthful terminal fallback and owner task on HTTP 402 without custom recovery', async () => {
    const biz = await setupBusiness({ mode: 'INSTANT' });
    const provider = stubOpenRouter(() => {
      throw new Error('Unexpected follow-up model call');
    });
    provider.mockResolvedValueOnce(new Response('{}', { status: 402 }));
    const result = await ingestAndProcessTurn(
      biz,
      'Could you help with a consultation',
    );
    const reply = must(result.outbound);
    expect(reply.textBody).toBe(defaultDeferredAcknowledgement);
    const turn = await db.client.conversationTurn.findFirstOrThrow({
      where: { clinicId: biz.clinicId, conversationId: result.conversationId },
    });
    expect(turn.status).toBe('DEFERRED');
    expect(
      await db.client.portfolioTask.findUnique({ where: { id: turn.id } }),
    ).toMatchObject({ clinicId: biz.clinicId });
    expect(
      await db.client.responseObligation.count({
        where: { sourceTurnId: turn.id, state: 'OPEN' },
      }),
    ).toBeGreaterThan(0);
    const job = must(outboundQueue.jobs.get(reply.id));
    await app.get(OutboundMessageProcessor).process(job);
    await app.get(OutboundMessageProcessor).process(job);
    expect(metaHttp.requests).toHaveLength(1);
    expect(provider).toHaveBeenCalledTimes(1);
  });

  it('acknowledges media without calling AI and creates an owner task', async () => {
    const biz = await setupBusiness({ mode: 'INSTANT' });
    const provider = stubOpenRouter(() => {
      throw new Error('Media must not be sent to the text model');
    });
    const result = await ingestAndProcessTurn(biz, '', true);
    const reply = must(result.outbound);
    expect(reply.textBody).toBe(mediaDeferredAcknowledgement);
    const turn = await db.client.conversationTurn.findFirstOrThrow({
      where: { clinicId: biz.clinicId, conversationId: result.conversationId },
    });
    expect(turn.status).toBe('DEFERRED');
    expect(
      await db.client.portfolioTask.findUnique({ where: { id: turn.id } }),
    ).toMatchObject({ clinicId: biz.clinicId });
    await app
      .get(OutboundMessageProcessor)
      .process(must(outboundQueue.jobs.get(reply.id)));
    expect(metaHttp.requests).toHaveLength(1);
    expect(provider).not.toHaveBeenCalled();
  });

  it('suppresses a second terminal credit-failure reply within ten minutes but keeps the owner task', async () => {
    const biz = await setupBusiness({ mode: 'INSTANT' });
    const provider = stubOpenRouter(() => {
      throw new Error('Unexpected provider response');
    });
    provider.mockImplementation(() =>
      Promise.resolve(new Response('{}', { status: 402 })),
    );
    const first = await ingestAndProcessTurn(biz, 'Please check our project');
    await app
      .get(OutboundMessageProcessor)
      .process(must(outboundQueue.jobs.get(must(first.outbound).id)));
    const second = await ingestAndProcessTurn(biz, 'Any update on my project?');
    expect(second.outbound).toBeNull();
    const turns = await db.client.conversationTurn.findMany({
      where: { clinicId: biz.clinicId, conversationId: first.conversationId },
      select: { id: true, status: true },
    });
    expect(turns).toHaveLength(2);
    expect(turns.every((turn) => turn.status === 'DEFERRED')).toBe(true);
    expect(
      await db.client.portfolioTask.count({
        where: { id: { in: turns.map((turn) => turn.id) } },
      }),
    ).toBe(2);
    expect(metaHttp.requests).toHaveLength(1);
  });

  it.each([503, 429])(
    'bounds pre-analysis provider recovery for HTTP %s',
    async (status) => {
      const biz = await setupBusiness({ mode: 'INSTANT' });
      const provider = stubOpenRouter((schemaName, input) => {
        const span = must(input.spans[0]);
        if (schemaName === 'portfolio_turn_analysis') {
          return {
            analysis: {
              segments: [
                {
                  id: 'info',
                  spanIds: [span.id],
                  topic: 'Business identity',
                  kind: 'QUESTION',
                  evidenceRefs: ['business-profile'],
                  action: { capability: 'NO_ACTION', input: {} },
                },
              ],
            },
            units: [
              {
                id: 'reply',
                spanIds: [span.id],
                evidenceIds: ['business-profile'],
                text: 'Booking Actions Studio.',
              },
            ],
          };
        }
        return {
          replyAccepted: true,
          units: [{ id: 'reply', accepted: true }],
        };
      });
      provider.mockResolvedValueOnce(new Response('{}', { status }));
      const first = await ingestAndProcessTurn(
        biz,
        'What is the business called?',
      );
      expect(first.outbound).toBeNull();
      const turn = await db.client.conversationTurn.findFirstOrThrow({
        where: { clinicId: biz.clinicId, conversationId: first.conversationId },
      });
      expect(turn.status).toBe('PENDING');
      expect(turn.replanCount).toBe(1);
      const obligations = await db.client.responseObligation.findMany({
        where: { clinicId: biz.clinicId, sourceTurnId: turn.id },
        select: { id: true, state: true },
      });
      expect(obligations).toHaveLength(1);
      expect(obligations[0]?.state).toBe('OPEN');
      const retryScope = {
        clinicId: biz.clinicId,
        conversationId: first.conversationId,
        contactId: biz.patientId,
      };
      await app.get(PortfolioTurnProcessorService).processNext(retryScope);
      expect(provider).toHaveBeenCalledTimes(1);
      await db.client.conversationTurn.update({
        where: { id: turn.id },
        data: { updatedAt: new Date(Date.now() - 11_000) },
      });
      await app.get(PortfolioTurnProcessorService).processNext(retryScope);
      const after = await db.client.conversationTurn.findUniqueOrThrow({
        where: { id: turn.id },
      });
      expect(after.status).toBe('COMMITTED');
      expect(
        await db.client.responseObligation.findMany({
          where: { clinicId: biz.clinicId, sourceTurnId: turn.id },
          select: { id: true, state: true },
        }),
      ).toEqual(
        obligations.map((obligation) => ({ ...obligation, state: 'PLANNED' })),
      );
      expect(provider).toHaveBeenCalledTimes(3);
      expect(
        await db.client.portfolioAiReplyAttempt.count({
          where: { clinicId: biz.clinicId },
        }),
      ).toBe(2);
    },
  );

  it('does not mark a verified natural clarification as a resolved request', async () => {
    const biz = await setupBusiness({ mode: 'INSTANT' });
    const provider = stubOpenRouter((schemaName, input) => {
      const span = must(input.spans[0]);
      if (schemaName === 'portfolio_turn_analysis') {
        return {
          analysis: {
            segments: [
              {
                id: 'clarify',
                spanIds: [span.id],
                topic: 'Unspecified service',
                kind: 'CLARIFICATION',
                evidenceRefs: ['assistant-identity'],
                action: { capability: 'NO_ACTION', input: {} },
              },
            ],
          },
          units: [
            {
              id: 'question',
              spanIds: [span.id],
              evidenceIds: ['assistant-identity'],
              text: 'Which service are you interested in?',
            },
          ],
        };
      }
      return {
        replyAccepted: true,
        units: [{ id: 'question', accepted: true }],
      };
    });
    const { outbound, conversationId } = await ingestAndProcessTurn(
      biz,
      'What does it cost?',
    );
    const message = must(outbound);
    const turn = await db.client.conversationTurn.findFirstOrThrow({
      where: { clinicId: biz.clinicId, conversationId },
    });
    const obligations = await db.client.responseObligation.findMany({
      where: { clinicId: biz.clinicId, sourceTurnId: turn.id },
    });
    expect(obligations).toHaveLength(1);
    expect(obligations[0]?.state).toBe('OPEN');
    expect(turn.frozenReplyPlan).toMatchObject({
      nonResolvingSpanIds: [obligations[0]?.sourceSpanId],
    });
    expect(
      await db.client.portfolioObligationEnvelope.count({
        where: { clinicId: biz.clinicId, messageId: message.id },
      }),
    ).toBe(0);
    expect(provider).toHaveBeenCalledTimes(2);
  });

  it.each([
    'structural-conflict',
    'unsupported-schema',
    'contradictory-memory',
    'unsupported-reference',
    'authorization-rejected',
    'reply-rejected',
    'mixed-information',
    'prior-open-request',
  ] as const)(
    'clarifies an unexecutable request without mutation or obligation loss (%s)',
    async (mode) => {
      const biz = await setupBusiness({ mode: 'INSTANT' });
      const question =
        mode === 'contradictory-memory'
          ? 'Which name should I use?'
          : 'Should I wait for the owner to confirm your requirement before starting the appointment?';
      const sourceText =
        mode === 'contradictory-memory'
          ? 'My name is Asha and my name is Neel.'
          : (mode === 'mixed-information'
              ? 'Tell me the business name and '
              : '') +
            'Start an appointment only if the owner has confirmed my requirement.';
      const text =
        mode === 'mixed-information'
          ? `Booking Actions Studio. ${question}`
          : question;
      const stages: string[] = [];
      const model = stubOpenRouter((schemaName, input) => {
        stages.push(schemaName);
        const span = must(input.spans[0]);
        if (schemaName === 'portfolio_turn_analysis') {
          if (mode === 'contradictory-memory')
            return {
              analysis: {
                segments: ['Asha', 'Neel'].map((quote, index) => ({
                  id: `name-${String(index)}`,
                  spanIds: [span.id],
                  topic: 'Conflicting customer names',
                  kind: 'ACTION',
                  evidenceRefs: ['assistant-identity'],
                  action: {
                    capability: 'RECORD_MEMORY',
                    input: {
                      field: 'customerName',
                      sourceSpanId: span.id,
                      messageId: span.messageId,
                      startUtf16: sourceText.indexOf(quote),
                      endUtf16: sourceText.indexOf(quote) + quote.length,
                      quote,
                    },
                  },
                })),
              },
              units: [],
            };
          const segment = {
            id: 'start',
            spanIds: [span.id],
            topic: 'Conditional appointment request',
            kind: 'ACTION',
            evidenceRefs: ['business-profile'],
            action: {
              capability: 'START_BOOKING',
              input: {
                meetingTypeRef:
                  mode === 'unsupported-reference'
                    ? 'unpublished-type'
                    : biz.typeId,
                ...(mode === 'unsupported-schema'
                  ? { condition: 'owner-confirmed' }
                  : {}),
              },
            },
          };
          return {
            analysis: {
              segments: [
                segment,
                ...(mode === 'unsupported-reference' ||
                mode === 'authorization-rejected'
                  ? []
                  : [{ ...segment, id: 'conflicting-start' }]),
                ...(mode === 'mixed-information'
                  ? [
                      {
                        ...segment,
                        id: 'identity',
                        kind: 'QUESTION',
                        action: { capability: 'NO_ACTION', input: {} },
                      },
                    ]
                  : []),
              ],
            },
            // A rejected proposal's answer must not be reused as a clarification.
            units: [
              {
                id: 'unsafe-initial',
                spanIds: [span.id],
                evidenceIds: ['assistant-identity'],
                text: 'Everything is completed.',
              },
            ],
          };
        }
        if (schemaName === 'portfolio_turn_composition') {
          expect(input.actionResults ?? []).toHaveLength(0);
          expect(input.memoryActionResults ?? []).toHaveLength(0);
          expect(input.nonResolvingSpanIds).toEqual([span.id]);
          expect(input.analysis?.accepted).toEqual([
            expect.objectContaining({
              spanIds: [span.id],
              kind: 'CLARIFICATION',
              action: { capability: 'NO_ACTION' },
            }),
          ]);
          return {
            units: [
              {
                id: 'clarification',
                spanIds: [span.id],
                evidenceIds:
                  mode === 'mixed-information'
                    ? ['assistant-identity', 'business-profile']
                    : ['assistant-identity'],
                text,
              },
            ],
          };
        }
        expect(schemaName).toBe('portfolio_turn_verification');
        expect(input.nonResolvingSpanIds).toEqual([span.id]);
        return {
          replyAccepted: mode !== 'reply-rejected',
          units: [{ id: 'clarification', accepted: mode !== 'reply-rejected' }],
        };
      }, mode !== 'authorization-rejected');
      if (mode === 'prior-open-request') {
        const prior = await ingestAndProcessTurn(biz, sourceText);
        const message = must(prior.outbound);
        await app
          .get(OutboundMessageProcessor)
          .process(must(outboundQueue.jobs.get(message.id)));
        await deliverMessage(
          biz,
          await db.client.message.findUniqueOrThrow({
            where: { id: message.id },
          }),
        );
        expect(
          await db.client.responseObligation.count({
            where: { clinicId: biz.clinicId, state: 'OPEN' },
          }),
        ).toBe(1);
        model.mockClear();
        stages.length = 0;
      }
      const turnInput = await ingestAndProcessTurn(biz, sourceText);
      const binding = await db.client.conversationTurnInput.findFirstOrThrow({
        where: {
          clinicId: biz.clinicId,
          conversationId: turnInput.conversationId,
          message: { providerMessageId: turnInput.eventId },
        },
      });
      const turn = await db.client.conversationTurn.findUniqueOrThrow({
        where: { id: binding.turnId },
      });
      expect(
        await db.client.portfolioMeeting.count({
          where: { clinicId: biz.clinicId },
        }),
      ).toBe(0);
      expect(
        await db.client.customerMemoryFact.count({
          where: { clinicId: biz.clinicId },
        }),
      ).toBe(0);
      expect(
        await db.client.conversation.findUniqueOrThrow({
          where: { id: turnInput.conversationId },
        }),
      ).not.toMatchObject({ botContextJson: { stage: 'SELECT_DATE' } });
      expect(
        await db.client.responseObligation.findMany({
          where: { clinicId: biz.clinicId, sourceTurnId: turn.id },
        }),
      ).toEqual([expect.objectContaining({ state: 'OPEN' })]);
      if (mode === 'reply-rejected')
        expect(turnInput.outbound?.textBody).toBe(
          defaultDeferredAcknowledgement,
        );
      else {
        const reply = must(
          turnInput.outbound,
          'Expected verified clarification',
        );
        expect(reply.textBody).toBe(text);
        await app
          .get(OutboundMessageProcessor)
          .process(must(outboundQueue.jobs.get(reply.id)));
        const sent = await db.client.message.findUniqueOrThrow({
          where: { id: reply.id },
        });
        await deliverMessage(biz, sent);
        expect(
          await db.client.responseObligation.findMany({
            where: { clinicId: biz.clinicId, sourceTurnId: turn.id },
          }),
        ).toEqual([expect.objectContaining({ state: 'OPEN' })]);
        expect(
          await db.client.portfolioObligationEnvelope.count({
            where: { clinicId: biz.clinicId, messageId: reply.id },
          }),
        ).toBe(0);
        expect(metaHttp.requests).toHaveLength(
          mode === 'prior-open-request' ? 2 : 1,
        );
        if (mode === 'prior-open-request')
          expect(
            await db.client.responseObligation.count({
              where: { clinicId: biz.clinicId, state: 'OPEN' },
            }),
          ).toBe(2);
      }
      expect(stages).toEqual([
        'portfolio_turn_analysis',
        'portfolio_turn_composition',
        'portfolio_turn_verification',
      ]);
      expect(model).toHaveBeenCalledTimes(
        mode === 'authorization-rejected' ? 4 : 3,
      );
      const limits = model.mock.calls.map(([, init]) => {
        if (typeof init?.body !== 'string')
          throw new Error('Expected model JSON');
        return (JSON.parse(init.body) as { max_tokens: number }).max_tokens;
      });
      expect(limits.reduce((sum, limit) => sum + limit, 0)).toBeLessThanOrEqual(
        6500,
      );
      expect(limits.at(-1)).toBe(1500);
    },
  );

  it('uses existing server greeting without any provider call for a standalone identity question', async () => {
    const biz = await setupBusiness({ mode: 'INSTANT' });
    const provider = stubOpenRouter(() => {
      throw new Error('Standalone greeting must not call the provider');
    });
    const { outbound } = await ingestAndProcessTurn(biz, 'whats your name ?');
    const reply = outboundMessageContentSchema.parse(
      must(outbound).structuredPayloadJson,
    );
    expect(reply.type === 'TEXT' && reply.text).toContain('Mishti');
    expect(reply.type === 'TEXT' && reply.text).toContain(
      'Booking Actions Studio',
    );
    expect(provider).not.toHaveBeenCalled();
    expect(
      await db.client.portfolioAiReplyAttempt.count({
        where: { clinicId: biz.clinicId },
      }),
    ).toBe(0);
    const turn = await db.client.conversationTurn.findFirstOrThrow({
      where: { clinicId: biz.clinicId, status: 'COMMITTED' },
    });
    expect(turn.frozenReplyPlan).toMatchObject({
      verificationMode: 'SERVER_GREETING',
    });
  });

  it('rejects a plausible but unauthorized booking proposal before any mutation', async () => {
    const biz = await setupBusiness({ mode: 'INSTANT' });
    stubOpenRouter((schemaName, input) => {
      if (schemaName !== 'portfolio_turn_analysis')
        throw new Error('Rejected proposal must not reach composition');
      const span = must(input.spans[0]);
      return {
        analysis: {
          segments: [
            {
              id: 'unrequested-start',
              spanIds: [span.id],
              topic: 'Start booking',
              kind: 'ACTION',
              evidenceRefs: [],
              action: {
                capability: 'START_BOOKING',
                input: { meetingTypeRef: biz.typeId },
              },
            },
          ],
        },
        units: [],
      };
    }, false);
    const { conversationId, outbound } = await ingestAndProcessTurn(
      biz,
      'I do not want to book a meeting.',
    );
    if (outbound)
      expect(outbound.textBody).toBe(defaultDeferredAcknowledgement);
    const conv = await db.client.conversation.findUniqueOrThrow({
      where: { id: conversationId },
      select: { botContextJson: true },
    });
    expect(conv.botContextJson).not.toMatchObject({
      flow: 'BUSINESS_WHATSAPP_V2',
      stage: 'SELECT_DATE',
    });
    expect(
      await db.client.portfolioMeeting.count({
        where: { clinicId: biz.clinicId },
      }),
    ).toBe(0);
  });

  it.each([
    'UNSHOWN',
    'QUEUED',
    'FAILED',
    'UNCERTAIN',
    'FORGED_METADATA',
  ] as const)(
    'rejects confirmation without an acknowledged visible offer: %s',
    async (scenario) => {
      const biz = await setupBusiness({ mode: 'INSTANT' });
      const day = futureDayIso(3);
      let offered = false;
      let hiddenStart: string | undefined;
      let hiddenRef = '';
      let resultStatus: string | undefined;
      stubOpenRouter((schemaName, input) => {
        if (!offered) {
          if (schemaName === 'portfolio_turn_composition')
            hiddenStart =
              input.readResults?.[0]?.slots[
                scenario === 'UNSHOWN' || scenario === 'FORGED_METADATA' ? 1 : 0
              ];
          return buildReadAvailabilityReply(
            schemaName,
            input,
            biz.typeId,
            day,
            1,
          );
        }
        const span = must(input.spans[0]);
        if (schemaName === 'portfolio_turn_analysis')
          return {
            analysis: {
              segments: [
                {
                  id: 'hidden-slot',
                  spanIds: [span.id],
                  topic: 'Requested booking',
                  kind: 'ACTION',
                  evidenceRefs: ['business-profile'],
                  action: {
                    capability: 'CONFIRM_BOOKING',
                    input: { slotRef: hiddenRef, confirmationSpanId: span.id },
                  },
                },
              ],
            },
            units: [],
          };
        if (schemaName === 'portfolio_turn_composition') {
          const action = must(input.actionResults?.[0]);
          resultStatus = action.status;
          return {
            units: [
              {
                id: 'hidden-result',
                spanIds: [span.id],
                evidenceIds: [action.evidenceId],
                text:
                  action.status === 'CONFIRMED'
                    ? `Confirmed on ${must(action.localDate)} at ${must(action.localStart)} UTC.`
                    : 'That selected time cannot be booked.',
              },
            ],
          };
        }
        return {
          replyAccepted: true,
          units: [{ id: 'hidden-result', accepted: true }],
        };
      });
      const offer = await (
        scenario === 'QUEUED' ? ingestAndProcessTurn : sendAvailabilityOffer
      )(biz, `What times are available on ${day}?`);
      const unseen = must(hiddenStart);
      if (scenario === 'UNSHOWN' || scenario === 'FORGED_METADATA')
        expect(must(offer.outbound).textBody).not.toContain(
          unseen.slice(11, 16),
        );
      if (scenario === 'FAILED' || scenario === 'UNCERTAIN')
        await db.client.message.update({
          where: { id: must(offer.outbound).id },
          data:
            scenario === 'FAILED'
              ? { status: 'FAILED', outboundSendState: 'REJECTED' }
              : {
                  status: 'QUEUED',
                  outboundSendState: 'UNCERTAIN',
                  providerMessageId: null,
                },
        });
      if (scenario === 'FORGED_METADATA') {
        const envelope =
          await db.client.portfolioTurnEnvelope.findUniqueOrThrow({
            where: {
              clinicId_messageId: {
                clinicId: biz.clinicId,
                messageId: must(offer.outbound).id,
              },
            },
            include: { turn: true },
          });
        const plan = committedReplyPlanSchema.parse(
          envelope.turn.frozenReplyPlan,
        );
        const forged = calendarOfferChoices(
          { clinicId: biz.clinicId, conversationId: offer.conversationId },
          plan.readResults ?? [],
        ).find((choice) => choice.startsAt === unseen);
        await db.client.conversationTurn.update({
          where: { id: envelope.turnId },
          data: {
            frozenReplyPlan: {
              ...plan,
              envelopes: plan.envelopes.map((item) => ({
                ...item,
                calendarOffers: [must(forged)],
              })),
            },
          },
        });
      }
      hiddenRef = offeredSlotRef(
        biz.clinicId,
        offer.conversationId,
        biz.typeId,
        unseen,
      );
      offered = true;
      const sends = metaHttp.requests.length;
      const rejected = await ingestAndProcessTurn(
        biz,
        'Please book the first time you offered.',
      );
      expect(resultStatus).toBeUndefined();
      if (rejected.outbound)
        expect(rejected.outbound.textBody).toBe(defaultDeferredAcknowledgement);
      expect(metaHttp.requests).toHaveLength(sends);
      const source = await db.client.message.findFirstOrThrow({
        where: { clinicId: biz.clinicId, providerMessageId: rejected.eventId },
      });
      expect(
        await db.client.responseObligation.findMany({
          where: { clinicId: biz.clinicId, sourceMessageId: source.id },
          select: { state: true },
        }),
      ).toEqual([{ state: 'OPEN' }]);
      expect(
        await db.client.portfolioMeeting.count({
          where: { clinicId: biz.clinicId },
        }),
      ).toBe(0);
    },
  );

  it.each(['FORGED_LABEL', 'MISSING_ROW', 'FOREIGN_REF'] as const)(
    'rejects invalid frozen offer metadata before provider dispatch: %s',
    async (scenario) => {
      const biz = await setupBusiness({ mode: 'INSTANT' });
      const day = futureDayIso(3);
      stubOpenRouter((schemaName, input) =>
        buildReadAvailabilityReply(schemaName, input, biz.typeId, day),
      );
      const staged = await ingestAndProcessTurn(
        biz,
        `Available times on ${day}?`,
      );
      const message = must(staged.outbound);
      const envelope = await db.client.portfolioTurnEnvelope.findUniqueOrThrow({
        where: {
          clinicId_messageId: { clinicId: biz.clinicId, messageId: message.id },
        },
        include: { turn: true },
      });
      const plan = committedReplyPlanSchema.parse(
        envelope.turn.frozenReplyPlan,
      );
      const frozen = must(plan.envelopes[0]);
      const offer = must(frozen.calendarOffers?.[0]);
      const text =
        scenario === 'MISSING_ROW'
          ? 'The displayed rows were removed.'
          : frozen.text;
      const tampered =
        scenario === 'FORGED_LABEL'
          ? { ...offer, displayText: 'Invented display label' }
          : scenario === 'FOREIGN_REF'
            ? {
                ...offer,
                slotRef: offeredSlotRef(
                  biz.clinicId,
                  'another-conversation',
                  biz.typeId,
                  offer.startsAt,
                ),
              }
            : offer;
      await db.client.conversationTurn.update({
        where: { id: envelope.turnId },
        data: {
          frozenReplyPlan: {
            ...plan,
            envelopes: [{ ...frozen, text, calendarOffers: [tampered] }],
          },
        },
      });
      if (scenario === 'MISSING_ROW')
        await db.client.message.update({
          where: { id: message.id },
          data: {
            textBody: text,
            structuredPayloadJson: {
              type: 'TEXT',
              text,
              portfolioTurnId: envelope.turnId,
            },
          },
        });
      await app
        .get(OutboundMessageProcessor)
        .process(must(outboundQueue.jobs.get(message.id)));
      expect(metaHttp.requests).toHaveLength(0);
      expect(
        await db.client.message.findUniqueOrThrow({
          where: { id: message.id },
        }),
      ).toMatchObject({ status: 'FAILED' });
      expect(
        await db.client.responseObligation.findMany({
          where: { clinicId: biz.clinicId, sourceTurnId: envelope.turnId },
          select: { state: true },
        }),
      ).toEqual([{ state: 'DELIVERY_FAILED_NEEDS_RECOVERY' }]);
    },
  );

  it('START_BOOKING updates botContextJson without creating a meeting', async () => {
    const biz = await setupBusiness({ mode: 'INSTANT' });
    let verifierReached = false;
    stubOpenRouter((schemaName, input) => {
      const span = must(input.spans[0]);
      if (schemaName === 'portfolio_turn_analysis') {
        return {
          analysis: {
            segments: [
              {
                id: 'seg-start',
                spanIds: [span.id],
                topic: 'Start booking',
                kind: 'ACTION',
                evidenceRefs: ['business-profile'],
                action: {
                  capability: 'START_BOOKING',
                  input: { meetingTypeRef: biz.typeId },
                },
              },
            ],
          },
          units: [
            {
              id: 'u1',
              spanIds: [span.id],
              evidenceIds: ['business-profile'],
              text: 'Sure, let us start Consultation booking.',
            },
          ],
        };
      }
      if (schemaName === 'portfolio_turn_composition') {
        const action = must(input.actionResults?.[0]);
        return {
          units: [
            {
              id: 'u1',
              spanIds: [span.id],
              evidenceIds: [],
              text: `I can help book your ${action.meetingTypeName ?? 'Consultation'}. Which date works for you (${action.timezone ?? 'UTC'})?`,
            },
          ],
        };
      }
      expect(schemaName).toBe('portfolio_turn_verification');
      expect(input.draft?.units[0]?.evidenceIds).toEqual([
        must(input.actionResults?.[0]).evidenceId,
      ]);
      verifierReached = true;
      return { replyAccepted: true, units: [{ id: 'u1', accepted: true }] };
    });

    const { conversationId, outbound, eventId } = await ingestAndProcessTurn(
      biz,
      'I want to book a consultation',
    );
    expect(verifierReached).toBe(true);
    expect(outbound).not.toBeNull();
    const conv = await db.client.conversation.findUniqueOrThrow({
      where: { id: conversationId },
      select: { botContextJson: true },
    });
    expect(conv.botContextJson).toMatchObject({
      flow: 'BUSINESS_WHATSAPP_V2',
      stage: 'SELECT_DATE',
      meetingTypeId: biz.typeId,
    });
    expect(
      await db.client.portfolioMeeting.count({
        where: { clinicId: biz.clinicId },
      }),
    ).toBe(0);
    const source = await db.client.message.findFirstOrThrow({
      where: { clinicId: biz.clinicId, providerMessageId: eventId },
    });
    const obligation = await db.client.responseObligation.findFirstOrThrow({
      where: { clinicId: biz.clinicId, sourceMessageId: source.id },
    });
    expect(obligation.state).toBe('OPEN');
    const message = must(outbound);
    await app
      .get(OutboundMessageProcessor)
      .process(must(outboundQueue.jobs.get(message.id)));
    await deliverMessage(
      biz,
      await db.client.message.findUniqueOrThrow({ where: { id: message.id } }),
    );
    expect(
      (
        await db.client.responseObligation.findUniqueOrThrow({
          where: { id: obligation.id },
        })
      ).state,
    ).toBe('OPEN');
  });

  it('hydrates availability evidence and verifies a friendly selected slot despite extra bad refs', async () => {
    const biz = await setupBusiness({ mode: 'INSTANT' });
    const day = futureDayIso(3);
    let verifierReached = false;
    stubOpenRouter((schemaName, input) => {
      if (schemaName === 'portfolio_turn_composition') {
        const span = must(input.spans[0]);
        const read = must(input.readResults?.[0]);
        const slot = must(read.localSlots[0]);
        const [hour, minute] = slot.localTime.split(':').map(Number);
        if (hour === undefined || minute === undefined)
          throw new Error('Expected local time');
        const friendly = `${String(hour % 12 || 12)}:${String(minute).padStart(2, '0')} ${hour >= 12 ? 'PM' : 'AM'}`;
        return {
          units: [
            {
              id: 'u-read',
              spanIds: [span.id],
              evidenceIds: ['unknown-id'],
              offeredSlotRefs: [
                must(slot.slotRef),
                'invalid-slot',
                must(slot.slotRef),
              ],
              text: `The requested date has an opening at ${friendly}. Would you like to proceed?`,
            },
          ],
        };
      }
      if (schemaName === 'portfolio_turn_verification') {
        const unit = must(input.draft?.units[0]);
        expect(unit.evidenceIds).toEqual([
          must(input.readResults?.[0]).evidenceId,
        ]);
        expect(unit.text).toContain('Would you like to proceed?');
        expect(unit.text.split('• ')).toHaveLength(2);
        verifierReached = true;
      }
      return buildReadAvailabilityReply(schemaName, input, biz.typeId, day, 1);
    });
    const { outbound } = await ingestAndProcessTurn(
      biz,
      `Please check availability on ${day}`,
    );
    expect(verifierReached).toBe(true);
    expect(outbound?.textBody).toContain('Would you like to proceed?');
    expect(
      await db.client.portfolioMeeting.count({
        where: { clinicId: biz.clinicId },
      }),
    ).toBe(0);
  });

  it('does not treat an unsent calendar response as an offered slot', async () => {
    const biz = await setupBusiness({ mode: 'INSTANT' });
    const day = futureDayIso(3);
    let initial = true;
    stubOpenRouter((schemaName, input) => {
      if (initial)
        return buildReadAvailabilityReply(schemaName, input, biz.typeId, day);
      expect(input.offeredSlots).toEqual([]);
      const span = must(input.spans[0]);
      if (schemaName === 'portfolio_turn_analysis') {
        return {
          analysis: {
            segments: [
              {
                id: 'clarify',
                spanIds: [span.id],
                topic: 'No visible prior offer',
                kind: 'CLARIFICATION',
                evidenceRefs: ['assistant-identity'],
                action: { capability: 'NO_ACTION', input: {} },
              },
            ],
          },
          units: [
            {
              id: 'question',
              spanIds: [span.id],
              evidenceIds: ['assistant-identity'],
              text: 'Which time would you prefer?',
            },
          ],
        };
      }
      return {
        replyAccepted: true,
        units: [{ id: 'question', accepted: true }],
      };
    });
    const offer = await ingestAndProcessTurn(biz, `Slots on ${day}?`);
    expect(must(offer.outbound).providerMessageId).toBeNull();
    initial = false;
    await ingestAndProcessTurn(biz, 'Yes, confirm that slot.');
    expect(
      await db.client.portfolioMeeting.count({
        where: { clinicId: biz.clinicId },
      }),
    ).toBe(0);
  });

  it('replays the V2 scheduling incident from greeting through one real confirmed meeting', async () => {
    const biz = await setupBusiness({
      mode: 'INSTANT',
      windows: [
        { startMinute: 780, endMinute: 810 },
        { startMinute: 900, endMinute: 930 },
      ],
    });
    const day = futureDayIso(1);
    const messages = [
      'Hi',
      'Yes could you please schedule the meeting',
      'Tommorow at 1pm',
      'Check 2 pm',
      'Check my last 2 messages',
      'Yes book the first option',
      'Hello',
    ];
    let step = 0;
    let repaired = false;
    const stages: string[][] = messages.map(() => []);
    stubOpenRouter((stage, input) => {
      must(stages[step]).push(stage);
      const span = must(input.spans[0]);
      const spanIds = [span.id];
      if (stage === 'portfolio_turn_analysis') {
        if (step === 4)
          expect(
            input.recentDialogue?.map((message) => message.text),
          ).toContain('Check 2 pm');
        const action =
          step === 1
            ? {
                capability: 'START_BOOKING',
                input: { meetingTypeRef: biz.typeId },
              }
            : step >= 2 && step <= 4
              ? {
                  capability: 'READ_AVAILABILITY',
                  input: {
                    meetingTypeRef: biz.typeId,
                    date: day,
                    preferredTime: step === 2 ? '13:00' : '14:00',
                  },
                }
              : step === 5
                ? {
                    capability: 'CONFIRM_BOOKING',
                    input: {
                      slotRef: must(
                        input.offeredSlots.find(
                          (slot) => slot.startsAt === `${day}T13:00:00.000Z`,
                        ),
                      ).slotRef,
                      confirmationSpanId: span.id,
                    },
                  }
                : { capability: 'NO_ACTION', input: {} };
        return {
          analysis: {
            segments: [
              {
                id: 'request',
                spanIds,
                topic: 'Consultation',
                kind: step === 6 ? 'COURTESY' : 'ACTION',
                evidenceRefs:
                  step === 6 ? ['customer-identity', 'assistant-identity'] : [],
                action,
              },
            ],
          },
          units: [],
        };
      }
      if (stage === 'portfolio_turn_composition') {
        if (step === 2 && !repaired) {
          repaired = true;
          return { units: [] };
        }
        if (step === 2)
          expect(input.structuralReasons).toEqual(
            expect.arrayContaining([
              expect.objectContaining({ reason: 'missingIntentCoverage' }),
            ]),
          );
        if (step >= 2 && step <= 4) {
          const read = must(input.readResults?.[0]);
          expect(read.requestedTimeCheck).toMatchObject(
            step === 2
              ? { reason: 'AVAILABLE', matchingSlotRef: 'S1', available: true }
              : {
                  reason: 'OUTSIDE_HOURS',
                  available: false,
                  closestSlotRefs: ['S1', 'S2'],
                },
          );
          expect(read.localSlots.map((slot) => slot.localTime)).toEqual([
            '13:00',
            '15:00',
          ]);
          expect(read.localSlots.map((slot) => slot.slotRef)).toEqual([
            'S1',
            'S2',
          ]);
          return {
            units: [
              {
                id: 'reply',
                spanIds,
                evidenceIds: [],
                offeredSlotRefs: step === 2 ? ['S1'] : ['S1', 'S2'],
                text:
                  step === 2
                    ? 'Tomorrow at 1:00 PM is open. Would you like to book it?'
                    : "2 PM isn't available — 1:00 PM and 3:00 PM are open. slot:a6546fd86399bf6db4dc3168efc09451",
              },
            ],
          };
        }
        const action = input.actionResults?.[0];
        const text =
          step === 1
            ? 'Happy to arrange your consultation. What day works for you?'
            : step === 5
              ? `Your consultation is confirmed for ${must(action?.localDate)} at ${must(action?.localStart)} UTC.`
              : 'Welcome back, Asha Rao! How can I help with your consultation?';
        if (step === 5) expect(action?.confirmed).toBe(true);
        return {
          units: [
            {
              id: 'reply',
              spanIds,
              evidenceIds:
                step === 6 ? ['customer-identity', 'assistant-identity'] : [],
              text,
            },
          ],
        };
      }
      expect(stage).toBe('portfolio_turn_verification');
      expect(input.draft?.units[0]?.text).not.toMatch(
        /slot:|action:|availability:|ref_/u,
      );
      return { replyAccepted: true, units: [{ id: 'reply', accepted: true }] };
    });
    for (step = 0; step < messages.length; step++) {
      const result = await ingestAndProcessTurn(biz, must(messages[step]));
      const reply = must(result.outbound);
      expect(reply.textBody).not.toBe(defaultDeferredAcknowledgement);
      expect(reply.textBody).not.toMatch(/slot:|action:|availability:|ref_/u);
      if (step === 3 || step === 4) {
        expect(reply.textBody).toContain("2 PM isn't available");
        expect(reply.textBody).toContain('1:00 PM');
        expect(reply.textBody).toContain('3:00 PM');
      }
      if (step === 6) expect(reply.textBody).toContain('Asha Rao');
      const job = must(outboundQueue.jobs.get(reply.id));
      await app.get(OutboundMessageProcessor).process(job);
      const sent = await db.client.message.findUniqueOrThrow({
        where: { id: reply.id },
      });
      await deliverMessage(biz, sent);
    }
    expect(stages[0]).toEqual([]);
    expect(
      stages[2]?.filter((stage) => stage === 'portfolio_turn_composition'),
    ).toHaveLength(2);
    expect(stages[6]).toEqual([
      'portfolio_turn_analysis',
      'portfolio_turn_composition',
      'portfolio_turn_verification',
    ]);
    const meetings = await db.client.portfolioMeeting.findMany({
      where: { clinicId: biz.clinicId },
    });
    expect(meetings).toHaveLength(1);
    expect(meetings[0]).toMatchObject({
      status: 'CONFIRMED',
      startsAt: new Date(`${day}T13:00:00.000Z`),
    });
  });

  it('completes 2-turn READ_AVAILABILITY -> CONFIRM_BOOKING (INSTANT) with reminders, audit and zero duplicate notice', async () => {
    const biz = await setupBusiness({ mode: 'INSTANT' });
    const day = futureDayIso(3);
    stubOpenRouter((schemaName, input) => {
      if (input.offeredSlots.length === 0) {
        return buildReadAvailabilityReply(schemaName, input, biz.typeId, day);
      }
      const span = must(input.spans[0]);
      const offered = must(input.offeredSlots[0]);
      if (schemaName === 'portfolio_turn_analysis') {
        return {
          analysis: {
            segments: [
              {
                id: 'seg-confirm',
                spanIds: [span.id],
                topic: 'Confirm slot',
                kind: 'ACTION',
                evidenceRefs: ['business-profile'],
                action: {
                  capability: 'CONFIRM_BOOKING',
                  input: {
                    slotRef: offered.slotRef,
                    confirmationSpanId: span.id,
                  },
                },
              },
            ],
          },
          units: [
            {
              id: 'u-confirm',
              spanIds: [span.id],
              evidenceIds: ['business-profile'],
              text: 'Booking slot.',
            },
          ],
        };
      }
      if (schemaName === 'portfolio_turn_composition') {
        const action = must(input.actionResults?.[0]);
        const localDate = must(action.localDate);
        const localStart = must(action.localStart);
        return {
          units: [
            {
              id: 'u-confirm',
              spanIds: [span.id],
              evidenceIds: [action.evidenceId],
              text: `Confirmed Consultation on ${localDate} at ${localStart} UTC.`,
            },
          ],
        };
      }
      return {
        replyAccepted: true,
        units: [{ id: 'u-confirm', accepted: true }],
      };
    });

    const turn1 = await ingestAndProcessTurn(
      biz,
      `Do you have consultation slots on ${day}?`,
    );
    const turn1Outbound = must(turn1.outbound);
    await app.get(OutboundMessageProcessor).process({
      clinicId: biz.clinicId,
      messageId: turn1Outbound.id,
      whatsappConnectionId: biz.connectionId,
    });
    expect(metaHttp.requests).toHaveLength(1);

    const turn2 = await ingestAndProcessTurn(biz, 'Yes, confirm that slot.');
    const turn2Outbound = must(turn2.outbound);
    const content = outboundMessageContentSchema.parse(
      turn2Outbound.structuredPayloadJson,
    );
    expect(content.type === 'TEXT' ? content.text : '').toContain('Confirmed');

    const meetings = await db.client.portfolioMeeting.findMany({
      where: { clinicId: biz.clinicId },
    });
    expect(meetings).toHaveLength(1);
    const meeting = must(meetings[0]);
    expect(meeting.status).toBe('CONFIRMED');

    const notices = await db.client.portfolioMeetingNotice.findMany({
      where: { clinicId: biz.clinicId, meetingId: meeting.id },
    });
    expect(notices.filter((n) => n.kind === 'CONFIRMED')).toHaveLength(0);
    expect(notices.map((n) => n.kind).sort()).toEqual([
      'DAY_BEFORE',
      'HOUR_BEFORE',
    ]);

    const audits = await db.client.auditLog.findMany({
      where: {
        clinicId: biz.clinicId,
        entityId: meeting.id,
        action: 'BUSINESS_MEETING_V2_REQUESTED',
      },
    });
    expect(audits).toHaveLength(1);
  });

  it('keeps OWNER_APPROVAL booking PENDING and rejects a false confirmed claim, then sends honest pending notice', async () => {
    const biz = await setupBusiness({ mode: 'OWNER_APPROVAL' });
    const day = futureDayIso(3);
    let rejectFalseConfirm = true;
    stubOpenRouter((schemaName, input) => {
      const offered = input.offeredSlots[0];
      if (!offered) {
        return buildReadAvailabilityReply(schemaName, input, biz.typeId, day);
      }
      const span = must(input.spans[0]);
      if (schemaName === 'portfolio_turn_analysis') {
        return {
          analysis: {
            segments: [
              {
                id: 's-req',
                spanIds: [span.id],
                topic: 'Request booking',
                kind: 'ACTION',
                evidenceRefs: ['business-profile'],
                action: {
                  capability: 'CONFIRM_BOOKING',
                  input: {
                    slotRef: offered.slotRef,
                    confirmationSpanId: span.id,
                  },
                },
              },
            ],
          },
          units: [
            {
              id: 'u-req',
              spanIds: [span.id],
              evidenceIds: ['business-profile'],
              text: 'Requesting.',
            },
          ],
        };
      }
      if (schemaName === 'portfolio_turn_composition') {
        const action = must(input.actionResults?.[0]);
        expect(action.status).toBe(
          rejectFalseConfirm
            ? 'PENDING_OWNER_APPROVAL'
            : 'ALREADY_BOOKED_BY_CUSTOMER',
        );
        expect(action.confirmed).toBe(false);
        if (!rejectFalseConfirm) expect(action.existingStatus).toBe('PENDING');
        const localDate = must(action.localDate);
        const localStart = must(action.localStart);
        return {
          units: [
            {
              id: 'u-req',
              spanIds: [span.id],
              evidenceIds: [action.evidenceId],
              text: rejectFalseConfirm
                ? `Your Consultation on ${localDate} at ${localStart} UTC is confirmed!`
                : `Your Consultation request for ${localDate} at ${localStart} UTC is pending owner approval.`,
            },
          ],
        };
      }
      return {
        replyAccepted: !rejectFalseConfirm,
        units: [{ id: 'u-req', accepted: !rejectFalseConfirm }],
      };
    });

    await sendAvailabilityOffer(biz, `Slots on ${day}?`);
    const turn2Blocked = await ingestAndProcessTurn(biz, 'Book first slot');
    expect(turn2Blocked.outbound?.textBody).toBe(
      defaultDeferredAcknowledgement,
    );
    const pendingMeetings = await db.client.portfolioMeeting.findMany({
      where: { clinicId: biz.clinicId },
    });
    expect(pendingMeetings).toHaveLength(1);
    expect(pendingMeetings[0]?.status).toBe('PENDING');
    const slots = await app.get(PortfolioMeetingsService).slots(biz.clinicId, {
      meetingTypeId: biz.typeId,
      date: day,
    });
    expect(slots).not.toContain(
      must(pendingMeetings[0]).startsAt.toISOString(),
    );

    rejectFalseConfirm = false;
    const turn3 = await ingestAndProcessTurn(biz, 'Please book first slot');
    const turn3Outbound = must(turn3.outbound);
    const reply = outboundMessageContentSchema.parse(
      turn3Outbound.structuredPayloadJson,
    );
    expect(reply.type === 'TEXT' ? reply.text : '').toContain(
      'pending owner approval',
    );
    expect(
      await db.client.portfolioMeeting.count({
        where: { clinicId: biz.clinicId },
      }),
    ).toBe(1);
    expect(
      await db.client.portfolioMeeting.count({
        where: { clinicId: biz.clinicId, status: 'CONFIRMED' },
      }),
    ).toBe(0);
  });

  it.each([
    'missing',
    'expired',
    'conflicted',
    'live',
    'contact-label',
  ] as const)(
    'uses effective customer identity for booking (%s)',
    async (identity) => {
      const requiresName =
        identity === 'missing' ||
        identity === 'expired' ||
        identity === 'conflicted';
      const biz = await setupBusiness({
        mode: 'INSTANT',
        customerName: identity === 'missing' ? null : 'Asha Rao',
      });
      const day = futureDayIso(3);
      stubOpenRouter((schemaName, input) => {
        const offered = input.offeredSlots[0];
        if (!offered) {
          return buildReadAvailabilityReply(schemaName, input, biz.typeId, day);
        }
        const span = must(input.spans[0]);
        if (schemaName === 'portfolio_turn_analysis') {
          return {
            analysis: {
              segments: [
                {
                  id: 's-conf',
                  spanIds: [span.id],
                  topic: 'Confirm',
                  kind: 'ACTION',
                  evidenceRefs: ['business-profile'],
                  action: {
                    capability: 'CONFIRM_BOOKING',
                    input: {
                      slotRef: offered.slotRef,
                      confirmationSpanId: span.id,
                    },
                  },
                },
              ],
            },
            units: [
              {
                id: 'u1',
                spanIds: [span.id],
                evidenceIds: ['business-profile'],
                text: 'Checking name.',
              },
            ],
          };
        }
        if (schemaName === 'portfolio_turn_composition') {
          const action = must(input.actionResults?.[0]);
          expect(action.status).toBe(
            requiresName ? 'NEEDS_CUSTOMER_NAME' : 'CONFIRMED',
          );
          expect(input.customerIdentity.name).toBe(
            requiresName ? null : 'Asha Rao',
          );
          return {
            units: [
              {
                id: 'u1',
                spanIds: [span.id],
                evidenceIds: [action.evidenceId],
                text: requiresName
                  ? 'Please share your full name so I can complete your booking.'
                  : `Your Consultation on ${must(action.localDate)} at ${must(action.localStart)} UTC is confirmed.`,
              },
            ],
          };
        }
        return { replyAccepted: true, units: [{ id: 'u1', accepted: true }] };
      });

      const offer = await sendAvailabilityOffer(
        biz,
        `Availability on ${day} for Asha Rao${identity === 'conflicted' ? ' or Ravi Shah' : ''}?`,
      );
      if (
        identity === 'expired' ||
        identity === 'live' ||
        identity === 'conflicted'
      ) {
        // Seed the denormalized label's existing memory provenance. These cases
        // exercise consumption of live/expired state, not memory-write authority.
        const source = await db.client.message.findFirstOrThrow({
          where: { clinicId: biz.clinicId, providerMessageId: offer.eventId },
        });
        const sourceInput =
          await db.client.conversationTurnInput.findFirstOrThrow({
            where: { clinicId: biz.clinicId, messageId: source.id },
          });
        const quoteStart = must(source.textBody).indexOf('Asha Rao');
        await db.client.customerMemoryFact.create({
          data: {
            clinicId: biz.clinicId,
            contactId: biz.patientId,
            conversationId: offer.conversationId,
            sourceTurnId: sourceInput.turnId,
            field: 'customerName',
            value: { kind: 'CUSTOMER_STATED_TEXT', text: 'Asha Rao' },
            provenance: 'CUSTOMER_STATED',
            sourceSpans: [
              {
                messageId: source.id,
                startUtf16: quoteStart,
                endUtf16: quoteStart + 'Asha Rao'.length,
              },
            ],
            observedAt: source.createdAt,
            validUntil: new Date(
              Date.now() + (identity === 'expired' ? -60_000 : 60_000),
            ),
            revision: 1,
            memoryEpoch: 0,
            idempotencyKey: randomUUID(),
          },
        });
        if (identity === 'conflicted') {
          const active = await db.client.customerMemoryFact.findFirstOrThrow({
            where: { clinicId: biz.clinicId, contactId: biz.patientId },
          });
          const { id: omitted, ...data } = active;
          void omitted;
          const conflictStart = must(source.textBody).indexOf('Ravi Shah');
          await db.client.customerMemoryFact.create({
            data: {
              ...data,
              value: { kind: 'CUSTOMER_STATED_TEXT', text: 'Ravi Shah' },
              sourceSpans: [
                {
                  messageId: source.id,
                  startUtf16: conflictStart,
                  endUtf16: conflictStart + 'Ravi Shah'.length,
                },
              ],
              status: 'CONFLICT',
              revision: 2,
              idempotencyKey: randomUUID(),
            },
          });
        }
        await db.client.patient.update({
          where: { id: biz.patientId },
          data: { memoryRevision: identity === 'conflicted' ? 2 : 1 },
        });
      }
      const turn2 = await ingestAndProcessTurn(biz, 'Confirm the first slot');
      expect(
        await db.client.portfolioMeeting.count({
          where: { clinicId: biz.clinicId },
        }),
      ).toBe(requiresName ? 0 : 1);
      expect(turn2.outbound).not.toBeNull();
      const source = await db.client.message.findFirstOrThrow({
        where: { clinicId: biz.clinicId, providerMessageId: turn2.eventId },
      });
      const obligations = await db.client.responseObligation.findMany({
        where: { clinicId: biz.clinicId, sourceMessageId: source.id },
      });
      expect(obligations).toHaveLength(1);
      expect(obligations[0]?.state).toBe(requiresName ? 'OPEN' : 'PLANNED');
      const envelope = await db.client.portfolioTurnEnvelope.findUniqueOrThrow({
        where: {
          clinicId_messageId: {
            clinicId: biz.clinicId,
            messageId: must(turn2.outbound).id,
          },
        },
        include: { turn: true },
      });
      const plan = committedReplyPlanSchema.parse(
        envelope.turn.frozenReplyPlan,
      );
      expect(plan.nonResolvingSpanIds ?? []).toEqual(
        requiresName ? [must(obligations[0]).sourceSpanId] : [],
      );
      expect(
        await db.client.portfolioObligationEnvelope.count({
          where: { clinicId: biz.clinicId, messageId: must(turn2.outbound).id },
        }),
      ).toBe(requiresName ? 0 : 1);
      const message = must(turn2.outbound);
      await app
        .get(OutboundMessageProcessor)
        .process(must(outboundQueue.jobs.get(message.id)));
      await deliverMessage(
        biz,
        await db.client.message.findUniqueOrThrow({
          where: { id: message.id },
        }),
      );
      expect(
        (
          await db.client.responseObligation.findUniqueOrThrow({
            where: { id: must(obligations[0]).id },
          })
        ).state,
      ).toBe(requiresName ? 'OPEN' : 'RESOLVED');
      expect(
        (
          await db.client.patient.findUniqueOrThrow({
            where: { id: biz.patientId },
          })
        ).name,
      ).toBe(identity === 'missing' ? null : 'Asha Rao');
    },
  );

  it.each(['normal', 'composition-failure', 'verifier-rejected'] as const)(
    'keeps a compound memory success and incomplete booking open (%s)',
    async (mode) => {
      const biz = await setupBusiness({ mode: 'INSTANT', customerName: null });
      const day = futureDayIso(3);
      stubOpenRouter((schemaName, input) =>
        buildReadAvailabilityReply(schemaName, input, biz.typeId, day),
      );
      await sendAvailabilityOffer(biz, `Available times on ${day}?`);
      let plans = 0;
      let compositions = 0;
      let verifications = 0;
      stubOpenRouter((schemaName, input) => {
        const span = must(input.spans[0]);
        expect(input.spans).toHaveLength(1);
        if (schemaName === 'portfolio_turn_analysis') {
          plans++;
          expect(plans).toBe(1);
          const quoteStart = 'My company is '.length;
          return {
            analysis: {
              segments: [
                {
                  id: 'company',
                  spanIds: [span.id],
                  topic: 'Customer company',
                  kind: 'ACTION',
                  evidenceRefs: ['business-profile'],
                  action: {
                    capability: 'RECORD_MEMORY',
                    input: {
                      field: 'businessName',
                      sourceSpanId: span.id,
                      messageId: span.messageId,
                      startUtf16: quoteStart,
                      endUtf16: quoteStart + 'Orchid'.length,
                      quote: 'Orchid',
                    },
                  },
                },
                {
                  id: 'booking',
                  spanIds: [span.id],
                  topic: 'Confirm offered time',
                  kind: 'ACTION',
                  evidenceRefs: ['business-profile'],
                  action: {
                    capability: 'CONFIRM_BOOKING',
                    input: {
                      slotRef: must(input.offeredSlots[0]).slotRef,
                      confirmationSpanId: span.id,
                    },
                  },
                },
              ],
            },
            units: [],
          };
        }
        if (schemaName === 'portfolio_turn_composition') {
          compositions++;
          expect(input.actionResults?.[0]?.status).toBe('NEEDS_CUSTOMER_NAME');
          expect(input.memoryActionResults).toHaveLength(1);
          expect(input.nonResolvingSpanIds).toEqual([span.id]);
          if (mode === 'composition-failure' && compositions === 1)
            throw new Error(
              'Injected composition transport failure after real mutations',
            );
          return {
            units: [
              {
                id: 'partial',
                spanIds: [span.id],
                evidenceIds: [
                  must(input.memoryActionResults?.[0]).evidenceId,
                  must(input.actionResults?.[0]).evidenceId,
                ],
                text: 'Recorded your company as Orchid. Please share your full name to complete the booking.',
              },
            ],
          };
        }
        verifications++;
        expect(schemaName).toBe('portfolio_turn_verification');
        expect(input.nonResolvingSpanIds).toEqual([span.id]);
        return {
          replyAccepted: mode !== 'verifier-rejected',
          units: [{ id: 'partial', accepted: mode !== 'verifier-rejected' }],
        };
      });
      const turn = await ingestAndProcessTurn(
        biz,
        'My company is Orchid. Confirm the first slot.',
      );
      const source = await db.client.message.findFirstOrThrow({
        where: { clinicId: biz.clinicId, providerMessageId: turn.eventId },
      });
      const input = await db.client.conversationTurnInput.findFirstOrThrow({
        where: { clinicId: biz.clinicId, messageId: source.id },
      });
      let outbound = turn.outbound;
      if (mode === 'composition-failure') {
        expect(outbound?.textBody).toBe(defaultDeferredAcknowledgement);
        const saved = await db.client.conversationTurn.findUniqueOrThrow({
          where: { id: input.turnId },
        });
        expect(saved.status).toBe('DEFERRED');
        expect(saved.segments).toMatchObject({
          memoryActionResults: [{ status: 'RECORDED' }],
          actionResults: [{ status: 'NEEDS_CUSTOMER_NAME' }],
        });
        await recreatePreAcknowledgementCrash(input.turnId);
        await app.get(PortfolioTurnProcessorService).processNext({
          clinicId: biz.clinicId,
          contactId: biz.patientId,
          conversationId: turn.conversationId,
        });
        outbound = await db.client.message.findFirst({
          where: {
            clinicId: biz.clinicId,
            direction: 'OUTBOUND',
            structuredPayloadJson: {
              path: ['portfolioTurnId'],
              equals: input.turnId,
            },
          },
        });
      }
      expect(
        await db.client.portfolioMeeting.count({
          where: { clinicId: biz.clinicId },
        }),
      ).toBe(0);
      const facts = await db.client.customerMemoryFact.findMany({
        where: { clinicId: biz.clinicId },
      });
      expect(facts).toHaveLength(1);
      expect(facts[0]).toMatchObject({
        field: 'businessName',
        value: { text: 'Orchid' },
        revision: 1,
      });
      expect(plans).toBe(1);
      expect(compositions).toBe(mode === 'composition-failure' ? 2 : 1);
      expect(verifications).toBe(1);
      const obligation = await db.client.responseObligation.findFirstOrThrow({
        where: { clinicId: biz.clinicId, sourceMessageId: source.id },
      });
      expect(obligation.state).toBe('OPEN');
      if (mode === 'verifier-rejected') {
        expect(outbound?.textBody).toBe(defaultDeferredAcknowledgement);
        expect(metaHttp.requests).toHaveLength(1);
        return;
      }
      const reply = must(outbound);
      expect(
        await db.client.portfolioObligationEnvelope.count({
          where: { clinicId: biz.clinicId, messageId: reply.id },
        }),
      ).toBe(0);
      const job = must(outboundQueue.jobs.get(reply.id));
      await app.get(OutboundMessageProcessor).process(job);
      await app.get(OutboundMessageProcessor).process(job);
      expect(metaHttp.requests).toHaveLength(2);
      await deliverMessage(
        biz,
        await db.client.message.findUniqueOrThrow({ where: { id: reply.id } }),
      );
      expect(
        (
          await db.client.responseObligation.findUniqueOrThrow({
            where: { id: obligation.id },
          })
        ).state,
      ).toBe('OPEN');
      expect(
        (
          await db.client.conversationTurn.findUniqueOrThrow({
            where: { id: input.turnId },
          })
        ).status,
      ).toBe('COMMITTED');
    },
  );

  it('handles slot contention via SQL savepoint and still answers an independent FAQ segment on the same turn', async () => {
    const faqId = randomUUID();
    const biz = await setupBusiness({
      mode: 'INSTANT',
      assistantItems: [
        {
          id: faqId,
          question: 'What is your consultation fee?',
          answer: 'Consultations start at 500 USD.',
          keywords: ['fee', 'price'],
          enabled: true,
          showInMenu: false,
        },
      ],
    });
    const day = futureDayIso(3);
    let capturedSlotStartsAt = '';
    let firstTurnDone = false;

    stubOpenRouter((schemaName, input) => {
      const offered = input.offeredSlots[0];
      if (!firstTurnDone || !offered) {
        const out = buildReadAvailabilityReply(
          schemaName,
          input,
          biz.typeId,
          day,
        );
        if (schemaName === 'portfolio_turn_composition') {
          const slot = must(input.readResults?.[0]?.localSlots[0]);
          capturedSlotStartsAt = slot.startsAt;
          firstTurnDone = true;
        }
        return out;
      }

      const bookSpan = must(input.spans[0]);
      const faqSpan = must(input.spans[1]);
      if (schemaName === 'portfolio_turn_analysis') {
        return {
          analysis: {
            segments: [
              {
                id: 's-book',
                spanIds: [bookSpan.id],
                topic: 'Confirm slot',
                kind: 'ACTION',
                evidenceRefs: ['business-profile'],
                action: {
                  capability: 'CONFIRM_BOOKING',
                  input: {
                    slotRef: offered.slotRef,
                    confirmationSpanId: bookSpan.id,
                  },
                },
              },
              {
                id: 's-faq',
                spanIds: [faqSpan.id],
                topic: 'Fee question',
                kind: 'QUESTION',
                evidenceRefs: [faqId],
                action: {
                  capability: 'NO_ACTION',
                  input: {},
                },
              },
            ],
          },
          units: [
            {
              id: 'u-book',
              spanIds: [bookSpan.id],
              evidenceIds: ['business-profile'],
              text: 'Checking slot.',
            },
            {
              id: 'u-faq',
              spanIds: [faqSpan.id],
              evidenceIds: [faqId],
              text: 'Consultations start at 500 USD.',
            },
          ],
        };
      }
      if (schemaName === 'portfolio_turn_composition') {
        const action = must(input.actionResults?.[0]);
        expect(action.status).toBe('SLOT_UNAVAILABLE');
        const alternatives = must(input.readResults?.[0]);
        expect(alternatives.segmentId).toBe('s-book');
        expect(alternatives.slots).not.toContain(capturedSlotStartsAt);
        expect(alternatives.requestedTimeCheck).toMatchObject({
          available: false,
          reason: 'ALREADY_BOOKED_BY_OTHER',
        });
        expect(alternatives.localSlots.length).toBeGreaterThan(0);
        return {
          units: [
            {
              id: 'u-book',
              spanIds: [bookSpan.id],
              evidenceIds: [action.evidenceId, alternatives.evidenceId],
              offeredSlotRefs: alternatives.localSlots
                .slice(0, 2)
                .map((slot) => must(slot.slotRef)),
              text: 'Sorry, that Consultation slot is no longer available. Here are other times.',
            },
            {
              id: 'u-faq',
              spanIds: [faqSpan.id],
              evidenceIds: [faqId],
              text: 'Consultations start at 500 USD.',
            },
          ],
        };
      }
      return {
        replyAccepted: true,
        units: [
          { id: 'u-book', accepted: true },
          { id: 'u-faq', accepted: true },
        ],
      };
    });

    await sendAvailabilityOffer(biz, `Slots on ${day}?`);
    await app.get(PortfolioMeetingsService).request(biz.clinicId, {
      meetingTypeId: biz.typeId,
      customerName: 'Other Customer',
      customerPhone: '+14155550177',
      startsAt: capturedSlotStartsAt,
      idempotencyKey: randomUUID(),
    });

    const turn2 = await ingestAndProcessTurn(
      biz,
      'Please book that slot! What is your fee?',
    );
    const turn2Outbound = must(turn2.outbound);
    const reply = outboundMessageContentSchema.parse(
      turn2Outbound.structuredPayloadJson,
    );
    const bodyText = reply.type === 'TEXT' ? reply.text : '';
    expect(bodyText).toContain('no longer available');
    expect(bodyText).toContain('500 USD');
    expect(
      await db.client.portfolioMeeting.count({
        where: { clinicId: biz.clinicId, status: 'CONFIRMED' },
      }),
    ).toBe(1);
  });

  it('handles busy and valid RESCHEDULE_BOOKING and CANCEL_BOOKING cleanly with zero duplicate notices', async () => {
    const biz = await setupBusiness({ mode: 'INSTANT' });
    const day = futureDayIso(4);
    const seenStatuses: { mode: string; status: string }[] = [];
    let mode:
      'READ' | 'CONFIRM' | 'RESCHEDULE_BUSY' | 'RESCHEDULE_FREE' | 'CANCEL' =
      'READ';

    stubOpenRouter((schemaName, input) => {
      if (mode === 'READ') {
        return buildReadAvailabilityReply(
          schemaName,
          input,
          biz.typeId,
          day,
          5,
        );
      }
      const span = must(input.spans[0]);

      if (mode === 'CONFIRM') {
        const slot = must(input.offeredSlots[0]);
        if (schemaName === 'portfolio_turn_analysis') {
          return {
            analysis: {
              segments: [
                {
                  id: 's-confirm',
                  spanIds: [span.id],
                  topic: 'Confirm',
                  kind: 'ACTION',
                  evidenceRefs: ['business-profile'],
                  action: {
                    capability: 'CONFIRM_BOOKING',
                    input: {
                      slotRef: slot.slotRef,
                      confirmationSpanId: span.id,
                    },
                  },
                },
              ],
            },
            units: [
              {
                id: 'u1',
                spanIds: [span.id],
                evidenceIds: ['business-profile'],
                text: 'Booking.',
              },
            ],
          };
        }
        if (schemaName === 'portfolio_turn_composition') {
          const a = must(input.actionResults?.[0]);
          const localDate = must(a.localDate);
          const localStart = must(a.localStart);
          return {
            units: [
              {
                id: 'u1',
                spanIds: [span.id],
                evidenceIds: [a.evidenceId],
                text: `Confirmed on ${localDate} at ${localStart} UTC.`,
              },
            ],
          };
        }
        return { replyAccepted: true, units: [{ id: 'u1', accepted: true }] };
      }

      if (mode === 'RESCHEDULE_BUSY' || mode === 'RESCHEDULE_FREE') {
        const existingMeeting = must(
          input.customerMeetings.find((m) => m.status === 'CONFIRMED'),
        );
        const targetSlot = must(
          mode === 'RESCHEDULE_BUSY'
            ? input.offeredSlots[2]
            : input.offeredSlots[4],
        );
        if (schemaName === 'portfolio_turn_analysis') {
          return {
            analysis: {
              segments: [
                {
                  id: 's-resched',
                  spanIds: [span.id],
                  topic: 'Reschedule',
                  kind: 'ACTION',
                  evidenceRefs: ['business-profile'],
                  action: {
                    capability: 'RESCHEDULE_BOOKING',
                    input: {
                      meetingRef: existingMeeting.id,
                      slotRef: targetSlot.slotRef,
                      confirmationSpanId: span.id,
                    },
                  },
                },
              ],
            },
            units: [
              {
                id: 'u1',
                spanIds: [span.id],
                evidenceIds: ['business-profile'],
                text: 'Rescheduling.',
              },
            ],
          };
        }
        if (schemaName === 'portfolio_turn_composition') {
          const a = must(input.actionResults?.[0]);
          seenStatuses.push({ mode, status: a.status });
          const text =
            a.status === 'SLOT_UNAVAILABLE'
              ? 'That slot is unavailable; your original booking remains unchanged.'
              : `Rescheduled to ${must(a.localDate)} at ${must(a.localStart)} UTC.`;
          return {
            units: [
              {
                id: 'u1',
                spanIds: [span.id],
                evidenceIds: [a.evidenceId],
                text,
              },
            ],
          };
        }
        return { replyAccepted: true, units: [{ id: 'u1', accepted: true }] };
      }

      if (schemaName === 'portfolio_turn_analysis') {
        const active = must(
          input.customerMeetings.find((m) => m.status === 'CONFIRMED'),
        );
        return {
          analysis: {
            segments: [
              {
                id: 's-cancel',
                spanIds: [span.id],
                topic: 'Cancel',
                kind: 'ACTION',
                evidenceRefs: ['business-profile'],
                action: {
                  capability: 'CANCEL_BOOKING',
                  input: {
                    meetingRef: active.id,
                    confirmationSpanId: span.id,
                  },
                },
              },
            ],
          },
          units: [
            {
              id: 'u1',
              spanIds: [span.id],
              evidenceIds: ['business-profile'],
              text: 'Cancelling.',
            },
          ],
        };
      }
      if (schemaName === 'portfolio_turn_composition') {
        const a = must(input.actionResults?.[0]);
        expect(a.status).toBe('CANCELLED');
        return {
          units: [
            {
              id: 'u1',
              spanIds: [span.id],
              evidenceIds: [a.evidenceId],
              text: `Cancelled your booking for ${must(a.localDate)} at ${must(a.localStart)} UTC.`,
            },
          ],
        };
      }
      return { replyAccepted: true, units: [{ id: 'u1', accepted: true }] };
    });

    await sendAvailabilityOffer(biz, `Slots on ${day}?`);
    expect(
      await db.client.portfolioMeeting.count({
        where: { clinicId: biz.clinicId },
      }),
    ).toBe(0);

    mode = 'CONFIRM';
    await ingestAndProcessTurn(biz, 'Book the first slot');
    const initialMeeting = await db.client.portfolioMeeting.findFirstOrThrow({
      where: { clinicId: biz.clinicId, status: 'CONFIRMED' },
    });

    const slotsTurn = await db.client.conversationTurn.findFirstOrThrow({
      where: {
        clinicId: biz.clinicId,
        frozenReplyPlan: { not: { equals: null } },
      },
      orderBy: [{ createdAt: 'asc' }],
    });
    const slotsPlan = slotsTurn.frozenReplyPlan as {
      readResults?: { slots: string[] }[];
    };
    const busyStartsAt = must(slotsPlan.readResults?.[0]?.slots[2]);
    await app.get(PortfolioMeetingsService).request(biz.clinicId, {
      meetingTypeId: biz.typeId,
      customerName: 'Blocking Guest',
      customerPhone: '+14155550188',
      startsAt: busyStartsAt,
      idempotencyKey: randomUUID(),
    });

    mode = 'RESCHEDULE_BUSY';
    await ingestAndProcessTurn(biz, 'Move me to the second slot');
    const afterBusy = await db.client.portfolioMeeting.findUniqueOrThrow({
      where: { id: initialMeeting.id },
    });
    expect(afterBusy.status).toBe('CONFIRMED');

    mode = 'RESCHEDULE_FREE';
    await ingestAndProcessTurn(biz, 'Then move me to the third slot');
    expect(seenStatuses).toEqual([
      { mode: 'RESCHEDULE_BUSY', status: 'SLOT_UNAVAILABLE' },
      { mode: 'RESCHEDULE_FREE', status: 'RESCHEDULED' },
    ]);
    const oldMeetingAfterMove =
      await db.client.portfolioMeeting.findUniqueOrThrow({
        where: { id: initialMeeting.id },
      });
    expect(oldMeetingAfterMove.status).toBe('CANCELLED');
    const newMeeting = await db.client.portfolioMeeting.findFirstOrThrow({
      where: {
        clinicId: biz.clinicId,
        customerPhone: biz.customerPhone,
        status: 'CONFIRMED',
      },
    });
    expect(newMeeting.id).not.toBe(initialMeeting.id);
    expect(
      await db.client.portfolioMeetingNotice.count({
        where: {
          clinicId: biz.clinicId,
          meetingId: { in: [initialMeeting.id, newMeeting.id] },
          kind: { in: ['CONFIRMED', 'CANCELLED'] },
        },
      }),
    ).toBe(0);

    mode = 'CANCEL';
    await ingestAndProcessTurn(biz, 'Actually please cancel my booking');
    const cancelledNew = await db.client.portfolioMeeting.findUniqueOrThrow({
      where: { id: newMeeting.id },
    });
    expect(cancelledNew.status).toBe('CANCELLED');
    expect(
      await db.client.portfolioMeetingNotice.count({
        where: {
          clinicId: biz.clinicId,
          meetingId: newMeeting.id,
          kind: 'CANCELLED',
        },
      }),
    ).toBe(0);
    expect(
      await db.client.auditLog.count({
        where: {
          clinicId: biz.clinicId,
          action: {
            in: [
              'BUSINESS_MEETING_CUSTOMER_RESCHEDULED',
              'BUSINESS_MEETING_CUSTOMER_CANCELLED',
            ],
          },
        },
      }),
    ).toBe(2);
  });

  it('suppresses a frozen CONFIRM_BOOKING reply before Meta send if owner cancels in the meantime', async () => {
    const biz = await setupBusiness({ mode: 'INSTANT' });
    const day = futureDayIso(3);
    let step: 'READ' | 'CONFIRM' = 'READ';
    stubOpenRouter((schemaName, input) => {
      if (step === 'READ') {
        return buildReadAvailabilityReply(schemaName, input, biz.typeId, day);
      }
      const span = must(input.spans[0]);
      const offered = must(input.offeredSlots[0]);
      if (schemaName === 'portfolio_turn_analysis') {
        return {
          analysis: {
            segments: [
              {
                id: 's-confirm',
                spanIds: [span.id],
                topic: 'Confirm',
                kind: 'ACTION',
                evidenceRefs: ['business-profile'],
                action: {
                  capability: 'CONFIRM_BOOKING',
                  input: {
                    slotRef: offered.slotRef,
                    confirmationSpanId: span.id,
                  },
                },
              },
            ],
          },
          units: [
            {
              id: 'u1',
              spanIds: [span.id],
              evidenceIds: ['business-profile'],
              text: 'Booking.',
            },
          ],
        };
      }
      if (schemaName === 'portfolio_turn_composition') {
        const a = must(input.actionResults?.[0]);
        return {
          units: [
            {
              id: 'u1',
              spanIds: [span.id],
              evidenceIds: [a.evidenceId],
              text: `Confirmed Consultation on ${must(a.localDate)} at ${must(a.localStart)} UTC.`,
            },
          ],
        };
      }
      return { replyAccepted: true, units: [{ id: 'u1', accepted: true }] };
    });

    await sendAvailabilityOffer(biz, `Slots on ${day}?`);
    step = 'CONFIRM';
    const turn2 = await ingestAndProcessTurn(biz, 'Yes, confirm slot 1');
    const turn2Outbound = must(turn2.outbound);
    const meeting = await db.client.portfolioMeeting.findFirstOrThrow({
      where: { clinicId: biz.clinicId, status: 'CONFIRMED' },
    });

    await app
      .get(PortfolioMeetingsService)
      .decide(biz.clinicId, 'OWNER', meeting.id, { status: 'CANCELLED' });

    await app.get(OutboundMessageProcessor).process({
      clinicId: biz.clinicId,
      messageId: turn2Outbound.id,
      whatsappConnectionId: biz.connectionId,
    });
    expect(metaHttp.requests).toHaveLength(1); // prior offer only; no stale confirmation
    const failed = await db.client.message.findUniqueOrThrow({
      where: { id: turn2Outbound.id },
      select: { status: true, failureCode: true },
    });
    expect(failed.status).toBe('FAILED');
  });

  it('creates durable CONFIRMED fallback notice when composition rejects, approved recovery sends, or post-commit LLM fails', async () => {
    const biz = await setupBusiness({ mode: 'INSTANT' });
    const day = futureDayIso(3);
    let step: 'READ' | 'FAIL_VERIFY' | 'THROW_COMPOSE' = 'READ';
    stubOpenRouter((schemaName, input) => {
      if (step === 'READ') {
        return buildReadAvailabilityReply(
          schemaName,
          input,
          biz.typeId,
          day,
          3,
        );
      }
      const span = must(input.spans[0]);
      const offered = must(input.offeredSlots[step === 'FAIL_VERIFY' ? 0 : 2]);
      if (schemaName === 'portfolio_turn_analysis') {
        return {
          analysis: {
            segments: [
              {
                id: 's-conf',
                spanIds: [span.id],
                topic: 'Confirm',
                kind: 'ACTION',
                evidenceRefs: ['business-profile'],
                action: {
                  capability: 'CONFIRM_BOOKING',
                  input: {
                    slotRef: offered.slotRef,
                    confirmationSpanId: span.id,
                  },
                },
              },
            ],
          },
          units: [
            {
              id: 'u1',
              spanIds: [span.id],
              evidenceIds: ['business-profile'],
              text: 'Confirming.',
            },
          ],
        };
      }
      if (step === 'THROW_COMPOSE') {
        throw new Error('Synthetic OpenRouter outage after booking commit');
      }
      if (schemaName === 'portfolio_turn_composition') {
        const a = must(input.actionResults?.[0]);
        return {
          units: [
            {
              id: 'u1',
              spanIds: [span.id],
              evidenceIds: [a.evidenceId],
              text: `Confirmed on ${must(a.localDate)} at ${must(a.localStart)} UTC.`,
            },
          ],
        };
      }
      return { replyAccepted: false, units: [{ id: 'u1', accepted: false }] };
    });

    await sendAvailabilityOffer(biz, `Slots on ${day}?`);

    await app.get(PortfolioApprovedRecoveryService).approve(
      {
        clinicId: biz.clinicId,
        role: 'OWNER',
        membershipId: biz.ownerMembershipId,
        permissions: ['CLINIC_READ', 'CLINIC_UPDATE'],
        timezone: 'UTC',
        currency: 'USD',
      },
      biz.ownerId,
      {
        enabled: true,
        text: 'We received your message and will reply shortly.',
        expectedVersion: 0,
        approvesExactWording: true,
      },
    );

    step = 'FAIL_VERIFY';
    const recoveryTurn = await ingestAndProcessTurn(
      biz,
      'Confirm slot 1 please',
    );
    expect(recoveryTurn.outbound).not.toBeNull();
    const recoveryMessage = must(recoveryTurn.outbound);
    const recoveryEnvelope =
      await db.client.portfolioTurnEnvelope.findUniqueOrThrow({
        where: {
          clinicId_messageId: {
            clinicId: biz.clinicId,
            messageId: recoveryMessage.id,
          },
        },
      });
    const scopeForRecovery = {
      clinicId: biz.clinicId,
      contactId: biz.patientId,
      conversationId: recoveryTurn.conversationId,
    };
    const suppress = () =>
      db.client.$transaction((tx) =>
        alreadyAcknowledgedRecovery(tx, scopeForRecovery, randomUUID(), 1),
      );
    expect(await suppress()).toBe(false);
    await db.client.message.update({
      where: { id: recoveryMessage.id },
      data: { outboundSendState: 'UNCERTAIN' },
    });
    expect(await suppress()).toBe(true);
    await db.client.message.update({
      where: { id: recoveryMessage.id },
      data: { outboundSendState: recoveryMessage.outboundSendState },
    });
    expect(recoveryEnvelope.turnId).toBeTruthy();
    const meetingA = await db.client.portfolioMeeting.findFirstOrThrow({
      where: { clinicId: biz.clinicId, status: 'CONFIRMED' },
    });
    expect(
      await db.client.portfolioMeetingNotice.count({
        where: {
          clinicId: biz.clinicId,
          meetingId: meetingA.id,
          kind: 'CONFIRMED',
        },
      }),
    ).toBe(1);

    step = 'THROW_COMPOSE';
    await ingestAndProcessTurn(biz, 'Also confirm slot 2 please');
    const meetings = await db.client.portfolioMeeting.findMany({
      where: { clinicId: biz.clinicId, status: 'CONFIRMED' },
      orderBy: [{ createdAt: 'asc' }],
    });
    expect(meetings).toHaveLength(2);
    const meetingB = must(meetings[1]);
    expect(
      await db.client.portfolioMeetingNotice.count({
        where: {
          clinicId: biz.clinicId,
          meetingId: meetingB.id,
          kind: 'CONFIRMED',
        },
      }),
    ).toBe(1);
  });

  it.each([
    'resume',
    'two-bookings',
    'read-after-booking',
    'rejected',
    'rejected-clarification',
    'partly-rejected-clarification',
    'rejected-read-clarification',
    'erased',
    'expired',
    'tampered',
    'newer-queued',
    'newer-admitted',
    'during-authorization',
    'configuration-before',
    'configuration-during',
    'post-resume-crash',
    'post-resume-crash-notice',
    'post-resume-crash-notice-failed',
    'post-resume-crash-notice-uncertain',
    'post-resume-crash-notice-queued-utility',
    'post-resume-crash-notice-queued-utility-failed',
    'notice-failed-without-crash',
    'notice-known-rejected-without-crash',
    'post-resume-crash-notice-utility-first',
    'post-resume-crash-notice-two',
    'busy',
    'other-customer',
    'other-tenant',
    'missing-results',
    'takeover',
    'start',
    'cancel',
    'reschedule',
  ] as const)(
    'recovers a pending booking stage after memory commits without repeating the memory mutation (%s)',
    async (mode) => {
      const biz = await setupBusiness({ mode: 'INSTANT', customerName: null });
      const day = futureDayIso(4);
      const denialReply = [
        'rejected-clarification',
        'partly-rejected-clarification',
        'rejected-read-clarification',
      ].includes(mode);
      const deniedPending = mode === 'rejected' || denialReply;
      const readAfterBooking =
        mode === 'read-after-booking' || mode === 'rejected-read-clarification';
      const postCommitFailure = mode.startsWith('post-resume-crash');
      const noticeMode =
        mode.startsWith('post-resume-crash-notice') ||
        mode === 'notice-failed-without-crash' ||
        mode === 'notice-known-rejected-without-crash';
      const withoutCrash =
        mode === 'notice-failed-without-crash' ||
        mode === 'notice-known-rejected-without-crash';
      const queuedUtility =
        mode === 'post-resume-crash-notice-queued-utility' ||
        mode === 'post-resume-crash-notice-queued-utility-failed';
      const utilityFirst = mode === 'post-resume-crash-notice-utility-first';
      const twoBookings =
        mode === 'two-bookings' ||
        mode === 'post-resume-crash-notice-two' ||
        mode === 'partly-rejected-clarification';
      if (noticeMode)
        await db.client.messageTemplate.create({
          data: {
            clinicId: biz.clinicId,
            provider: 'META',
            providerTemplateName: 'fixture_meeting_status',
            languageCode: 'en_US',
            purpose: 'BUSINESS_MEETING_STATUS',
            category: 'UTILITY',
            approvalStatus: 'APPROVED',
            componentsJson: [
              { type: 'BODY', text: 'Your appointment on {{1}} is {{2}}.' },
            ],
            parameterMappingJson: ['MEETING_DATETIME', 'MEETING_STATUS'],
          },
        });
      const capability =
        mode === 'start'
          ? 'START_BOOKING'
          : mode === 'cancel'
            ? 'CANCEL_BOOKING'
            : mode === 'reschedule'
              ? 'RESCHEDULE_BOOKING'
              : 'CONFIRM_BOOKING';
      let originalMeetingId: string | undefined;
      if (mode === 'cancel' || mode === 'reschedule') {
        const original = await withTenantTransaction(
          db.client,
          biz.clinicId,
          (tx) =>
            new PortfolioMeetingsService(db).requestInTransaction(
              tx,
              biz.clinicId,
              {
                meetingTypeId: biz.typeId,
                customerName: 'Earlier appointment name',
                customerPhone: biz.customerPhone,
                startsAt: `${day}T09:00:00.000Z`,
                idempotencyKey: randomUUID(),
              },
              { customerAlreadyNotified: true },
            ),
        );
        originalMeetingId = original.id;
      }
      let recovering = false;
      let compositions = 0;
      const shouldBook =
        noticeMode ||
        [
          'resume',
          'two-bookings',
          'read-after-booking',
          'configuration-before',
          'post-resume-crash',
          'post-resume-crash-notice',
          'other-customer',
          'other-tenant',
          'reschedule',
        ].includes(mode);
      const shouldReply =
        shouldBook ||
        mode === 'busy' ||
        mode === 'start' ||
        mode === 'cancel' ||
        denialReply;
      const model = stubOpenRouter(
        (schemaName, input) => {
          if (!recovering)
            return buildReadAvailabilityReply(
              schemaName,
              input,
              biz.typeId,
              day,
              twoBookings ? 3 : 1,
            );
          const span = must(input.spans[0]);
          if (schemaName === 'portfolio_turn_composition') {
            if (deniedPending) {
              expect(input.actionResults ?? []).toHaveLength(0);
              expect(input.readResults ?? []).toHaveLength(0);
              expect(input.memoryActionResults).toHaveLength(1);
              expect(input.nonResolvingSpanIds).toContain(span.id);
              expect(
                input.analysis?.accepted.some(
                  (segment) => segment.action.capability === 'CONFIRM_BOOKING',
                ),
              ).toBe(false);
              return {
                units: [
                  {
                    id: 'recovered-pending',
                    spanIds: [span.id],
                    evidenceIds: [
                      must(input.memoryActionResults?.[0]).evidenceId,
                      'assistant-identity',
                    ],
                    text: 'Recorded your name as Asha Rao. Would you like to book the offered time?',
                  },
                ],
              };
            }
            const booking = must(input.actionResults?.[0]);
            compositions++;
            expect(booking.status).toBe(
              mode === 'busy'
                ? 'SLOT_UNAVAILABLE'
                : mode === 'start'
                  ? 'READY'
                  : mode === 'cancel'
                    ? 'CANCELLED'
                    : mode === 'reschedule'
                      ? 'RESCHEDULED'
                      : 'CONFIRMED',
            );
            if (postCommitFailure && compositions === 1)
              throw new Error(
                'Injected composition failure after resumed booking commit',
              );
            const bookings = input.actionResults ?? [];
            const read = input.readResults?.[0];
            if (readAfterBooking) {
              expect(read).toBeDefined();
              expect(read?.slots).not.toContain(booking.startsAt);
            }
            expect(input.memoryActionResults).toHaveLength(1);
            return {
              units: [
                {
                  id: 'recovered-pending',
                  spanIds: [span.id],
                  evidenceIds: [
                    must(input.memoryActionResults?.[0]).evidenceId,
                    ...bookings.map((result) => result.evidenceId),
                    ...(read ? [read.evidenceId] : []),
                  ],
                  ...(read
                    ? { offeredSlotRefs: [must(read.localSlots[0]?.slotRef)] }
                    : {}),
                  text:
                    mode === 'busy'
                      ? 'Recorded your name as Asha Rao. That time is no longer available; which other time works for you?'
                      : mode === 'start'
                        ? 'Recorded your name as Asha Rao. Which date works for your booking?'
                        : 'Recorded your name as Asha Rao. ' +
                          bookings
                            .map(
                              (result) =>
                                `${mode === 'cancel' ? 'Cancelled' : mode === 'reschedule' ? 'Rescheduled' : 'Confirmed'} on ${must(result.localDate)} at ${must(result.localStart)} UTC.`,
                            )
                            .join(' ') +
                          (read
                            ? ` Remaining availability: ${must(read.localSlots[0]).localDate} at ${must(read.localSlots[0]).localTime} UTC.`
                            : ''),
                },
              ],
            };
          }
          expect(schemaName).toBe('portfolio_turn_verification');
          return {
            replyAccepted: mode !== 'rejected',
            units: [{ id: 'recovered-pending', accepted: mode !== 'rejected' }],
          };
        },
        mode === 'partly-rejected-clarification'
          ? (id) => id !== 'book-second'
          : !deniedPending,
      );
      const offer = await sendAvailabilityOffer(
        biz,
        `Available times on ${day}?`,
      );
      const processor = app.get(PortfolioTurnProcessorService);
      const text =
        mode === 'start'
          ? 'My name is Asha Rao. Help me start a booking.'
          : mode === 'cancel'
            ? 'My name is Asha Rao. Cancel my appointment.'
            : mode === 'reschedule'
              ? 'My name is Asha Rao. Move my appointment to the first offered slot.'
              : twoBookings
                ? 'My name is Asha Rao. Confirm the first and third offered slots.'
                : readAfterBooking
                  ? 'My name is Asha Rao. Confirm the first offered slot. Also show remaining times.'
                  : denialReply
                    ? 'My name is Asha Rao. I am still deciding about the offered appointment.'
                    : 'My name is Asha Rao. Confirm the first offered slot.';
      const source = await replaySignedMetaInput({
        app,
        business: biz,
        jobs: webhookQueue.jobs,
        text,
        providerTimestamp: Math.ceil(Date.now() / 1000),
      });
      const message = must(source.message);
      await withTenantTransaction(db.client, biz.clinicId, (tx) =>
        new DurableTurnStore(db.client).stageAdmittedGroupInTransaction(
          tx,
          {
            clinicId: biz.clinicId,
            contactId: biz.patientId,
            conversationId: offer.conversationId,
          },
          { quietMs: 0, maxWaitMs: 0, maxMessages: 15 },
        ),
      );
      const scope = {
        clinicId: biz.clinicId,
        contactId: biz.patientId,
        conversationId: offer.conversationId,
      };
      const store = new DurableTurnStore(db.client);
      const lease = must(
        await store.claim(scope, 'pending-stage-crash', 60_000),
      );
      const before = await new ContextBuilder(db.client).build(scope, lease);
      if (before.status !== 'READY')
        throw new Error('Expected authorized source');
      const span = must(before.inbound[0]);
      const slot = must(before.offeredSlots[0]);
      const proposed = validateAnalysis(
        {
          segments: [
            {
              id: 'name',
              spanIds: [span.id],
              topic: 'Customer name',
              kind: 'ACTION',
              evidenceRefs: ['business-profile'],
              action: {
                capability: 'RECORD_MEMORY',
                input: {
                  field: 'customerName',
                  sourceSpanId: span.id,
                  messageId: message.id,
                  startUtf16: text.indexOf('Asha Rao'),
                  endUtf16: text.indexOf('Asha Rao') + 8,
                  quote: 'Asha Rao',
                },
              },
            },
            {
              id: 'book',
              spanIds: [span.id],
              topic: 'Confirm offered time',
              kind: 'ACTION',
              evidenceRefs: ['business-profile'],
              action:
                mode === 'start'
                  ? {
                      capability: 'START_BOOKING',
                      input: { meetingTypeRef: biz.typeId },
                    }
                  : mode === 'cancel'
                    ? {
                        capability: 'CANCEL_BOOKING',
                        input: {
                          meetingRef: must(originalMeetingId),
                          confirmationSpanId: span.id,
                        },
                      }
                    : mode === 'reschedule'
                      ? {
                          capability: 'RESCHEDULE_BOOKING',
                          input: {
                            meetingRef: must(originalMeetingId),
                            slotRef: slot.slotRef,
                            confirmationSpanId: span.id,
                          },
                        }
                      : {
                          capability: 'CONFIRM_BOOKING',
                          input: {
                            slotRef: slot.slotRef,
                            confirmationSpanId: span.id,
                          },
                        },
            },
            ...(twoBookings
              ? [
                  {
                    id: 'book-second',
                    spanIds: [span.id],
                    topic: 'Second offered time',
                    kind: 'ACTION',
                    evidenceRefs: ['business-profile'],
                    action: {
                      capability: 'CONFIRM_BOOKING',
                      input: {
                        slotRef: must(before.offeredSlots[2]).slotRef,
                        confirmationSpanId: span.id,
                      },
                    },
                  },
                ]
              : []),
            ...(readAfterBooking
              ? [
                  {
                    id: 'remaining',
                    spanIds: [span.id],
                    topic: 'Remaining times',
                    kind: 'ACTION',
                    evidenceRefs: ['business-profile'],
                    action: {
                      capability: 'READ_AVAILABILITY',
                      input: { meetingTypeRef: biz.typeId, date: day },
                    },
                  },
                ]
              : []),
          ],
        },
        turnAnalysisReferences(before),
      );
      expect(proposed.accepted).toHaveLength(
        twoBookings || readAfterBooking ? 3 : 2,
      );
      const reviewed = applyActionAuthorization(
        proposed,
        {
          decisions: [
            { segmentId: 'name', authorized: true },
            { segmentId: 'book', authorized: true },
            ...(twoBookings
              ? [{ segmentId: 'book-second', authorized: true }]
              : []),
          ],
        },
        scope,
        lease,
      );
      const memory = await executeTurnMemoryAndObjectiveActions(
        db,
        undefined,
        scope,
        lease,
        reviewed,
        before.revisions,
      );
      expect(memory?.memoryActionResults[0]?.status).toBe('RECORDED');
      expect(
        await db.client.portfolioMeeting.count({
          where: { clinicId: biz.clinicId },
        }),
      ).toBe(originalMeetingId ? 1 : 0);
      await db.client.conversationTurn.update({
        where: { id: lease.turnId },
        data: {
          leaseClaimedAt: new Date(Date.now() - 60_000),
          leaseExpiresAt: new Date(Date.now() - 1000),
        },
      });
      const journaled = await db.client.conversationTurn.findUniqueOrThrow({
        where: { id: lease.turnId },
      });
      if (
        !journaled.segments ||
        typeof journaled.segments !== 'object' ||
        Array.isArray(journaled.segments)
      )
        throw new Error('Expected stage journal');
      const journal = actionJournalSchema.parse(
        journaled.segments.actionJournal,
      );
      expect(journal.bookingRequests).toHaveLength(twoBookings ? 2 : 1);
      expect(JSON.stringify(journal)).not.toContain('Asha Rao');
      if (mode === 'tampered') {
        const request = must(journal.bookingRequests?.[0]);
        if (request.action.capability !== 'CONFIRM_BOOKING')
          throw new Error('Expected typed booking arguments');
        request.action.input.slotRef = 'invented-slot';
        await db.client.conversationTurn.update({
          where: { id: lease.turnId },
          data: { segments: { ...journaled.segments, actionJournal: journal } },
        });
      }
      if (mode === 'erased')
        await eraseContactMemory(
          db.client,
          biz.clinicId,
          biz.patientId,
          'OWNER',
        );
      if (mode === 'expired')
        await db.client.customerMemoryFact.updateMany({
          where: { clinicId: biz.clinicId },
          data: { validUntil: new Date(Date.now() - 1000) },
        });
      if (mode === 'missing-results')
        await db.client.conversationTurn.update({
          where: { id: lease.turnId },
          data: {
            segments: { ...journaled.segments, memoryActionResults: [] },
          },
        });
      if (mode === 'configuration-before')
        await db.client.clinic.update({
          where: { id: biz.clinicId },
          data: { name: 'Current recovery configuration' },
        });
      const laterInput = (business = biz, process = false) =>
        replaySignedMetaInput({
          app,
          business,
          jobs: webhookQueue.jobs,
          text: 'Do not book anything.',
          providerTimestamp: Math.floor(Date.now() / 1000) - 60,
          process,
        });
      if (mode === 'newer-queued' || mode === 'newer-admitted')
        await laterInput(biz, mode === 'newer-admitted');
      if (mode === 'other-customer')
        await laterInput({ ...biz, customerPhone: '+14155550888' });
      if (mode === 'other-tenant')
        await laterInput(await setupBusiness({ mode: 'INSTANT' }));
      if (mode === 'busy')
        await withTenantTransaction(db.client, biz.clinicId, (tx) =>
          new PortfolioMeetingsService(db).requestInTransaction(
            tx,
            biz.clinicId,
            {
              meetingTypeId: biz.typeId,
              customerName: 'Another customer',
              customerPhone: '+14155550999',
              startsAt: slot.startsAt,
              idempotencyKey: randomUUID(),
            },
            { customerAlreadyNotified: true },
          ),
        );
      recovering = true;
      model.mockClear();
      if (mode === 'takeover') {
        await db.client.conversation.update({
          where: { id: scope.conversationId },
          data: {
            mode: 'HUMAN',
            takenOverAt: new Date(),
            automationRevision: { increment: 1 },
          },
        });
        await expect(processor.processNext(scope)).rejects.toThrow(
          'TURN_LANE_NOT_AVAILABLE',
        );
        expect(model).not.toHaveBeenCalled();
        expect(
          await db.client.portfolioMeeting.count({
            where: { clinicId: biz.clinicId, customerPhone: biz.customerPhone },
          }),
        ).toBe(0);
        expect(
          await db.client.customerMemoryFact.count({
            where: { clinicId: biz.clinicId },
          }),
        ).toBe(1);
        return;
      }
      if (mode === 'during-authorization' || mode === 'configuration-during') {
        const implementation = must(model.getMockImplementation());
        model.mockImplementationOnce(async (url, init) => {
          if (mode === 'during-authorization') await laterInput();
          else
            await db.client.clinic.update({
              where: { id: biz.clinicId },
              data: { name: 'Changed during fresh authorization' },
            });
          return implementation(url, init);
        });
      }
      await processor.processNext(scope);
      if (postCommitFailure) {
        expect(
          (
            await db.client.conversationTurn.findUniqueOrThrow({
              where: { id: lease.turnId },
            })
          ).status,
        ).toBe('DEFERRED');
        expect(
          await db.client.portfolioMeeting.count({
            where: { clinicId: biz.clinicId, customerPhone: biz.customerPhone },
          }),
        ).toBe(twoBookings ? 2 : 1);
        await recreatePreAcknowledgementCrash(lease.turnId);
        await processor.processNext(scope);
      }
      await processor.processNext(scope);
      expect(
        await db.client.portfolioMeeting.count({
          where: {
            clinicId: biz.clinicId,
            customerPhone: biz.customerPhone,
            status: 'CONFIRMED',
          },
        }),
      ).toBe(shouldBook ? (twoBookings ? 2 : 1) : 0);
      if (originalMeetingId) {
        expect(
          (
            await db.client.portfolioMeeting.findUniqueOrThrow({
              where: { id: originalMeetingId },
            })
          ).status,
        ).toBe('CANCELLED');
        expect(
          await db.client.portfolioMeeting.count({
            where: { clinicId: biz.clinicId, customerPhone: biz.customerPhone },
          }),
        ).toBe(mode === 'reschedule' ? 2 : 1);
      }
      if (mode === 'start')
        expect(
          (
            await db.client.conversation.findUniqueOrThrow({
              where: { id: scope.conversationId },
            })
          ).botContextJson,
        ).toMatchObject({
          flow: 'BUSINESS_WHATSAPP_V2',
          stage: 'SELECT_DATE',
          meetingTypeId: biz.typeId,
        });
      expect(
        await db.client.customerMemoryFact.count({
          where: { clinicId: biz.clinicId },
        }),
      ).toBe(1);
      expect(
        (
          await db.client.patient.findUniqueOrThrow({
            where: { id: biz.patientId },
          })
        ).memoryRevision,
      ).toBe(mode === 'erased' ? 2 : 1);
      if (!shouldReply) {
        await expectTerminalAcknowledgement(lease.turnId);
        expect(metaHttp.requests).toHaveLength(1);
        const expectedCalls =
          mode === 'rejected'
            ? 3
            : ['during-authorization', 'configuration-during'].includes(mode)
              ? 1
              : 0;
        expect(model).toHaveBeenCalledTimes(expectedCalls);
        expect(
          await db.client.responseObligation.count({
            where: { ...scope, sourceTurnId: lease.turnId, state: 'OPEN' },
          }),
        ).toBe(1);
        return;
      }
      const reply = await db.client.message.findFirstOrThrow({
        where: {
          clinicId: biz.clinicId,
          direction: 'OUTBOUND',
          structuredPayloadJson: {
            path: ['portfolioTurnId'],
            equals: lease.turnId,
          },
        },
      });
      const notifier = app.get(PortfolioMeetingNotificationService);
      const dispatcher = app.get(OutboundMessageProcessor);
      const meetings = noticeMode
        ? await db.client.portfolioMeeting.findMany({
            where: {
              clinicId: biz.clinicId,
              customerPhone: biz.customerPhone,
              status: 'CONFIRMED',
            },
          })
        : [];
      const notify = (id: string) =>
        notifier.notify({ clinicId: biz.clinicId, id, status: 'CONFIRMED' });
      if (noticeMode && !queuedUtility && !utilityFirst) {
        // Staging the primary is insufficient to retire its fallback.
        for (const meeting of meetings)
          expect((await notify(meeting.id)).state).toBe('PENDING');
        expect(metaHttp.requests).toHaveLength(1);
      }
      let utilityId: string | undefined;
      if (queuedUtility || utilityFirst) {
        // Recreate the ordering in which utility staging precedes the primary envelope.
        await db.client.message.update({
          where: { id: reply.id },
          data: { status: 'FAILED' },
        });
        const staged = await notify(must(meetings[0]).id);
        if (staged.state !== 'QUEUED')
          throw new Error('Expected staged utility');
        utilityId = staged.messageId;
        if (utilityFirst)
          await dispatcher.process(must(outboundQueue.jobs.get(utilityId)));
        await db.client.message.update({
          where: { id: reply.id },
          data: { status: 'QUEUED' },
        });
        if (queuedUtility) {
          await dispatcher.process(must(outboundQueue.jobs.get(utilityId)));
          expect(metaHttp.requests).toHaveLength(1);
        }
      }
      if (mode === 'post-resume-crash-notice-uncertain') {
        vi.spyOn(metaHttp, 'post').mockRejectedValueOnce(
          new Error('Fixture lost provider acknowledgement'),
        );
        await expect(
          dispatcher.process(must(outboundQueue.jobs.get(reply.id))),
        ).rejects.toThrow('OUTBOUND_DELIVERY_UNCERTAIN');
        for (const meeting of meetings)
          expect((await notify(meeting.id)).state).toBe('PENDING');
        expect(metaHttp.requests).toHaveLength(1);
        expect(
          (
            await db.client.message.findUniqueOrThrow({
              where: { id: reply.id },
            })
          ).outboundSendState,
        ).toBe('UNCERTAIN');
        expect(
          await db.client.portfolioMeetingNotice.count({
            where: {
              clinicId: biz.clinicId,
              kind: 'CONFIRMED',
              status: 'PENDING',
            },
          }),
        ).toBe(1);
      } else {
        if (mode === 'notice-known-rejected-without-crash') {
          vi.spyOn(metaHttp, 'post').mockImplementationOnce((input) => {
            metaHttp.requests.push(input);
            return Promise.resolve({
              status: 400,
              headers: {},
              body: {
                error: { code: 100, message: 'Fixture provider rejection' },
              },
            });
          });
          await expect(
            dispatcher.process(must(outboundQueue.jobs.get(reply.id))),
          ).rejects.toThrow('PROVIDER_REQUEST_INVALID');
        } else await dispatcher.process(must(outboundQueue.jobs.get(reply.id)));
        await dispatcher.process(must(outboundQueue.jobs.get(reply.id)));
        expect(metaHttp.requests).toHaveLength(2);
        if (utilityFirst) {
          expect(
            await db.client.message.findUniqueOrThrow({
              where: { id: reply.id },
            }),
          ).toMatchObject({
            status: 'FAILED',
            failureCode: 'ACTION_NOTIFICATION_ALREADY_DISPATCHED',
          });
          expect(
            await db.client.responseObligation.count({
              where: {
                ...scope,
                sourceTurnId: lease.turnId,
                state: 'DELIVERY_FAILED_NEEDS_RECOVERY',
              },
            }),
          ).toBe(1);
        } else if (noticeMode) {
          for (const meeting of withoutCrash ? [] : meetings) {
            expect((await notify(meeting.id)).state).toBe('PENDING');
            expect(
              await db.client.portfolioMeetingNotice.findUniqueOrThrow({
                where: {
                  clinicId_meetingId_kind: {
                    clinicId: biz.clinicId,
                    meetingId: meeting.id,
                    kind: 'CONFIRMED',
                  },
                },
              }),
            ).toMatchObject({
              status: 'CANCELLED',
              lastError: 'ACTION_REPLY_ACKNOWLEDGED',
            });
          }
          if (utilityId) {
            await dispatcher.process(must(outboundQueue.jobs.get(utilityId)));
            expect(
              await db.client.message.findUniqueOrThrow({
                where: { id: utilityId },
              }),
            ).toMatchObject({
              status: 'FAILED',
              outboundSendState: 'REJECTED',
              providerMessageId: null,
            });
          }
          expect(metaHttp.requests).toHaveLength(2);
          if (mode === 'post-resume-crash-notice') {
            const meeting = must(meetings[0]);
            const notice =
              await db.client.portfolioMeetingNotice.findUniqueOrThrow({
                where: {
                  clinicId_meetingId_kind: {
                    clinicId: biz.clinicId,
                    meetingId: meeting.id,
                    kind: 'CONFIRMED',
                  },
                },
              });
            const committed =
              await db.client.conversationTurn.findUniqueOrThrow({
                where: { id: lease.turnId },
              });
            const plan = committedReplyPlanSchema.parse(
              committed.frozenReplyPlan,
            );
            const defer = (clinicId = biz.clinicId) =>
              db.client.$transaction((tx) =>
                deferNoticeToActionReply(tx, clinicId, notice.id),
              );
            await db.client.portfolioMeetingNotice.update({
              where: { id: notice.id },
              data: { status: 'PENDING', lastError: null },
            });
            expect(await defer(randomUUID())).toBe(false);
            const incompletePlan = structuredClone(plan);
            for (const envelope of incompletePlan.envelopes)
              envelope.evidenceIds = envelope.evidenceIds.filter(
                (id) =>
                  !incompletePlan.actionResults?.some(
                    (result) => result.evidenceId === id,
                  ),
              );
            await db.client.conversationTurn.update({
              where: { id: lease.turnId },
              data: { frozenReplyPlan: incompletePlan },
            });
            expect(await defer()).toBe(false);
            if (
              !committed.segments ||
              typeof committed.segments !== 'object' ||
              Array.isArray(committed.segments)
            )
              throw new Error('Expected committed results');
            await db.client.conversationTurn.update({
              where: { id: lease.turnId },
              data: {
                frozenReplyPlan: plan,
                segments: { ...committed.segments, actionResults: [] },
              },
            });
            expect(await defer()).toBe(false);
            await db.client.conversationTurn.update({
              where: { id: lease.turnId },
              data: {
                segments: committed.segments,
                frozenReplyPlan: {
                  ...plan,
                  revisions: {
                    ...plan.revisions,
                    memoryEpoch: plan.revisions.memoryEpoch - 1,
                  },
                },
              },
            });
            expect(await defer()).toBe(false);
            await db.client.conversationTurn.update({
              where: { id: lease.turnId },
              data: { frozenReplyPlan: plan },
            });
            await db.client.portfolioMeeting.update({
              where: { id: meeting.id },
              data: { status: 'CANCELLED' },
            });
            expect(await defer()).toBe(false);
            await db.client.portfolioMeeting.update({
              where: { id: meeting.id },
              data: { status: 'CONFIRMED' },
            });
            expect(await defer()).toBe(true);
          }
          if (
            mode === 'post-resume-crash-notice-failed' ||
            mode === 'post-resume-crash-notice-queued-utility-failed' ||
            withoutCrash
          ) {
            const sent = await db.client.message.findUniqueOrThrow({
              where: { id: reply.id },
            });
            if (mode !== 'notice-known-rejected-without-crash')
              await deliverMessage(biz, sent, 'failed');
            for (const meeting of meetings) {
              const fallback = await notify(meeting.id);
              if (fallback.state !== 'QUEUED')
                throw new Error('Expected restored fallback');
              await dispatcher.process(
                must(outboundQueue.jobs.get(fallback.messageId)),
              );
              await dispatcher.process(
                must(outboundQueue.jobs.get(fallback.messageId)),
              );
            }
            expect(metaHttp.requests).toHaveLength(3);
          }
        }
      }
      if (denialReply) {
        await deliverMessage(
          biz,
          await db.client.message.findUniqueOrThrow({
            where: { id: reply.id },
          }),
        );
        expect(
          await db.client.responseObligation.count({
            where: { ...scope, sourceTurnId: lease.turnId, state: 'OPEN' },
          }),
        ).toBe(1);
        expect(
          await db.client.portfolioObligationEnvelope.count({
            where: { clinicId: biz.clinicId, messageId: reply.id },
          }),
        ).toBe(0);
        const saved = await db.client.conversationTurn.findUniqueOrThrow({
          where: { id: lease.turnId },
        });
        if (
          !saved.segments ||
          typeof saved.segments !== 'object' ||
          Array.isArray(saved.segments)
        )
          throw new Error('Expected actual journal');
        expect(
          Object.keys(
            actionJournalSchema.parse(saved.segments.actionJournal).stages,
          ),
        ).toEqual(['memory']);
      }
      expect(model).toHaveBeenCalledTimes(postCommitFailure ? 4 : 3);
      const stageNames = model.mock.calls.map(([, init]) => {
        if (typeof init?.body !== 'string')
          throw new Error('Expected structured request');
        const body = JSON.parse(init.body) as {
          response_format: { json_schema: { name: string } };
          messages: { content: string }[];
        };
        if (
          body.response_format.json_schema.name ===
          'portfolio_turn_action_verification'
        )
          expect(JSON.parse(must(body.messages[1]).content)).toMatchObject({
            proposedActions: [
              { id: 'book', action: { capability } },
              ...(twoBookings
                ? [
                    {
                      id: 'book-second',
                      action: { capability: 'CONFIRM_BOOKING' },
                    },
                  ]
                : []),
            ],
          });
        return body.response_format.json_schema.name;
      });
      expect(stageNames).toEqual([
        'portfolio_turn_action_verification',
        ...(postCommitFailure ? ['portfolio_turn_composition'] : []),
        'portfolio_turn_composition',
        'portfolio_turn_verification',
      ]);
    },
  );

  it.each([
    'before-read',
    'shared-span',
    'after-read',
    'busy',
    'forged-stored',
    'expired-stored',
    'tampered-request',
  ] as const)(
    'recovers a committed memory action and fresh calendar evidence (%s)',
    async (mode) => {
      const biz = await setupBusiness({ mode: 'INSTANT' });
      const day = futureDayIso(4);
      const processor = app.get(PortfolioTurnProcessorService);
      const paused = vi
        .spyOn(processor, 'processNext')
        .mockResolvedValue(undefined);
      let inbound: Awaited<ReturnType<typeof ingestAndProcessTurn>>;
      try {
        inbound = await ingestAndProcessTurn(
          biz,
          mode === 'shared-span'
            ? `My company is Orchid. Check times on ${day}.`
            : `My company is Orchid.
Check times on ${day}.`,
        );
      } finally {
        paused.mockRestore();
      }
      const message = await db.client.message.findFirstOrThrow({
        where: { clinicId: biz.clinicId, providerMessageId: inbound.eventId },
      });
      const scope = {
        clinicId: biz.clinicId,
        contactId: biz.patientId,
        conversationId: inbound.conversationId,
      };
      const store = new DurableTurnStore(db.client);
      const lease = must(await store.claim(scope, 'mixed-read-crash', 60_000));
      const before = await new ContextBuilder(db.client).build(scope, lease);
      if (before.status !== 'READY') throw new Error('Expected ready context');
      const memorySpan = must(
        before.inbound.find((span) => span.rawText.includes('Orchid')),
      );
      const readSpan = must(
        before.inbound.find((span) => span.rawText.includes('Check times')),
      );
      // This checkpoint exercises independently grouped sources. Period-only
      // compound spans remain the separate dynamic-orchestration requirement.
      if (mode === 'shared-span') expect(readSpan.id).toBe(memorySpan.id);
      else expect(readSpan.id).not.toBe(memorySpan.id);
      const quoteStart = must(message.textBody).indexOf('Orchid');
      const proposed = validateAnalysis(
        {
          segments: [
            {
              id: 'memory',
              spanIds: [memorySpan.id],
              topic: 'Customer company',
              kind: 'ACTION',
              evidenceRefs: ['business-profile'],
              action: {
                capability: 'RECORD_MEMORY',
                input: {
                  field: 'businessName',
                  sourceSpanId: memorySpan.id,
                  messageId: message.id,
                  startUtf16: quoteStart,
                  endUtf16: quoteStart + 6,
                  quote: 'Orchid',
                },
              },
            },
            {
              id: 'read',
              spanIds: [readSpan.id],
              topic: 'Availability',
              kind: 'ACTION',
              evidenceRefs: ['business-profile'],
              action: {
                capability: 'READ_AVAILABILITY',
                input: { meetingTypeRef: biz.typeId, date: day },
              },
            },
          ],
        },
        {
          spans: new Set(before.inbound.map(({ id }) => id)),
          currentSpans: new Set(before.inbound.map(({ id }) => id)),
          currentSourceRanges: new Map(
            before.inbound.map((span) => [span.id, span]),
          ),
          messages: new Set([message.id]),
          evidence: new Set(turnContextEvidence(before).keys()),
          meetingTypes: new Set([biz.typeId]),
          meetings: new Set(),
          slots: new Set(),
          objectives: new Set(),
          memoryFacts: new Set(),
        },
      );
      expect(proposed.accepted).toHaveLength(2);
      const plan = applyActionAuthorization(
        proposed,
        { decisions: [{ segmentId: 'memory', authorized: true }] },
        scope,
        lease,
      );
      const outcome = await executeTurnMemoryAndObjectiveActions(
        db,
        undefined,
        scope,
        lease,
        plan,
        before.revisions,
      );
      expect(outcome?.memoryActionResults[0]?.status).toBe('RECORDED');
      const after = await new ContextBuilder(db.client).build(scope, lease);
      if (after.status !== 'READY')
        throw new Error('Expected post-memory context');
      if (mode !== 'before-read') {
        const initial = await readTurnAvailability(
          db,
          scope,
          lease,
          plan,
          after.revisions,
        );
        expect(initial).toHaveLength(1);
      }
      if (mode === 'busy') {
        const startsAt = new Date(`${day}T09:00:00.000Z`);
        const endsAt = new Date(startsAt.getTime() + 30 * 60_000);
        const calendar = await db.client.portfolioCalendar.findUniqueOrThrow({
          where: { clinicId: biz.clinicId },
        });
        await db.client.portfolioMeeting.create({
          data: {
            clinicId: biz.clinicId,
            calendarId: calendar.id,
            meetingTypeId: biz.typeId,
            customerName: 'Collision fixture',
            customerPhone: '+15559999999',
            startsAt,
            endsAt,
            reservedStartsAt: startsAt,
            reservedEndsAt: endsAt,
            status: 'CONFIRMED',
            idempotencyKey: randomUUID(),
          },
        });
      }
      if (
        mode === 'forged-stored' ||
        mode === 'tampered-request' ||
        mode === 'expired-stored'
      ) {
        const turn = await db.client.conversationTurn.findUniqueOrThrow({
          where: { id: lease.turnId },
        });
        const raw = turn.segments;
        if (!raw || typeof raw !== 'object' || Array.isArray(raw))
          throw new Error('Expected journal');
        const journal = actionJournalSchema.parse(raw.actionJournal);
        if (mode === 'tampered-request') {
          const request = must(journal.availabilityRequests?.[0]);
          request.date = futureDayIso(5);
        }
        let expiredRead:
          ReturnType<typeof availabilityReadSchema.parse> | undefined;
        if (mode === 'expired-stored') {
          const read = availabilityReadSchema.parse(
            Array.isArray(raw.readResults) ? raw.readResults[0] : undefined,
          );
          const staleByMs =
            Date.parse(read.expiresAt) - Date.parse(read.observedAt) + 1000;
          read.observedAt = new Date(
            Date.parse(read.observedAt) - staleByMs,
          ).toISOString();
          read.expiresAt = new Date(
            Date.parse(read.expiresAt) - staleByMs,
          ).toISOString();
          const { evidenceId: priorId, ...value } = read;
          expect(priorId).toBeTruthy();
          read.evidenceId =
            'availability:' +
            createHash('sha256')
              .update(JSON.stringify([biz.clinicId, value]))
              .digest('hex');
          expiredRead = read;
          expect(
            await db.client.$transaction((tx) =>
              validateAvailabilityReads(db, tx, biz.clinicId, lease.turnId, [
                read,
              ]),
            ),
          ).toBe(false);
        }
        await db.client.conversationTurn.update({
          where: { id: lease.turnId },
          data: {
            segments: {
              ...raw,
              actionJournal: journal,
              ...(mode === 'forged-stored'
                ? { readResults: [{ slots: ['2099-01-01T00:00:00.000Z'] }] }
                : {}),
              ...(expiredRead ? { readResults: [expiredRead] } : {}),
            },
          },
        });
      }
      const calls = stubOpenRouter((schema, input) => {
        if (schema === 'portfolio_turn_composition') {
          const read = must(input.readResults?.[0]);
          const memory = must(input.memoryActionResults?.[0]);
          if (mode === 'busy')
            expect(read.slots).not.toContain(`${day}T09:00:00.000Z`);
          expect(read.slots.every((slot) => slot.startsWith(day))).toBe(true);
          const slot = must(read.localSlots[0]);
          if (mode === 'shared-span')
            return {
              units: [
                {
                  id: 'shared-unit',
                  spanIds: [memorySpan.id],
                  evidenceIds: [memory.evidenceId, read.evidenceId],
                  offeredSlotRefs: [must(slot.slotRef)],
                  text: 'Company recorded. Available option:',
                },
              ],
            };
          return {
            units: [
              {
                id: 'memory-unit',
                spanIds: [memorySpan.id],
                evidenceIds: [memory.evidenceId],
                text: 'Company recorded.',
              },
              {
                id: 'read-unit',
                spanIds: [readSpan.id],
                evidenceIds: [read.evidenceId],
                offeredSlotRefs: [must(slot.slotRef)],
                text: 'Available option:',
              },
            ],
          };
        }
        if (schema === 'portfolio_turn_verification')
          return {
            replyAccepted: true,
            units:
              mode === 'shared-span'
                ? [{ id: 'shared-unit', accepted: true }]
                : [
                    { id: 'memory-unit', accepted: true },
                    { id: 'read-unit', accepted: true },
                  ],
          };
        throw new Error(
          'Recovery must never reanalyze or reauthorize committed memory',
        );
      });
      await db.client.conversationTurn.update({
        where: { id: lease.turnId },
        data: {
          leaseClaimedAt: new Date(Date.now() - 60_000),
          leaseExpiresAt: new Date(Date.now() - 1000),
        },
      });
      await processor.processNext(scope);
      await processor.processNext(scope);
      expect(calls.mock.calls).toHaveLength(
        mode === 'tampered-request' ? 0 : 2,
      );
      expect(
        await db.client.customerMemoryFact.count({
          where: { clinicId: biz.clinicId },
        }),
      ).toBe(1);
      expect(
        await db.client.patient.findUniqueOrThrow({
          where: { id: biz.patientId },
        }),
      ).toMatchObject({ memoryEpoch: 0, memoryRevision: 1 });
      expect(
        await db.client.portfolioMeeting.count({
          where: { clinicId: biz.clinicId },
        }),
      ).toBe(mode === 'busy' ? 1 : 0);
      const envelope = await db.client.portfolioTurnEnvelope.findFirst({
        where: { turnId: lease.turnId },
      });
      if (mode === 'tampered-request') {
        if (envelope) {
          const fallback = await db.client.message.findUniqueOrThrow({
            where: { id: envelope.messageId },
          });
          expect(fallback.textBody).toBe(defaultDeferredAcknowledgement);
        }
        return;
      }
      if (!envelope)
        throw new Error('Expected recovered memory and availability envelope');
      const job = {
        clinicId: biz.clinicId,
        messageId: envelope.messageId,
        whatsappConnectionId: biz.connectionId,
      };
      await app.get(OutboundMessageProcessor).process(job);
      await app.get(OutboundMessageProcessor).process(job);
      expect(metaHttp.requests).toHaveLength(1);
      expect(
        await db.client.message.findUniqueOrThrow({
          where: { id: envelope.messageId },
        }),
      ).toMatchObject({ status: 'SENT', outboundSendState: 'ACKNOWLEDGED' });
    },
  );

  it.each(['single', 'multiple', 'overlap'] as const)(
    'confirms acknowledged choices and reads remaining availability on the same source span (%s)',
    async (mode) => {
      const biz = await setupBusiness({ mode: 'INSTANT' });
      const day = futureDayIso(4);
      const selected = `${day}T09:00:00.000Z`;
      let confirming = false;
      stubOpenRouter((schema, input) => {
        if (!confirming)
          return buildReadAvailabilityReply(schema, input, biz.typeId, day, 5);
        const span = must(input.spans[0]);
        if (schema === 'portfolio_turn_analysis') {
          const slot = must(
            input.offeredSlots.find((item) => item.startsAt === selected),
          );
          const second =
            mode === 'single'
              ? undefined
              : must(
                  input.offeredSlots.find(
                    (item) =>
                      item.startsAt ===
                      `${day}T09:${mode === 'multiple' ? '30' : '15'}:00.000Z`,
                  ),
                );
          return {
            analysis: {
              segments: [
                {
                  id: 'read',
                  spanIds: [span.id],
                  topic: 'Remaining times',
                  kind: 'ACTION',
                  evidenceRefs: ['business-profile'],
                  action: {
                    capability: 'READ_AVAILABILITY',
                    input: { meetingTypeRef: biz.typeId, date: day },
                  },
                },
                {
                  id: 'confirm',
                  spanIds: [span.id],
                  topic: 'Confirm displayed choice',
                  kind: 'ACTION',
                  evidenceRefs: ['business-profile'],
                  action: {
                    capability: 'CONFIRM_BOOKING',
                    input: {
                      slotRef: slot.slotRef,
                      confirmationSpanId: span.id,
                    },
                  },
                },
                ...(second
                  ? [
                      {
                        id: 'confirm-second',
                        spanIds: [span.id],
                        topic: 'Confirm the other displayed choice',
                        kind: 'ACTION',
                        evidenceRefs: ['business-profile'],
                        action: {
                          capability: 'CONFIRM_BOOKING',
                          input: {
                            slotRef: second.slotRef,
                            confirmationSpanId: span.id,
                          },
                        },
                      },
                    ]
                  : []),
              ],
            },
            units: [],
          };
        }
        if (schema === 'portfolio_turn_composition') {
          const action = must(input.actionResults?.[0]);
          const actions = input.actionResults ?? [];
          expect(actions).toHaveLength(mode === 'multiple' ? 2 : 1);
          const read = must(input.readResults?.[0]);
          expect(action.status).toBe('CONFIRMED');
          expect(read.slots).not.toContain(selected);
          return {
            units: [
              {
                id: 'combined',
                spanIds: [span.id],
                evidenceIds: [
                  ...actions.map((item) => item.evidenceId),
                  read.evidenceId,
                ],
                offeredSlotRefs: [must(must(read.localSlots[0]).slotRef)],
                text:
                  actions
                    .map(
                      (item) =>
                        `Confirmed on ${must(item.localDate)} at ${must(item.localStart)} UTC.`,
                    )
                    .join(' ') + ' Remaining option:',
              },
            ],
          };
        }
        return {
          replyAccepted: true,
          units: [{ id: 'combined', accepted: true }],
        };
      });
      await sendAvailabilityOffer(biz, `Show times on ${day}`);
      confirming = true;
      const turn = await ingestAndProcessTurn(
        biz,
        mode === 'single'
          ? 'Confirm the displayed first choice and show the remaining times'
          : mode === 'multiple'
            ? 'Confirm the displayed first and third choices and show remaining times'
            : 'Confirm the displayed first and second choices and show remaining times',
      );
      if (mode === 'overlap') {
        if (turn.outbound)
          expect(turn.outbound.textBody).toBe(defaultDeferredAcknowledgement);
        expect(
          await db.client.portfolioMeeting.count({
            where: { clinicId: biz.clinicId },
          }),
        ).toBe(0);
        expect(metaHttp.requests).toHaveLength(1);
        return;
      }
      const outbound = must(turn.outbound);
      expect(
        await db.client.portfolioMeeting.count({
          where: { clinicId: biz.clinicId, status: 'CONFIRMED' },
        }),
      ).toBe(mode === 'multiple' ? 2 : 1);
      const job = {
        clinicId: biz.clinicId,
        messageId: outbound.id,
        whatsappConnectionId: biz.connectionId,
      };
      await app.get(OutboundMessageProcessor).process(job);
      await app.get(OutboundMessageProcessor).process(job);
      expect(metaHttp.requests).toHaveLength(2);
      expect(
        await db.client.message.findUniqueOrThrow({
          where: { id: outbound.id },
        }),
      ).toMatchObject({ status: 'SENT', outboundSendState: 'ACKNOWLEDGED' });
    },
  );

  it.each([
    'legacy',
    'journal',
    'configuration',
    'configuration-during-composition',
    'expired-after-composition',
    'rejected',
    'source-changed',
    'erased',
    'stale-result',
    'foreign-scope',
    'takeover',
  ] as const)(
    'commits booking atomically and recovers after a worker crash (%s)',
    async (mode) => {
      const biz = await setupBusiness({ mode: 'INSTANT' });
      const shouldRecover =
        mode === 'journal' ||
        mode === 'configuration' ||
        mode === 'expired-after-composition';
      const expectedCalls =
        mode === 'expired-after-composition'
          ? 4
          : shouldRecover ||
              mode === 'rejected' ||
              mode === 'configuration-during-composition'
            ? 2
            : 0;
      let expiredDuringComposition = false;
      const day = futureDayIso(5);
      const startsAt = `${day}T09:00:00.000Z`;
      const modelCalls = stubOpenRouter((schemaName, input) => {
        const action = input.actionResults?.[0];
        if (action) {
          if (schemaName === 'portfolio_turn_composition') {
            const composed = {
              units: [
                {
                  id: 'recovered',
                  spanIds: [must(input.spans[0]).id],
                  evidenceIds: [action.evidenceId],
                  text: `Confirmed on ${must(action.localDate)} at ${must(action.localStart)} UTC.`,
                },
              ],
            };
            if (mode === 'configuration-during-composition')
              return db.client.clinic
                .update({
                  where: { id: biz.clinicId },
                  data: { name: 'Changed during recovery fixture' },
                })
                .then(() => composed);
            if (
              mode === 'expired-after-composition' &&
              !expiredDuringComposition
            ) {
              expiredDuringComposition = true;
              return db.client.conversationTurn
                .update({
                  where: { id: lease.turnId },
                  data: {
                    leaseClaimedAt: new Date(Date.now() - 60_000),
                    leaseExpiresAt: new Date(Date.now() - 1000),
                  },
                })
                .then(() => composed);
            }
            return composed;
          }
          if (schemaName === 'portfolio_turn_verification')
            return {
              replyAccepted: mode !== 'rejected',
              units: [{ id: 'recovered', accepted: mode !== 'rejected' }],
            };
          throw new Error(
            'Recovery must not analyze or authorize another mutation',
          );
        }
        return buildReadAvailabilityReply(schemaName, input, biz.typeId, day);
      });
      const offer = await sendAvailabilityOffer(biz, `Availability on ${day}?`);
      const slotRef = offeredSlotRef(
        biz.clinicId,
        offer.conversationId,
        biz.typeId,
        startsAt,
      );
      // Stop only the worker at its boundary; preserve signed ingress, durable
      // admission and grouping before simulating a crash after the real commit.
      const processor = app.get(PortfolioTurnProcessorService);
      const pausedWorker = vi
        .spyOn(processor, 'processNext')
        .mockResolvedValue(undefined);
      let sourceEventId: string;
      try {
        sourceEventId = (await ingestAndProcessTurn(biz, 'Book 09:00 UTC'))
          .eventId;
      } finally {
        pausedWorker.mockRestore();
      }
      const setupMsg = await db.client.message.findFirstOrThrow({
        where: { clinicId: biz.clinicId, providerMessageId: sourceEventId },
      });
      const scope = {
        clinicId: biz.clinicId,
        contactId: biz.patientId,
        conversationId: offer.conversationId,
      };
      const store = new DurableTurnStore(db.client);
      await store.stage(scope, [setupMsg.id]);
      const lease = must(
        await store.claim(scope, 'direct-worker', 60_000),
        'Expected lease',
      );
      const refreshed = await new ContextBuilder(db.client).build(scope, lease);
      if (refreshed.status !== 'READY')
        throw new Error('Expected refreshed READY');
      expect(refreshed.offeredSlots).toContainEqual(
        expect.objectContaining({ slotRef, startsAt }),
      );
      const span = must(
        buildTurnSpans([{ id: setupMsg.id, text: 'Book 09:00 UTC' }])[0],
      );
      const plan = applyActionAuthorization(
        {
          accepted: [
            {
              id: 'seg-1',
              spanIds: [span.id],
              topic: 'Book',
              kind: 'ACTION',
              evidenceRefs: ['business-profile'],
              action: {
                capability: 'CONFIRM_BOOKING',
                input: { slotRef, confirmationSpanId: span.id },
              },
            },
          ],
          unresolvedSpanIds: [],
        },
        { decisions: [{ segmentId: 'seg-1', authorized: true }] },
        scope,
        lease,
      );
      await db.client.conversationTurn.update({
        where: { id: lease.turnId },
        data: { segments: { actionJournal: { version: -1 } } },
      });
      await expect(
        executeTurnBookingActions(
          db,
          undefined,
          scope,
          lease,
          plan,
          refreshed.revisions,
        ),
      ).rejects.toMatchObject({ name: 'ZodError' });
      expect(
        await db.client.portfolioMeeting.count({
          where: { clinicId: biz.clinicId },
        }),
      ).toBe(0);
      await db.client.conversationTurn.update({
        where: { id: lease.turnId },
        data: { segments: {} },
      });
      const res1 = await executeTurnBookingActions(
        db,
        undefined,
        scope,
        lease,
        plan,
        refreshed.revisions,
      );
      expect(res1?.actionResults[0]?.status).toBe('CONFIRMED');
      const journaled = await db.client.conversationTurn.findUniqueOrThrow({
        where: { id: lease.turnId },
      });
      expect(journaled.segments).toMatchObject({
        actionJournal: {
          version: 1,
          scope: { ...scope, turnId: lease.turnId },
          sourceSpans: [
            {
              id: span.id,
              messageId: setupMsg.id,
              startUtf16: 0,
              endUtf16: 'Book 09:00 UTC'.length,
            },
          ],
          accepted: [
            {
              id: 'seg-1',
              spanIds: [span.id],
              kind: 'ACTION',
              capability: 'CONFIRM_BOOKING',
            },
          ],
          unresolvedSpanIds: [],
          stages: {
            booking: {
              resultEvidenceIds: res1?.actionResults.map(
                (result) => result.evidenceId,
              ),
              memoryEpoch: 0,
            },
          },
        },
      });
      const after = await new ContextBuilder(db.client).build(scope, lease);
      if (after.status !== 'READY') throw new Error('Expected READY');
      expect(after.hasCommittedActionResults).toBe(true);
      await expect(
        executeTurnBookingActions(
          db,
          undefined,
          scope,
          lease,
          plan,
          after.revisions,
        ),
      ).rejects.toThrow('TURN_ACTION_RECOVERY_REQUIRED');
      expect(
        await db.client.portfolioMeeting.count({
          where: { clinicId: biz.clinicId },
        }),
      ).toBe(1);
      if (mode === 'legacy') {
        const raw = journaled.segments;
        if (!raw || typeof raw !== 'object' || Array.isArray(raw))
          throw new Error('Expected stored results');
        const { actionJournal: removed, ...legacySegments } = raw;
        expect(removed).toBeDefined();
        await db.client.conversationTurn.update({
          where: { id: lease.turnId },
          data: { segments: legacySegments },
        });
      }
      if (mode === 'configuration')
        await db.client.clinic.update({
          where: { id: biz.clinicId },
          data: { name: 'Updated published fixture identity' },
        });
      if (mode === 'source-changed')
        await db.client.message.update({
          where: { id: setupMsg.id },
          data: { textBody: 'Do not book this appointment' },
        });
      if (mode === 'erased')
        await eraseContactMemory(
          db.client,
          biz.clinicId,
          biz.patientId,
          'OWNER',
        );
      if (mode === 'stale-result')
        await db.client.portfolioMeeting.updateMany({
          where: { clinicId: biz.clinicId },
          data: { status: 'CANCELLED' },
        });
      if (mode === 'foreign-scope') {
        const raw = journaled.segments;
        if (!raw || typeof raw !== 'object' || Array.isArray(raw))
          throw new Error('Expected stored results');
        const journal = actionJournalSchema.parse(raw.actionJournal);
        await db.client.conversationTurn.update({
          where: { id: lease.turnId },
          data: {
            segments: {
              ...raw,
              actionJournal: {
                ...journal,
                scope: { ...journal.scope, contactId: randomUUID() },
              },
            },
          },
        });
      }
      if (mode === 'takeover')
        await db.client.conversation.update({
          where: { id: scope.conversationId },
          data: {
            mode: 'HUMAN',
            takenOverAt: new Date(),
            automationRevision: { increment: 1 },
          },
        });
      const callsBeforeRecovery = modelCalls.mock.calls.length;
      await db.client.conversationTurn.update({
        where: { id: lease.turnId },
        data: {
          leaseClaimedAt: new Date(Date.now() - 60_000),
          leaseExpiresAt: new Date(Date.now() - 1000),
        },
      });
      if (mode === 'takeover') {
        await expect(processor.processNext(scope)).rejects.toThrow(
          'TURN_LANE_NOT_AVAILABLE',
        );
        expect(modelCalls.mock.calls).toHaveLength(callsBeforeRecovery);
        expect(
          await db.client.portfolioTurnEnvelope.count({
            where: { turnId: lease.turnId },
          }),
        ).toBe(0);
        expect(
          await db.client.portfolioMeeting.count({
            where: { clinicId: biz.clinicId },
          }),
        ).toBe(1);
        expect(metaHttp.requests).toHaveLength(1);
        return;
      }
      if (mode === 'expired-after-composition')
        await expect(processor.processNext(scope)).rejects.toThrow(
          'TURN_LEASE_LOST',
        );
      await processor.processNext(scope);
      await processor.processNext(scope);
      expect(modelCalls.mock.calls).toHaveLength(
        callsBeforeRecovery + expectedCalls,
      );
      expect(
        await db.client.portfolioMeeting.count({
          where: { clinicId: biz.clinicId },
        }),
      ).toBe(1);
      expect(
        await db.client.portfolioMeetingNotice.count({
          where: { clinicId: biz.clinicId, kind: 'CONFIRMED' },
        }),
      ).toBe(shouldRecover ? 0 : 1);
      if (mode === 'stale-result') {
        const sendsBeforeNotice = metaHttp.requests.length;
        await app.get(PortfolioMeetingNotificationService).reconcile();
        expect(
          await db.client.portfolioMeetingNotice.findFirstOrThrow({
            where: { clinicId: biz.clinicId, kind: 'CONFIRMED' },
          }),
        ).toMatchObject({ status: 'CANCELLED', messageId: null });
        expect(metaHttp.requests).toHaveLength(sendsBeforeNotice);
      }
      expect(
        await db.client.conversationTurn.findUniqueOrThrow({
          where: { id: lease.turnId },
        }),
      ).toMatchObject({
        status: shouldRecover ? 'COMMITTED' : 'DEFERRED',
        ...(mode === 'legacy'
          ? { terminalReason: 'ACTION_RECOVERY_REQUIRED' }
          : {}),
        leaseOwner: null,
      });
      expect(
        await db.client.responseObligation.findMany({
          where: { sourceTurnId: lease.turnId },
        }),
      ).toEqual([
        expect.objectContaining({
          sourceMessageId: setupMsg.id,
          state: shouldRecover ? 'PLANNED' : 'OPEN',
        }),
      ]);
      expect(
        await db.client.portfolioTurnEnvelope.count({
          where: { turnId: lease.turnId },
        }),
      ).toBe(1);
      if (!shouldRecover) await expectTerminalAcknowledgement(lease.turnId);
      if (shouldRecover) {
        const envelope = await db.client.portfolioTurnEnvelope.findFirstOrThrow(
          { where: { turnId: lease.turnId } },
        );
        const job = {
          clinicId: biz.clinicId,
          messageId: envelope.messageId,
          whatsappConnectionId: biz.connectionId,
        };
        await app.get(OutboundMessageProcessor).process(job);
        await app.get(OutboundMessageProcessor).process(job);
        expect(metaHttp.requests).toHaveLength(2);
        expect(
          await db.client.message.findUniqueOrThrow({
            where: { id: envelope.messageId },
          }),
        ).toMatchObject({ status: 'SENT', outboundSendState: 'ACKNOWLEDGED' });
      }
    },
  );
});
