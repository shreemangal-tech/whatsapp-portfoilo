import { defaultDeferredAcknowledgement } from '../src/portfolio/turns/turn-deferred-acknowledgement.js';
import { createHmac, randomUUID } from 'node:crypto';
import type { Server } from 'node:http';
import type { INestApplication } from '@nestjs/common';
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
import { PasswordHasher } from '../src/auth/password-hasher.service.js';
import { DatabaseService } from '../src/database/database.service.js';
import { ObjectiveHistorySearch } from '../src/portfolio/objectives/objective-history-search.js';
import { ObjectiveStore } from '../src/portfolio/objectives/objective-store.js';
import { PortfolioLeadIntelligenceService } from '../src/portfolio/portfolio-lead-intelligence.service.js';
import { ContextBuilder } from '../src/portfolio/turns/context-builder.js';
import { projectTurnModelContext } from '../src/portfolio/turns/turn-model-context.js';
import { withTenantTransaction } from '../src/database/tenant-transaction-context.js';
import { DurableTurnStore } from '../src/portfolio/turns/durable-turn-store.js';
import { PortfolioTurnProcessorService } from '../src/portfolio/turns/portfolio-turn-processor.service.js';
import { applyActionAuthorization } from '../src/portfolio/turns/turn-action-authorization.js';
import { validateAnalysis } from '../src/portfolio/turns/analysis-contract.js';
import {
  turnContextEvidence,
  turnAnalysisReferences,
} from '../src/portfolio/turns/turn-model-context.js';
import { executeTurnMemoryAndObjectiveActions } from '../src/portfolio/turns/turn-memory-objective-actions.js';
import {
  eraseContactMemory,
  persistVerifiedMemory,
} from '../src/portfolio/turns/memory-store.js';
import { PortfolioTurnGroupingService } from '../src/portfolio/turns/portfolio-turn-grouping.service.js';
import { CredentialCipher } from '../src/whatsapp/credentials/credential-cipher.js';
import { OutboundMessageProcessor } from '../src/whatsapp/outbound/outbound-message-processor.service.js';
import { WebhookEventProcessor } from '../src/whatsapp/processing/webhook-event-processor.service.js';

process.env.AUTH_SECRET ??= 'test-only-auth-secret-at-least-32-characters';
process.env.TOKEN_ENCRYPTION_KEY ??= Buffer.alloc(32, 13).toString('base64url');
process.env.TOKEN_ENCRYPTION_KEY_VERSION ??= '1';

function signMeta(rawBody: string, secret: string): string {
  return 'sha256=' + createHmac('sha256', secret).update(rawBody).digest('hex');
}

function openRouterJson(content: unknown): Response {
  return new Response(
    JSON.stringify({
      choices: [
        {
          finish_reason: 'stop',
          message: { content: JSON.stringify(content) },
        },
      ],
      usage: { prompt_tokens: 40, completion_tokens: 20, cost: 0.0001 },
    }),
    { status: 200, headers: { 'content-type': 'application/json' } },
  );
}

interface ParsedTurnRequest {
  allowedEvidenceIds: string[];
  requiredEvidenceBySpan: Record<string, string[]>;
  schemaName?: string;
  proposedActions: { id: string }[];
  spans: { id: string; messageId: string }[];
  memoryActionResults: {
    evidenceId: string;
    segmentId: string;
    capability: string;
    status?: string;
    field?: string;
    inquiryId?: string;
    valueText?: string;
  }[];
}

function parseUrlTarget(url: string | URL | Request): string {
  if (typeof url === 'string') return url;
  if (url instanceof URL) return url.toString();
  return url.url;
}

function parseBodyText(init?: RequestInit): string {
  return typeof init?.body === 'string' ? init.body : '';
}

function parseTurnRequest(bodyText: string): ParsedTurnRequest {
  const body = JSON.parse(bodyText || '{}') as {
    response_format?: { json_schema?: { name?: string } };
    messages?: { content: string }[];
  };
  const userJson = JSON.parse(body.messages?.[1]?.content ?? '{}') as {
    customerFacts?: { id: string; factRef: string }[];
    memoryConflicts?: { id: string; factRef: string }[];
    allowedEvidenceIds?: string[];
    requiredEvidenceBySpan?: Record<string, string[]>;
    spans?: { id: string; messageId: string }[];
    proposedActions?: { id: string }[];
    memoryActionResults?: ParsedTurnRequest['memoryActionResults'];
  };
  for (const fact of [
    ...(userJson.customerFacts ?? []),
    ...(userJson.memoryConflicts ?? []),
  ]) {
    expect(fact.factRef).toBe(fact.id);
  }
  return {
    allowedEvidenceIds: userJson.allowedEvidenceIds ?? [],
    requiredEvidenceBySpan: userJson.requiredEvidenceBySpan ?? {},
    ...(body.response_format?.json_schema?.name
      ? { schemaName: body.response_format.json_schema.name }
      : {}),
    spans: userJson.spans ?? [],
    proposedActions: userJson.proposedActions ?? [],
    memoryActionResults: userJson.memoryActionResults ?? [],
  };
}

describe('P2 memory, objective, erasure & owner memory control integration', () => {
  const prevEnv = {
    ENABLE_WORKERS: process.env.ENABLE_WORKERS,
    META_APP_SECRET: process.env.META_APP_SECRET,
    OPENROUTER_API_KEY: process.env.OPENROUTER_API_KEY,
    PORTFOLIO_ANALYZER_MODEL: process.env.PORTFOLIO_ANALYZER_MODEL,
    PORTFOLIO_VERIFIER_MODEL: process.env.PORTFOLIO_VERIFIER_MODEL,
    PORTFOLIO_LEAD_AI_MODEL: process.env.PORTFOLIO_LEAD_AI_MODEL,
    PORTFOLIO_LEAD_VERIFIER_MODEL: process.env.PORTFOLIO_LEAD_VERIFIER_MODEL,
    PORTFOLIO_AI_CONTACT_ATTEMPTS_PER_MINUTE:
      process.env.PORTFOLIO_AI_CONTACT_ATTEMPTS_PER_MINUTE,
  };
  const metaSecret = 'test-meta-secret-p2-memory';
  const clinicIds: string[] = [];
  const userIds: string[] = [];

  let app: INestApplication;
  let db: DatabaseService;
  let cipher: CredentialCipher;
  let passwords: PasswordHasher;
  let webhookProcessor: WebhookEventProcessor;
  let grouping: PortfolioTurnGroupingService;
  let outboundProcessor: OutboundMessageProcessor;
  let leadAi: PortfolioLeadIntelligenceService;

  beforeAll(async () => {
    process.env.ENABLE_WORKERS = 'false';
    process.env.META_APP_SECRET = metaSecret;
    process.env.OPENROUTER_API_KEY = 'sk-or-test-p2-memory';
    process.env.PORTFOLIO_ANALYZER_MODEL = 'openai/gpt-4o-mini';
    process.env.PORTFOLIO_VERIFIER_MODEL = 'openai/gpt-4o-mini';
    process.env.PORTFOLIO_LEAD_AI_MODEL = 'openai/gpt-4o-mini';
    process.env.PORTFOLIO_LEAD_VERIFIER_MODEL = 'openai/gpt-4o-mini';
    process.env.PORTFOLIO_AI_CONTACT_ATTEMPTS_PER_MINUTE = '50';

    const moduleRef = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();
    app = moduleRef.createNestApplication({ rawBody: true });
    configureApplication(app);
    await app.init();

    db = app.get(DatabaseService);
    cipher = app.get(CredentialCipher);
    passwords = app.get(PasswordHasher);
    webhookProcessor = app.get(WebhookEventProcessor);
    grouping = app.get(PortfolioTurnGroupingService);
    outboundProcessor = app.get(OutboundMessageProcessor);
    leadAi = app.get(PortfolioLeadIntelligenceService);
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  afterAll(async () => {
    if (clinicIds.length) {
      await db.client.portfolioObjectiveEvidence.deleteMany({
        where: { clinicId: { in: clinicIds } },
      });
      await db.client.customerMemoryFact.deleteMany({
        where: { clinicId: { in: clinicIds } },
      });
      await db.client.customerMemoryTombstone.deleteMany({
        where: { clinicId: { in: clinicIds } },
      });
      await db.client.responseObligation.deleteMany({
        where: { clinicId: { in: clinicIds } },
      });
      await db.client.portfolioTurnAdmission.deleteMany({
        where: { clinicId: { in: clinicIds } },
      });
      await db.client.portfolioAiReplyAttempt.deleteMany({
        where: { clinicId: { in: clinicIds } },
      });
      await db.client.portfolioInquiry.deleteMany({
        where: { clinicId: { in: clinicIds } },
      });
      await db.client.portfolioMeeting.deleteMany({
        where: { clinicId: { in: clinicIds } },
      });
      await db.client.portfolioObligationEnvelope.deleteMany({
        where: { clinicId: { in: clinicIds } },
      });
      await db.client.portfolioTurnEnvelope.deleteMany({
        where: { clinicId: { in: clinicIds } },
      });
      await db.client.portfolioTask.deleteMany({
        where: { clinicId: { in: clinicIds } },
      });
      await db.client.conversationTurn.deleteMany({
        where: { clinicId: { in: clinicIds } },
      });
      await db.client.portfolioMeetingNotice.deleteMany({
        where: { clinicId: { in: clinicIds } },
      });
      await db.client.portfolioMeeting.deleteMany({
        where: { clinicId: { in: clinicIds } },
      });
      await db.client.portfolioAutomationRuntime.deleteMany({
        where: { clinicId: { in: clinicIds } },
      });
      await db.client.portfolioCalendar.deleteMany({
        where: { clinicId: { in: clinicIds } },
      });
      await db.client.webhookEvent.deleteMany({
        where: { clinicId: { in: clinicIds } },
      });
      await db.client.auditLog.deleteMany({
        where: {
          OR: [
            { clinicId: { in: clinicIds } },
            { actorUserId: { in: userIds } },
          ],
        },
      });
      await db.client.conversation.deleteMany({
        where: { clinicId: { in: clinicIds } },
      });
      await db.client.clinic.deleteMany({ where: { id: { in: clinicIds } } });
    }
    if (userIds.length) {
      await db.client.user.deleteMany({ where: { id: { in: userIds } } });
    }
    await app.close();
    process.env.ENABLE_WORKERS = prevEnv.ENABLE_WORKERS;
    process.env.META_APP_SECRET = prevEnv.META_APP_SECRET;
    process.env.OPENROUTER_API_KEY = prevEnv.OPENROUTER_API_KEY;
    process.env.PORTFOLIO_ANALYZER_MODEL = prevEnv.PORTFOLIO_ANALYZER_MODEL;
    process.env.PORTFOLIO_VERIFIER_MODEL = prevEnv.PORTFOLIO_VERIFIER_MODEL;
    process.env.PORTFOLIO_LEAD_AI_MODEL = prevEnv.PORTFOLIO_LEAD_AI_MODEL;
    process.env.PORTFOLIO_LEAD_VERIFIER_MODEL =
      prevEnv.PORTFOLIO_LEAD_VERIFIER_MODEL;
    process.env.PORTFOLIO_AI_CONTACT_ATTEMPTS_PER_MINUTE =
      prevEnv.PORTFOLIO_AI_CONTACT_ATTEMPTS_PER_MINUTE;
  });

  async function seedV2Tenant(options?: {
    withAssistantFaq?: boolean;
    customerOnly?: boolean;
  }) {
    const uniq = randomUUID().replace(/-/g, '').slice(0, 10);
    const digits =
      `${String(Date.now())}${String(Math.floor(Math.random() * 900 + 100))}`.slice(
        0,
        15,
      );
    const phoneNumberId = `88${digits}`.slice(0, 15);
    const clinic = await db.client.clinic.create({
      data: {
        name: `Portfolio Studio ${uniq}`,
        slug: `portfolio-studio-${uniq}`,
        timezone: 'Asia/Kolkata',
        currency: 'INR',
        status: 'ACTIVE',
        entitlementMode: 'LEGACY_FULL_ACCESS',
        portfolioActivatedAt: new Date(),
        portfolioProfile: {
          create: {
            ownerName: 'Asha Mehta',
            category: 'AGENCY',
            description: 'Brand identity and web design studio.',
          },
        },
        portfolioAssistant: {
          create: {
            aiEnabled: true,
            leadAnalysisEnabled: true,
            responseTargetMinutes: 30,
            welcomeText: 'Hello from Portfolio Studio!',
            fallbackText: 'The owner will reply shortly.',
            businessInstructions: 'Answer concisely from published facts.',
            itemsJson: options?.withAssistantFaq
              ? [
                  {
                    id: '11111111-1111-4111-8111-111111111111',
                    question: 'Services',
                    answer: 'We design brand identities and websites.',
                    keywords: ['website', 'brand'],
                    enabled: true,
                    showInMenu: true,
                  },
                ]
              : [],
          },
        },
        portfolioAutomationRuntime: {
          create: {
            engineVersion: 2,
            phase: 'ACTIVE',
            revision: 1,
          },
        },
      },
    });
    clinicIds.push(clinic.id);

    const password = 'OwnerPassword123!';
    const passwordHash = await passwords.hash(password);
    const ownerEmail = `owner-${uniq}@example.test`;
    const ownerUser = await db.client.user.create({
      data: {
        email: ownerEmail,
        name: 'Asha Mehta',
        passwordHash,
        emailVerifiedAt: new Date(),
      },
    });
    userIds.push(ownerUser.id);
    await db.client.clinicUser.create({
      data: {
        clinicId: clinic.id,
        userId: ownerUser.id,
        role: 'OWNER',
        status: 'ACTIVE',
      },
    });

    const encryptedAccess = cipher.encrypt('meta-token-test');
    const encryptedVerify = cipher.encrypt(`verify_${uniq}`);
    const connection = await db.client.whatsAppConnection.create({
      data: {
        clinicId: clinic.id,
        provider: 'META',
        wabaId: `waba_${uniq}`,
        phoneNumberId,
        displayPhoneNumber: `+9198${digits.slice(-8)}`,
        accessTokenCiphertext: encryptedAccess.ciphertext,
        tokenKeyVersion: encryptedAccess.keyVersion,
        verifyTokenCiphertext: encryptedVerify.ciphertext,
        verifyTokenHash: cipher.hashLookup(`verify_${uniq}`),
        connectionStatus: 'CONNECTED',
        credentialsStatus: 'VALIDATED',
        assetsStatus: 'VALIDATED',
      },
    });

    let ownerToken: string | undefined;
    const headers: Record<string, string> = { 'X-Clinic-Id': clinic.id };
    if (!options?.customerOnly) {
      const loginRes = await request(app.getHttpServer() as Server)
        .post('/api/v1/auth/login')
        .send({ identifier: ownerEmail, password })
        .expect(200);
      const body = loginRes.body as { accessToken: string };
      ownerToken = body.accessToken;
      headers.Authorization = `Bearer ${ownerToken}`;
    }
    return {
      clinic,
      connection,
      phoneNumberId,
      ownerUser,
      ownerToken,
      headers,
    };
  }

  async function ingestCustomerMessage(
    clinicId: string,
    whatsappConnectionId: string,
    phoneNumberId: string,
    customerPhone: string,
    textBody: string,
    providerTimestamp = Math.floor(Date.now() / 1000),
    closeTurn = true,
  ) {
    const providerMessageId = `wamid.p2mem.${randomUUID()}`;
    const payload = {
      object: 'whatsapp_business_account',
      entry: [
        {
          id: `waba-${randomUUID()}`,
          changes: [
            {
              field: 'messages',
              value: {
                messaging_product: 'whatsapp',
                metadata: { phone_number_id: phoneNumberId },
                contacts: [
                  {
                    wa_id: customerPhone.replace('+', ''),
                    profile: { name: 'Lead' },
                  },
                ],
                messages: [
                  {
                    from: customerPhone.replace('+', ''),
                    id: providerMessageId,
                    timestamp: String(providerTimestamp),
                    type: 'text',
                    text: { body: textBody },
                  },
                ],
              },
            },
          ],
        },
      ],
    };
    const rawBody = JSON.stringify(payload);
    await request(app.getHttpServer() as Server)
      .post('/webhooks/whatsapp')
      .set('x-hub-signature-256', signMeta(rawBody, metaSecret))
      .set('content-type', 'application/json')
      .send(rawBody)
      .expect(200);

    const event = await db.client.webhookEvent.findFirstOrThrow({
      where: { clinicId },
      orderBy: [{ receivedAt: 'desc' }, { id: 'desc' }],
    });
    await webhookProcessor.process({
      clinicId,
      whatsappConnectionId,
      webhookEventId: event.id,
    });

    const admission = await db.client.portfolioTurnAdmission.findFirstOrThrow({
      where: {
        clinicId,
        message: { providerMessageId },
      },
      orderBy: [{ createdAt: 'desc' }],
    });
    const message = await db.client.message.findUniqueOrThrow({
      where: { id: admission.messageId },
    });
    const conversation = await db.client.conversation.findUniqueOrThrow({
      where: { id: message.conversationId },
    });
    const contactId = conversation.patientId;
    if (!contactId) throw new Error('Expected stable contact');
    // Explicit test-harness turn boundary. Preserve real trusted ingress times;
    // memory/erasure cases do not test the production quiet-window policy.
    if (closeTurn && admission.state === 'PENDING' && admission.turnId === null)
      await withTenantTransaction(db.client, clinicId, (tx) =>
        new DurableTurnStore(db.client).stageAdmittedGroupInTransaction(
          tx,
          { clinicId, contactId, conversationId: conversation.id },
          { quietMs: 0, maxWaitMs: 0, maxMessages: 15 },
        ),
      );
    return { message, conversation };
  }

  async function deliverLatestOutbound(
    clinicId: string,
    whatsappConnectionId: string,
    conversationId: string,
  ): Promise<{ deliveredTexts: string[] }> {
    const queued = await db.client.message.findMany({
      where: {
        clinicId,
        conversationId,
        direction: 'OUTBOUND',
        status: 'QUEUED',
      },
      orderBy: [{ createdAt: 'asc' }],
    });
    const deliveredTexts: string[] = [];
    for (const outbound of queued) {
      await outboundProcessor.process({
        clinicId,
        whatsappConnectionId,
        messageId: outbound.id,
      });
      const refreshed = await db.client.message.findUniqueOrThrow({
        where: { id: outbound.id },
      });
      if (refreshed.status === 'SENT' && refreshed.textBody) {
        deliveredTexts.push(refreshed.textBody);
      }
    }
    return { deliveredTexts };
  }

  function mockTurnRouter(
    sentPayloads: string[],
    handlers: {
      analyze: (req: ParsedTurnRequest) => unknown;
      compose?: (req: ParsedTurnRequest) => unknown;
      verify: (req: ParsedTurnRequest) => unknown;
    },
  ) {
    return vi.spyOn(globalThis, 'fetch').mockImplementation((url, init) => {
      const target = parseUrlTarget(url);
      const bodyText = parseBodyText(init);
      if (target.includes('graph.facebook.com')) {
        sentPayloads.push(bodyText);
        return Promise.resolve(
          new Response(
            JSON.stringify({ messages: [{ id: `wamid.out.${randomUUID()}` }] }),
            { status: 200, headers: { 'content-type': 'application/json' } },
          ),
        );
      }
      const req = parseTurnRequest(bodyText);
      if (req.schemaName === 'portfolio_turn_analysis') {
        return Promise.resolve(openRouterJson(handlers.analyze(req)));
      }
      if (req.schemaName === 'portfolio_turn_action_verification') {
        return Promise.resolve(
          openRouterJson({
            decisions: req.proposedActions.map(({ id }) => ({
              segmentId: id,
              authorized: true,
            })),
          }),
        );
      }
      if (req.schemaName === 'portfolio_turn_composition' && handlers.compose) {
        return Promise.resolve(openRouterJson(handlers.compose(req)));
      }
      return Promise.resolve(openRouterJson(handlers.verify(req)));
    });
  }

  it.each([
    'stale-future',
    'stale-normal',
    'fresh-future',
    'missing-receipt',
    'foreign-receipt',
  ] as const)(
    'uses trusted ingress chronology across field erasure (%s)',
    async (mode) => {
      const { clinic, connection, phoneNumberId } = await seedV2Tenant({
        customerOnly: true,
      });
      const customerPhone = '+919876540999';
      const patient = await db.client.patient.create({
        data: { clinicId: clinic.id, whatsappE164: customerPhone },
      });
      const network = vi
        .spyOn(globalThis, 'fetch')
        .mockRejectedValue(
          new Error('No external calls authorized in chronology tests'),
        );
      const fresh = mode === 'fresh-future';
      if (fresh || mode === 'missing-receipt' || mode === 'foreign-receipt')
        await eraseContactMemory(db.client, clinic.id, patient.id, 'OWNER', {
          field: 'businessName',
        });
      const sourceText =
        'My company is Orchid. Create an inquiry for my project.';
      const source = await ingestCustomerMessage(
        clinic.id,
        connection.id,
        phoneNumberId,
        customerPhone,
        sourceText,
        Math.floor(Date.now() / 1000) + (mode === 'stale-normal' ? -30 : 60),
      );
      if (mode === 'stale-future' || mode === 'stale-normal')
        await eraseContactMemory(db.client, clinic.id, patient.id, 'OWNER', {
          field: 'businessName',
        });
      if (mode === 'missing-receipt' || mode === 'foreign-receipt') {
        let providerId = `wamid.missing.${randomUUID()}`;
        if (mode === 'foreign-receipt') {
          const other = await seedV2Tenant({ customerOnly: true });
          const foreign = await ingestCustomerMessage(
            other.clinic.id,
            other.connection.id,
            other.phoneNumberId,
            customerPhone,
            'Unrelated contact source',
            Math.floor(Date.now() / 1000) + 60,
          );
          if (!foreign.message.providerMessageId)
            throw new Error('Expected foreign receipt');
          providerId = foreign.message.providerMessageId;
        }
        // Corrupt/legacy external references cannot borrow another tenant's
        // real receipt or fall back to a customer-controlled provider time.
        await db.client.message.update({
          where: { id: source.message.id },
          data: { providerMessageId: providerId },
        });
      }
      const scope = {
        clinicId: clinic.id,
        contactId: patient.id,
        conversationId: source.conversation.id,
      };
      const lease = await new DurableTurnStore(db.client).claim(
        scope,
        'privacy-chronology',
        60_000,
      );
      if (!lease) throw new Error('Expected source lease');
      const context = await new ContextBuilder(db.client).build(scope, lease);
      if (context.status !== 'READY')
        throw new Error('Expected scoped context');
      const projected = projectTurnModelContext(context);
      expect(context.inbound[0]?.rawText).toContain('Orchid');
      const proposal = {
        field: 'businessName',
        inquiryId: null,
        messageId: source.message.id,
        startUtf16: sourceText.indexOf('Orchid'),
        endUtf16: sourceText.indexOf('Orchid') + 'Orchid'.length,
        quote: 'Orchid',
      };
      const persist = () =>
        withTenantTransaction(db.client, clinic.id, (tx) =>
          persistVerifiedMemory(tx, scope, lease, context.revisions, proposal),
        );
      if (fresh) {
        await expect(persist()).resolves.toMatchObject({
          status: 'ACTIVE',
          field: 'businessName',
        });
        expect(projected.currentInputs[0]?.text).toContain('Orchid');
      } else {
        await expect
          .soft(persist())
          .rejects.toThrow('MEMORY_REDISCLOSURE_POLICY_REQUIRED');
        expect.soft(projected.currentInputs[0]?.text).not.toContain('Orchid');
        expect.soft(projected.spans[0]?.text).toBeNull();
      }
      expect
        .soft(
          await db.client.customerMemoryFact.count({
            where: { clinicId: clinic.id },
          }),
        )
        .toBe(fresh ? 1 : 0);
      const objectiveContext = await new ContextBuilder(db.client).build(
        scope,
        lease,
      );
      if (objectiveContext.status !== 'READY')
        throw new Error('Expected objective source');
      const objective = () =>
        new ObjectiveStore(db.client).apply(scope, lease, {
          automationRevision: objectiveContext.revisions.automationRevision,
          memoryEpoch: objectiveContext.revisions.memoryEpoch,
          memoryRevision: objectiveContext.revisions.memoryRevision,
          sourceSpanId: context.inbound[0]?.id,
          subject: 'Orchid project',
          choice: { kind: 'EXPLICIT_NEW' },
          cases: [],
        });
      if (fresh)
        await expect(objective()).resolves.toMatchObject({
          kind: 'CREATE',
        });
      else
        await expect
          .soft(objective())
          .rejects.toThrow('OBJECTIVE_MEMORY_REDACTION_REQUIRED');
      expect
        .soft(
          await db.client.portfolioInquiry.count({
            where: { clinicId: clinic.id },
          }),
        )
        .toBe(fresh ? 1 : 0);
      expect(network).not.toHaveBeenCalled();
      if (mode !== 'stale-future') return;
      const span = context.inbound[0];
      if (!span) throw new Error('Expected source span');
      await db.client.responseObligation.create({
        data: {
          ...scope,
          sourceTurnId: lease.turnId,
          sourceSpanId: span.id,
          sourceMessageId: source.message.id,
          startUtf16: span.startUtf16,
          endUtf16: span.endUtf16,
          kind: 'CUSTOMER_REQUEST',
          state: 'OPEN',
        },
      });
      await db.client.conversationTurn.update({
        where: { id: lease.turnId },
        data: {
          status: 'DEFERRED',
          terminalReason: 'CONTEXT_BLOCKED',
          leaseOwner: null,
          leaseClaimedAt: null,
          leaseExpiresAt: null,
        },
      });
      const freshHistory = await ingestCustomerMessage(
        clinic.id,
        connection.id,
        phoneNumberId,
        customerPhone,
        'Eligible fresh context',
        Math.floor(Date.now() / 1000) + 70,
      );
      const freshInput = await db.client.conversationTurnInput.findFirstOrThrow(
        { where: { clinicId: clinic.id, messageId: freshHistory.message.id } },
      );
      await db.client.conversationTurn.update({
        where: { id: freshInput.turnId },
        data: { status: 'DEFERRED', terminalReason: 'CONTEXT_BLOCKED' },
      });
      // Retained legacy/corrupt external rows with no trusted receipt must be
      // excluded before the recent-history limit, not crowd out visible data.
      await db.client.message.createMany({
        data: Array.from({ length: 16 }, (_, index) => ({
          clinicId: clinic.id,
          conversationId: scope.conversationId,
          direction: 'INBOUND' as const,
          senderType: 'PATIENT' as const,
          messageType: 'TEXT' as const,
          status: 'RECEIVED' as const,
          textBody: 'Untrusted retained payload',
          providerMessageId: `wamid.unproven.${randomUUID()}`,
          createdAt: new Date(
            source.message.createdAt.getTime() + 20_000 + index,
          ),
        })),
      });
      await ingestCustomerMessage(
        clinic.id,
        connection.id,
        phoneNumberId,
        customerPhone,
        'What company did I mention?',
        Math.floor(Date.now() / 1000) + 120,
      );
      const nextLease = await new DurableTurnStore(db.client).claim(
        scope,
        'privacy-history',
        60_000,
      );
      if (!nextLease) throw new Error('Expected follow-up lease');
      const after = await new ContextBuilder(db.client).build(scope, nextLease);
      if (after.status !== 'READY')
        throw new Error('Expected follow-up context');
      expect.soft(JSON.stringify(after.recentDialogue)).not.toContain('Orchid');
      expect
        .soft(
          after.recentDialogue.some(
            (message) => message.id === freshHistory.message.id,
          ),
        )
        .toBe(true);
      expect
        .soft(JSON.stringify(after.recentDialogue))
        .not.toContain('Untrusted retained payload');
      expect.soft(JSON.stringify(after.obligations)).not.toContain('Orchid');
      const history = await new ObjectiveHistorySearch(db.client).search(
        scope,
        nextLease,
        'Orchid',
      );
      expect.soft(JSON.stringify(history)).not.toContain('Orchid');
      expect(
        (
          await db.client.message.findUniqueOrThrow({
            where: { id: source.message.id },
          })
        ).textBody,
      ).toBe(sourceText);
    },
  );

  it.each([
    'recorded',
    'two-fields',
    'conflicting-fields',
    'erase-action',
    'inquiry',
    'owner-request',
    'erased-after-commit',
    'expired',
    'superseded',
    'rejected',
    'takeover',
  ] as const)(
    'recovers committed memory after a worker restart without replay (%s)',
    async (mode) => {
      const { clinic, connection, phoneNumberId } = await seedV2Tenant({
        customerOnly: true,
      });
      const sent: string[] = [];
      const calls: string[] = [];
      const router = mockTurnRouter(sent, {
        analyze() {
          throw new Error('Committed memory must not be reanalyzed');
        },
        compose(req) {
          calls.push('compose');
          const result = req.memoryActionResults[0];
          const span = req.spans[0];
          if (!result || !span)
            throw new Error('Expected actual committed memory evidence');
          for (const action of req.memoryActionResults) {
            expect(req.allowedEvidenceIds).toContain(action.evidenceId);
            expect(req.requiredEvidenceBySpan[span.id]).toContain(
              action.evidenceId,
            );
          }
          if (result.capability === 'RECORD_MEMORY')
            expect(result.valueText).toBe('Orchid');
          if (mode === 'two-fields')
            expect(
              req.memoryActionResults.map((item) => item.valueText),
            ).toEqual(['Orchid', 'Asha']);
          return {
            units: [
              {
                id: 'memory-recovery',
                spanIds: [span.id],
                evidenceIds: req.memoryActionResults.map(
                  (item) => item.evidenceId,
                ),
                text:
                  mode === 'two-fields'
                    ? 'Name and company recorded.'
                    : mode === 'owner-request'
                      ? 'Owner assistance requested.'
                      : mode === 'inquiry'
                        ? 'Inquiry recorded.'
                        : mode === 'erase-action'
                          ? 'Contact memory erased.'
                          : `Recorded company ${result.valueText ?? ''}.`,
              },
            ],
          };
        },
        verify() {
          calls.push('verify');
          return {
            replyAccepted: mode !== 'rejected',
            units: [{ id: 'memory-recovery', accepted: mode !== 'rejected' }],
          };
        },
      });
      const processor = app.get(PortfolioTurnProcessorService);
      const pause = vi
        .spyOn(processor, 'processNext')
        .mockResolvedValue(undefined);
      let inbound: Awaited<ReturnType<typeof ingestCustomerMessage>>;
      const text =
        mode === 'two-fields'
          ? 'My company is Orchid and my name is Asha.'
          : mode === 'conflicting-fields'
            ? 'My company is Orchid and my company is Lotus.'
            : mode === 'owner-request'
              ? 'Please ask the owner to help me.'
              : mode === 'inquiry'
                ? 'Create a separate inquiry about my project.'
                : mode === 'erase-action'
                  ? 'Forget my contact memory.'
                  : 'My company is Orchid.';
      try {
        inbound = await ingestCustomerMessage(
          clinic.id,
          connection.id,
          phoneNumberId,
          '+919876540123',
          text,
        );
        await grouping.reconcile();
      } finally {
        pause.mockRestore();
      }
      const contactId = inbound.conversation.patientId;
      if (!contactId) throw new Error('Expected stable contact');
      const scope = {
        clinicId: clinic.id,
        contactId,
        conversationId: inbound.conversation.id,
      };
      const store = new DurableTurnStore(db.client);
      await store.stage(scope, [inbound.message.id]);
      const lease = await store.claim(scope, 'memory-crash-worker', 60_000);
      if (!lease) throw new Error('Expected initial lease');
      const before = await new ContextBuilder(db.client).build(scope, lease);
      if (before.status !== 'READY') throw new Error('Expected ready source');
      const span = before.inbound[0];
      if (!span) throw new Error('Expected source span');
      const action =
        mode === 'owner-request'
          ? { capability: 'REQUEST_OWNER', input: {} }
          : mode === 'inquiry'
            ? {
                capability: 'CREATE_INQUIRY',
                input: { sourceSpanId: span.id, subject: 'Project discussion' },
              }
            : mode === 'erase-action'
              ? {
                  capability: 'ERASE_CONTACT_MEMORY',
                  input: { confirmationSpanId: span.id },
                }
              : {
                  capability: 'RECORD_MEMORY',
                  input: {
                    field: 'businessName',
                    sourceSpanId: span.id,
                    messageId: inbound.message.id,
                    startUtf16: text.indexOf('Orchid'),
                    endUtf16: text.indexOf('Orchid') + 'Orchid'.length,
                    quote: 'Orchid',
                  },
                };
      const segments: unknown[] = [
        {
          id: 'memory-source',
          spanIds: [span.id],
          topic: 'Customer memory request',
          kind: 'ACTION',
          evidenceRefs: ['business-profile'],
          action,
        },
      ];
      if (mode === 'two-fields' || mode === 'conflicting-fields') {
        const quote = mode === 'two-fields' ? 'Asha' : 'Lotus';
        segments.push({
          id: 'second-field',
          spanIds: [span.id],
          topic: 'Another customer memory field',
          kind: 'ACTION',
          evidenceRefs: ['business-profile'],
          action: {
            capability: 'RECORD_MEMORY',
            input: {
              field: mode === 'two-fields' ? 'customerName' : 'businessName',
              sourceSpanId: span.id,
              messageId: inbound.message.id,
              startUtf16: text.indexOf(quote),
              endUtf16: text.indexOf(quote) + quote.length,
              quote,
            },
          },
        });
      }
      const proposed = validateAnalysis(
        { segments },
        {
          spans: new Set(before.inbound.map(({ id }) => id)),
          currentSpans: new Set(before.inbound.map(({ id }) => id)),
          currentSourceRanges: new Map(
            before.inbound.map((item) => [item.id, item]),
          ),
          messages: new Set([inbound.message.id]),
          evidence: new Set(turnContextEvidence(before).keys()),
          meetingTypes: new Set(),
          meetings: new Set(),
          slots: new Set(),
          objectives: new Set(),
          memoryFacts: new Set(),
        },
      );
      if (mode === 'conflicting-fields') {
        expect(proposed.accepted).toHaveLength(0);
        expect(
          await db.client.customerMemoryFact.count({
            where: { clinicId: clinic.id },
          }),
        ).toBe(0);
        expect(router.mock.calls).toHaveLength(0);
        return;
      }
      expect(proposed.accepted).toHaveLength(mode === 'two-fields' ? 2 : 1);
      const plan = applyActionAuthorization(
        proposed,
        {
          decisions: proposed.accepted.map(({ id }) => ({
            segmentId: id,
            authorized: true,
          })),
        },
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
      const result = outcome?.memoryActionResults[0];
      if (!result) throw new Error('Expected actual committed result');
      expect(result.status).toBe(
        mode === 'owner-request'
          ? 'OWNER_NOTIFIED'
          : mode === 'inquiry'
            ? 'CREATED'
            : mode === 'erase-action'
              ? 'CONTACT_ERASED'
              : 'RECORDED',
      );
      const after = await new ContextBuilder(db.client).build(scope, lease);
      if (after.status !== 'READY')
        throw new Error('Expected post-action context');
      await expect(
        executeTurnMemoryAndObjectiveActions(
          db,
          undefined,
          scope,
          lease,
          plan,
          after.revisions,
        ),
      ).rejects.toThrow('TURN_ACTION_RECOVERY_REQUIRED');
      if (mode === 'two-fields') {
        expect(outcome.memoryActionResults).toHaveLength(2);
        expect(after.revisions.memoryRevision).toBe(2);
      }
      const factsBefore = await db.client.customerMemoryFact.count({
        where: { clinicId: clinic.id },
      });
      if (mode === 'erased-after-commit')
        await eraseContactMemory(db.client, clinic.id, contactId, 'OWNER');
      if (mode === 'expired')
        await db.client.customerMemoryFact.updateMany({
          where: { clinicId: clinic.id },
          data: { validUntil: new Date(Date.now() - 1000) },
        });
      if (mode === 'superseded')
        await db.client.customerMemoryFact.updateMany({
          where: { clinicId: clinic.id },
          data: { status: 'SUPERSEDED' },
        });
      if (mode === 'takeover')
        await db.client.conversation.update({
          where: { id: scope.conversationId },
          data: {
            mode: 'HUMAN',
            takenOverAt: new Date(),
            automationRevision: { increment: 1 },
          },
        });
      await db.client.conversationTurn.update({
        where: { id: lease.turnId },
        data: {
          leaseClaimedAt: new Date(Date.now() - 60_000),
          leaseExpiresAt: new Date(Date.now() - 1000),
        },
      });
      const countersBeforeRecovery = await db.client.patient.findUniqueOrThrow({
        where: { id: contactId },
        select: { memoryEpoch: true, memoryRevision: true },
      });
      const memoryBeforeRecovery = await db.client.customerMemoryFact.findMany({
        where: { clinicId: clinic.id, contactId },
        orderBy: { id: 'asc' },
      });
      const tombstonesBeforeRecovery =
        await db.client.customerMemoryTombstone.count({
          where: { clinicId: clinic.id, contactId },
        });
      const inquiriesBeforeRecovery = await db.client.portfolioInquiry.count({
        where: { clinicId: clinic.id, contactId },
      });
      const tasksBeforeRecovery = await db.client.portfolioTask.count({
        where: { clinicId: clinic.id },
      });
      if (mode === 'inquiry') expect(inquiriesBeforeRecovery).toBe(1);
      if (mode === 'owner-request') expect(tasksBeforeRecovery).toBe(1);
      if (mode === 'erase-action') {
        expect(tombstonesBeforeRecovery).toBe(1);
        expect(countersBeforeRecovery.memoryEpoch).toBe(1);
      }
      if (mode === 'takeover')
        await expect(processor.processNext(scope)).rejects.toThrow(
          'TURN_LANE_NOT_AVAILABLE',
        );
      else {
        await processor.processNext(scope);
        if (mode === 'owner-request')
          await expect(processor.processNext(scope)).rejects.toThrow(
            'TURN_LANE_NOT_AVAILABLE',
          );
        else await processor.processNext(scope);
      }
      const success =
        mode === 'two-fields' ||
        mode === 'recorded' ||
        mode === 'erase-action' ||
        mode === 'inquiry' ||
        mode === 'owner-request';
      expect(
        await db.client.portfolioInquiry.count({
          where: { clinicId: clinic.id, contactId },
        }),
      ).toBe(inquiriesBeforeRecovery);
      expect(
        await db.client.portfolioTask.count({ where: { clinicId: clinic.id } }),
      ).toBe(tasksBeforeRecovery + (!success && mode !== 'takeover' ? 1 : 0));
      if (!success && mode !== 'takeover') {
        expect(
          await db.client.portfolioTask.findUnique({
            where: { id: lease.turnId },
          }),
        ).toMatchObject({ clinicId: clinic.id });
      }
      expect(
        await db.client.patient.findUniqueOrThrow({
          where: { id: contactId },
          select: { memoryEpoch: true, memoryRevision: true },
        }),
      ).toEqual(countersBeforeRecovery);
      expect(
        await db.client.customerMemoryFact.findMany({
          where: { clinicId: clinic.id, contactId },
          orderBy: { id: 'asc' },
        }),
      ).toEqual(memoryBeforeRecovery);
      expect(
        await db.client.customerMemoryTombstone.count({
          where: { clinicId: clinic.id, contactId },
        }),
      ).toBe(tombstonesBeforeRecovery);
      expect(calls).toEqual(
        success || mode === 'rejected' ? ['compose', 'verify'] : [],
      );
      expect(
        router.mock.calls.filter(
          ([url]) => !parseUrlTarget(url).includes('graph.facebook.com'),
        ),
      ).toHaveLength(success || mode === 'rejected' ? 2 : 0);
      expect(
        await db.client.customerMemoryFact.count({
          where: { clinicId: clinic.id },
        }),
      ).toBe(factsBefore);
      expect(
        await db.client.portfolioMeeting.count({
          where: { clinicId: clinic.id },
        }),
      ).toBe(0);
      const envelope = await db.client.portfolioTurnEnvelope.findFirst({
        where: { turnId: lease.turnId },
      });
      if (success) {
        if (!envelope) throw new Error('Expected recovered envelope');
        const job = {
          clinicId: clinic.id,
          whatsappConnectionId: connection.id,
          messageId: envelope.messageId,
        };
        await outboundProcessor.process(job);
        await outboundProcessor.process(job);
        expect(sent).toHaveLength(1);
        expect(
          await db.client.message.findUniqueOrThrow({
            where: { id: envelope.messageId },
          }),
        ).toMatchObject({ status: 'SENT', outboundSendState: 'ACKNOWLEDGED' });
      } else {
        if (envelope) {
          const fallback = await db.client.message.findUniqueOrThrow({
            where: { id: envelope.messageId },
          });
          expect(fallback.textBody).toBe(defaultDeferredAcknowledgement);
        }
        expect(sent).toEqual([]);
      }
    },
  );

  it.each([
    'correction',
    'correction-superseded',
    'conflict',
    'conflict-superseded',
    'update-inquiry',
    'objective-memory',
    'objective-correction',
    'objective-erased',
    'objective-result-tamper',
  ] as const)(
    'recovers correction, conflict and objective memory after commit without replay (%s)',
    async (mode) => {
      const { clinic, connection, phoneNumberId } = await seedV2Tenant({
        customerOnly: true,
      });
      const phone = '+919876540123';
      const processor = app.get(PortfolioTurnProcessorService);
      const calls: string[] = [],
        sent: string[] = [];
      let targetInquiryId: string | undefined;
      const router = mockTurnRouter(sent, {
        analyze() {
          throw new Error('Committed memory must never be reanalyzed');
        },
        compose(req) {
          calls.push('compose');
          expect(req.memoryActionResults).toHaveLength(1);
          const result = req.memoryActionResults[0],
            span = req.spans[0];
          if (!result || !span)
            throw new Error('Expected real committed evidence');
          const objectiveScoped = [
            'update-inquiry',
            'objective-memory',
            'objective-correction',
          ].includes(mode);
          if (objectiveScoped) expect(result.inquiryId).toBe(targetInquiryId);
          let text: string;
          if (mode === 'conflict') {
            expect(result.status).toBe('MEMORY_CONFLICT');
            expect(result.valueText).toBeUndefined();
            text = 'Which company name should I keep?';
          } else if (mode === 'update-inquiry') {
            expect(result.status).toBe('UPDATED');
            text = 'Your existing inquiry has been updated.';
          } else {
            expect(result.valueText).toBe(
              mode === 'objective-memory'
                ? 'responsive site'
                : mode === 'objective-correction'
                  ? '500'
                  : 'Lotus',
            );
            text =
              mode === 'objective-memory'
                ? 'Recorded the project requirement responsive site.'
                : mode === 'objective-correction'
                  ? 'Corrected the project budget to 500.'
                  : 'Corrected the company to Lotus.';
          }
          return {
            units: [
              {
                id: 'memory-crash-result',
                spanIds: [span.id],
                evidenceIds: [result.evidenceId],
                text,
              },
            ],
          };
        },
        verify() {
          calls.push('verify');
          return {
            replyAccepted: true,
            units: [{ id: 'memory-crash-result', accepted: true }],
          };
        },
      });
      const pause = vi
        .spyOn(processor, 'processNext')
        .mockResolvedValue(undefined);
      const store = new DurableTurnStore(db.client);
      const stage = async (text: string) => {
        // Represent a later provider second after the preceding commit;
        // same-second/delayed-message rejection is tested separately.
        const source = await ingestCustomerMessage(
          clinic.id,
          connection.id,
          phoneNumberId,
          phone,
          text,
          Math.ceil(Date.now() / 1000),
        );
        const contactId = source.conversation.patientId;
        if (!contactId) throw new Error('Expected stable contact');
        const scope = {
          clinicId: clinic.id,
          contactId,
          conversationId: source.conversation.id,
        };
        await store.stage(scope, [source.message.id]);
        const lease = await store.claim(scope, 'memory-crash-fixture', 60_000);
        if (!lease) throw new Error('Expected current fixture lease');
        const before = await new ContextBuilder(db.client).build(scope, lease);
        if (before.status !== 'READY') throw new Error('Expected ready source');
        return { source, scope, lease, before };
      };
      const execute = async (
        frame: Awaited<ReturnType<typeof stage>>,
        segments: unknown[],
      ) => {
        const proposed = validateAnalysis(
          { segments },
          turnAnalysisReferences(frame.before),
        );
        expect(proposed.accepted).toHaveLength(segments.length);
        const reviewed = applyActionAuthorization(
          proposed,
          {
            decisions: proposed.accepted.map(({ id }) => ({
              segmentId: id,
              authorized: true,
            })),
          },
          frame.scope,
          frame.lease,
        );
        const outcome = await executeTurnMemoryAndObjectiveActions(
          db,
          undefined,
          frame.scope,
          frame.lease,
          reviewed,
          frame.before.revisions,
        );
        if (!outcome) throw new Error('Expected actual memory commit');
        return outcome;
      };
      let frame: Awaited<ReturnType<typeof stage>>;
      let result: Awaited<
        ReturnType<typeof execute>
      >['memoryActionResults'][number];
      let otherInquiryId: string;
      try {
        // Seed actual sourced mutations, intentionally without a reply. This is
        // a committed fixture state, never a fabricated delivery/completion.
        const seed = await stage(
          'Project Alpha budget is 400; Project Beta budget is 900; My company is Cedar.',
        );
        const [alphaSpan, betaSpan, companySpan] = seed.before.inbound;
        if (!alphaSpan || !betaSpan || !companySpan)
          throw new Error('Expected three seed sources');
        const record = (
          id: string,
          span: typeof alphaSpan,
          field: string,
          quote: string,
          objectiveSegmentRef?: string,
        ) => ({
          id,
          spanIds: [span.id],
          topic: 'Explicit customer fact',
          kind: 'ACTION',
          evidenceRefs: ['assistant-identity'],
          action: {
            capability: 'RECORD_MEMORY',
            input: {
              field,
              sourceSpanId: span.id,
              messageId: span.messageId,
              startUtf16: span.startUtf16 + span.rawText.indexOf(quote),
              endUtf16:
                span.startUtf16 + span.rawText.indexOf(quote) + quote.length,
              quote,
              ...(objectiveSegmentRef ? { objectiveSegmentRef } : {}),
            },
          },
        });
        const seedOutcome = await execute(seed, [
          {
            id: 'alpha',
            spanIds: [alphaSpan.id],
            topic: 'First explicit project',
            kind: 'ACTION',
            evidenceRefs: ['assistant-identity'],
            action: {
              capability: 'CREATE_INQUIRY',
              input: { sourceSpanId: alphaSpan.id, subject: 'Project Alpha' },
            },
          },
          {
            id: 'beta',
            spanIds: [betaSpan.id],
            topic: 'Second explicit project',
            kind: 'ACTION',
            evidenceRefs: ['assistant-identity'],
            action: {
              capability: 'CREATE_INQUIRY',
              input: { sourceSpanId: betaSpan.id, subject: 'Project Beta' },
            },
          },
          record('alpha-budget', alphaSpan, 'budget', '400', 'alpha'),
          record('beta-budget', betaSpan, 'budget', '900', 'beta'),
          record('company', companySpan, 'businessName', 'Cedar'),
        ]);
        expect(
          seedOutcome.memoryActionResults.map((item) => item.status).sort(),
        ).toEqual(
          ['CREATED', 'CREATED', 'RECORDED', 'RECORDED', 'RECORDED'].sort(),
        );
        targetInquiryId = seedOutcome.memoryActionResults.find(
          (item) => item.segmentId === 'alpha',
        )?.inquiryId;
        const betaId = seedOutcome.memoryActionResults.find(
          (item) => item.segmentId === 'beta',
        )?.inquiryId;
        if (!targetInquiryId || !betaId)
          throw new Error('Expected two real objectives');
        otherInquiryId = betaId;
        await db.client.conversationTurn.update({
          where: { id: seed.lease.turnId },
          data: {
            status: 'DEFERRED',
            terminalReason: 'ACTION_RECOVERY_REQUIRED',
            leaseOwner: null,
            leaseClaimedAt: null,
            leaseExpiresAt: null,
          },
        });
        const update =
          mode === 'update-inquiry' || mode === 'objective-result-tamper';
        const conflict = mode === 'conflict' || mode === 'conflict-superseded';
        const budget =
          mode === 'objective-correction' || mode === 'objective-erased';
        const text = update
          ? 'Add this revised requirement to Project Alpha.'
          : conflict
            ? 'My company is Orchid.'
            : mode === 'objective-memory'
              ? 'For Project Alpha remember the requirement responsive site.'
              : budget
                ? 'Correct Project Alpha budget to 500.'
                : 'Correct my company to Lotus.';
        frame = await stage(text);
        if (update) {
          const currentCase =
            await db.client.portfolioInquiry.findUniqueOrThrow({
              where: { id: targetInquiryId },
            });
          process.stdout.write(
            'AUDIT_MEMORY_OBJECTIVE_SOURCE_ORDER ' +
              JSON.stringify({
                sourceObservedAt: frame.source.message.createdAt.toISOString(),
                caseUpdatedAt: currentCase.updatedAt.toISOString(),
                sourcePrecedesCase:
                  frame.source.message.createdAt < currentCase.updatedAt,
              }) +
              '\n',
          );
          expect(
            frame.source.message.createdAt.getTime(),
          ).toBeGreaterThanOrEqual(currentCase.updatedAt.getTime());
        }
        const span = frame.before.inbound[0];
        if (!span) throw new Error('Expected main source');
        const prior = await db.client.customerMemoryFact.findFirstOrThrow({
          where: {
            clinicId: clinic.id,
            contactId: frame.scope.contactId,
            field: budget ? 'budget' : 'businessName',
            inquiryId: budget ? targetInquiryId : null,
            status: 'ACTIVE',
          },
        });
        const quote =
          mode === 'objective-memory'
            ? 'responsive site'
            : budget
              ? '500'
              : conflict
                ? 'Orchid'
                : 'Lotus';
        const sourceInput = {
          sourceSpanId: span.id,
          messageId: span.messageId,
          startUtf16: text.indexOf(quote),
          endUtf16: text.indexOf(quote) + quote.length,
          quote,
        };
        const action = update
          ? {
              capability: 'UPDATE_INQUIRY',
              input: { objectiveRef: targetInquiryId, sourceSpanId: span.id },
            }
          : mode === 'objective-memory'
            ? {
                capability: 'RECORD_MEMORY',
                input: {
                  ...sourceInput,
                  field: 'requirement',
                  inquiryRef: targetInquiryId,
                },
              }
            : conflict
              ? {
                  capability: 'RECORD_MEMORY',
                  input: { ...sourceInput, field: 'businessName' },
                }
              : {
                  capability: 'CORRECT_MEMORY',
                  input: { ...sourceInput, factRef: prior.id },
                };
        const outcome = await execute(frame, [
          {
            id: 'main-memory',
            spanIds: [span.id],
            topic: 'Current customer memory request',
            kind:
              action.capability === 'CORRECT_MEMORY' ? 'CORRECTION' : 'ACTION',
            evidenceRefs: ['assistant-identity'],
            action,
          },
        ]);
        const committed = outcome.memoryActionResults[0];
        if (!committed) throw new Error('Expected committed result');
        result = committed;
        expect(result.status).toBe(
          update
            ? 'UPDATED'
            : conflict
              ? 'MEMORY_CONFLICT'
              : mode === 'objective-memory'
                ? 'RECORDED'
                : 'CORRECTED',
        );
        if (update || mode === 'objective-memory' || budget)
          expect(result.inquiryId).toBe(targetInquiryId);
        if (
          mode === 'correction-superseded' ||
          mode === 'conflict-superseded'
        ) {
          if (!result.factId) throw new Error('Expected committed fact');
          await db.client.customerMemoryFact.update({
            where: { id: result.factId },
            data: { status: 'SUPERSEDED' },
          });
        }
        if (mode === 'objective-erased') {
          if (!result.factId) throw new Error('Expected objective fact');
          await eraseContactMemory(
            db.client,
            clinic.id,
            frame.scope.contactId,
            'OWNER',
            { factId: result.factId },
          );
        }
        if (mode === 'objective-result-tamper') {
          const turn = await db.client.conversationTurn.findUniqueOrThrow({
            where: { id: frame.lease.turnId },
          });
          if (
            !turn.segments ||
            typeof turn.segments !== 'object' ||
            Array.isArray(turn.segments)
          )
            throw new Error('Expected journal');
          await db.client.conversationTurn.update({
            where: { id: frame.lease.turnId },
            data: {
              segments: {
                ...turn.segments,
                memoryActionResults: [{ ...result, inquiryId: otherInquiryId }],
              },
            },
          });
        }
        await db.client.conversationTurn.update({
          where: { id: frame.lease.turnId },
          data: {
            leaseClaimedAt: new Date(Date.now() - 60_000),
            leaseExpiresAt: new Date(Date.now() - 1000),
          },
        });
      } finally {
        pause.mockRestore();
      }
      const snapshot = async () => ({
        facts: await db.client.customerMemoryFact.findMany({
          where: { clinicId: clinic.id },
          orderBy: { id: 'asc' },
        }),
        inquiries: await db.client.portfolioInquiry.findMany({
          where: { clinicId: clinic.id },
          orderBy: { id: 'asc' },
        }),
        evidence: await db.client.portfolioObjectiveEvidence.findMany({
          where: { clinicId: clinic.id },
          orderBy: { id: 'asc' },
        }),
        counters: await db.client.patient.findUniqueOrThrow({
          where: { id: frame.scope.contactId },
          select: { memoryEpoch: true, memoryRevision: true },
        }),
      });
      const beforeRecovery = await snapshot();
      const otherFact = beforeRecovery.facts.find(
        (fact) => fact.inquiryId === otherInquiryId && fact.field === 'budget',
      );
      expect(otherFact).toMatchObject({
        status: 'ACTIVE',
        value: { text: '900' },
      });
      expect(beforeRecovery.inquiries).toHaveLength(2);
      await processor.processNext(frame.scope);
      await processor.processNext(frame.scope);
      expect(await snapshot()).toEqual(beforeRecovery);
      expect(
        await db.client.portfolioMeeting.count({
          where: { clinicId: clinic.id },
        }),
      ).toBe(0);
      const success = ![
        'correction-superseded',
        'conflict-superseded',
        'objective-erased',
        'objective-result-tamper',
      ].includes(mode);
      expect(
        await db.client.portfolioTask.count({ where: { clinicId: clinic.id } }),
      ).toBe(success ? 0 : 1);
      if (!success) {
        expect(
          await db.client.portfolioTask.findUnique({
            where: { id: frame.lease.turnId },
          }),
        ).toMatchObject({ clinicId: clinic.id });
      }
      expect(calls).toEqual(success ? ['compose', 'verify'] : []);
      expect(
        router.mock.calls.filter(
          ([url]) => !parseUrlTarget(url).includes('graph.facebook.com'),
        ),
      ).toHaveLength(success ? 2 : 0);
      const envelope = await db.client.portfolioTurnEnvelope.findFirst({
        where: { clinicId: clinic.id, turnId: frame.lease.turnId },
      });
      if (!success) {
        if (envelope) {
          const fallback = await db.client.message.findUniqueOrThrow({
            where: { id: envelope.messageId },
          });
          expect(fallback.textBody).toBe(defaultDeferredAcknowledgement);
        }
        expect(sent).toHaveLength(0);
        expect(
          await db.client.responseObligation.count({
            where: {
              ...frame.scope,
              sourceTurnId: frame.lease.turnId,
              state: 'OPEN',
            },
          }),
        ).toBe(1);
        return;
      }
      if (!envelope) throw new Error('Expected recovered reply');
      const job = {
        clinicId: clinic.id,
        whatsappConnectionId: connection.id,
        messageId: envelope.messageId,
      };
      await outboundProcessor.process(job);
      await outboundProcessor.process(job);
      expect(sent).toHaveLength(1);
      const message = await db.client.message.findUniqueOrThrow({
        where: { id: envelope.messageId },
      });
      expect(message).toMatchObject({
        status: 'SENT',
        outboundSendState: 'ACKNOWLEDGED',
      });
      if (!message.providerMessageId)
        throw new Error('Expected actual provider acknowledgement');
      const rawReceipt = JSON.stringify({
        object: 'whatsapp_business_account',
        entry: [
          {
            changes: [
              {
                field: 'messages',
                value: {
                  metadata: { phone_number_id: phoneNumberId },
                  statuses: [
                    {
                      id: message.providerMessageId,
                      status: 'delivered',
                      timestamp: String(Math.ceil(Date.now() / 1000)),
                      recipient_id: phone.slice(1),
                    },
                  ],
                },
              },
            ],
          },
        ],
      });
      await request(app.getHttpServer() as Server)
        .post('/webhooks/whatsapp')
        .set('x-hub-signature-256', signMeta(rawReceipt, metaSecret))
        .set('content-type', 'application/json')
        .send(rawReceipt)
        .expect(200);
      const receipt = await db.client.webhookEvent.findFirstOrThrow({
        where: {
          clinicId: clinic.id,
          eventKey: { startsWith: `${message.providerMessageId}:` },
        },
      });
      await webhookProcessor.process({
        clinicId: clinic.id,
        whatsappConnectionId: connection.id,
        webhookEventId: receipt.id,
      });
      await webhookProcessor.process({
        clinicId: clinic.id,
        whatsappConnectionId: connection.id,
        webhookEventId: receipt.id,
      });
      expect(
        await db.client.message.findUniqueOrThrow({
          where: { id: message.id },
        }),
      ).toMatchObject({ status: 'DELIVERED' });
      expect(
        await db.client.responseObligation.findMany({
          where: { ...frame.scope, sourceTurnId: frame.lease.turnId },
        }),
      ).toEqual([
        expect.objectContaining({
          state: mode === 'conflict' ? 'OPEN' : 'RESOLVED',
        }),
      ]);
      expect(await snapshot()).toEqual(beforeRecovery);
    },
  );

  it('executes V2 CREATE_INQUIRY, RECORD_MEMORY (Indic/short names), CORRECT_MEMORY, ERASE_MEMORY (T050, T053, T054, T055), ERASE_CONTACT_MEMORY & REQUEST_OWNER E2E', async () => {
    const { clinic, connection, phoneNumberId } = await seedV2Tenant({
      withAssistantFaq: true,
    });
    const customerPhone = `+9198${String(Math.floor(10_000_000 + Math.random() * 89_000_000))}`;
    const sentPayloads: string[] = [];

    // Turn 1: CREATE_INQUIRY + RECORD_MEMORY (Indic name with combining marks T047 + company + budget linked via objectiveSegmentRef)
    const msg1Text =
      'My name is कविता\u200D\nMy company is Acme Studios\nMy budget is 45000 INR\nNeed website redesign';
    const ingested1 = await ingestCustomerMessage(
      clinic.id,
      connection.id,
      phoneNumberId,
      customerPhone,
      msg1Text,
    );
    const scope = {
      clinicId: clinic.id,
      conversationId: ingested1.conversation.id,
      contactId: ingested1.conversation.patientId,
    };

    const nameQuote = 'कविता\u200D';
    const companyQuote = 'Acme Studios';
    const budgetQuote = '45000 INR';
    mockTurnRouter(sentPayloads, {
      analyze: (req) => {
        const [s0, s1, s2, s3] = req.spans;
        if (!s0 || !s1 || !s2 || !s3) throw new Error('Expected 4 spans');
        return {
          analysis: {
            segments: [
              {
                id: 'seg-inq',
                spanIds: [s3.id],
                topic: 'Website redesign inquiry',
                kind: 'ACTION',
                evidenceRefs: [],
                action: {
                  capability: 'CREATE_INQUIRY',
                  input: {
                    sourceSpanId: s3.id,
                    subject: 'Website redesign project',
                  },
                },
              },
              {
                id: 'seg-name',
                spanIds: [s0.id],
                topic: 'Customer name',
                kind: 'ACTION',
                evidenceRefs: [],
                action: {
                  capability: 'RECORD_MEMORY',
                  input: {
                    field: 'customerName',
                    sourceSpanId: s0.id,
                    messageId: s0.messageId,
                    startUtf16: msg1Text.indexOf(nameQuote),
                    endUtf16: msg1Text.indexOf(nameQuote) + nameQuote.length,
                    quote: nameQuote,
                  },
                },
              },
              {
                id: 'seg-company',
                spanIds: [s1.id],
                topic: 'Company name',
                kind: 'ACTION',
                evidenceRefs: [],
                action: {
                  capability: 'RECORD_MEMORY',
                  input: {
                    field: 'businessName',
                    sourceSpanId: s1.id,
                    messageId: s1.messageId,
                    startUtf16: msg1Text.indexOf(companyQuote),
                    endUtf16:
                      msg1Text.indexOf(companyQuote) + companyQuote.length,
                    quote: companyQuote,
                  },
                },
              },
              {
                id: 'seg-budget',
                spanIds: [s2.id],
                topic: 'Budget',
                kind: 'ACTION',
                evidenceRefs: [],
                action: {
                  capability: 'RECORD_MEMORY',
                  input: {
                    field: 'budget',
                    objectiveSegmentRef: 'seg-inq',
                    sourceSpanId: s2.id,
                    messageId: s2.messageId,
                    startUtf16: msg1Text.indexOf(budgetQuote),
                    endUtf16:
                      msg1Text.indexOf(budgetQuote) + budgetQuote.length,
                    quote: budgetQuote,
                  },
                },
              },
            ],
          },
          units: [
            {
              id: 'u-draft',
              spanIds: req.spans.map((s) => s.id),
              evidenceIds: ['business-profile'],
              text: 'Noted.',
            },
          ],
        };
      },
      compose: (req) => ({
        units: [
          {
            id: 'u1',
            spanIds: req.spans.map((s) => s.id),
            evidenceIds: req.memoryActionResults.map((m) => m.evidenceId),
            text: `Thanks ${nameQuote}, noted ${companyQuote} with budget ${budgetQuote} for website redesign.`,
          },
        ],
      }),
      verify: () => ({
        replyAccepted: true,
        units: [{ id: 'u1', accepted: true }],
      }),
    });

    await grouping.reconcile();
    const delivery1 = await deliverLatestOutbound(
      clinic.id,
      connection.id,
      ingested1.conversation.id,
    );
    expect(delivery1.deliveredTexts[0]).toContain(companyQuote);

    const patientAfter1 = await db.client.patient.findUniqueOrThrow({
      where: { clinicId_id: { clinicId: clinic.id, id: scope.contactId } },
    });
    expect(patientAfter1.name).toBe(nameQuote);
    const inquiriesAfter1 = await db.client.portfolioInquiry.findMany({
      where: { clinicId: clinic.id, contactId: scope.contactId },
    });
    expect(inquiriesAfter1).toHaveLength(1);
    const createdInquiry = inquiriesAfter1[0];
    if (!createdInquiry) throw new Error('Expected created inquiry');
    expect(createdInquiry.subject).toBe('Website redesign project');

    const companyFact = await db.client.customerMemoryFact.findFirstOrThrow({
      where: {
        clinicId: clinic.id,
        contactId: scope.contactId,
        field: 'businessName',
        status: 'ACTIVE',
      },
    });
    const budgetFact = await db.client.customerMemoryFact.findFirstOrThrow({
      where: {
        clinicId: clinic.id,
        contactId: scope.contactId,
        field: 'budget',
        inquiryId: createdInquiry.id,
        status: 'ACTIVE',
      },
    });

    // Turn 2 (T050): Erase businessName via ERASE_MEMORY
    const msg2Text = 'Forget my company name';
    const ingested2 = await ingestCustomerMessage(
      clinic.id,
      connection.id,
      phoneNumberId,
      customerPhone,
      msg2Text,
    );
    mockTurnRouter(sentPayloads, {
      analyze: (req) => {
        const [s0] = req.spans;
        if (!s0) throw new Error('Expected 1 span');
        return {
          analysis: {
            segments: [
              {
                id: 'seg-erase',
                spanIds: [s0.id],
                topic: 'Erase company name',
                kind: 'ACTION',
                evidenceRefs: [],
                action: {
                  capability: 'ERASE_MEMORY',
                  input: {
                    factRef: companyFact.id,
                    confirmationSpanId: s0.id,
                  },
                },
              },
            ],
          },
          units: [
            {
              id: 'u-draft',
              spanIds: [s0.id],
              evidenceIds: ['business-profile'],
              text: 'Working on it.',
            },
          ],
        };
      },
      compose: (req) => ({
        units: [
          {
            id: 'u-erased',
            spanIds: req.spans.map((s) => s.id),
            evidenceIds: req.memoryActionResults.map((m) => m.evidenceId),
            text: 'Your company detail has been erased.',
          },
        ],
      }),
      verify: () => ({
        replyAccepted: true,
        units: [{ id: 'u-erased', accepted: true }],
      }),
    });
    await grouping.reconcile();
    const delivery2 = await deliverLatestOutbound(
      clinic.id,
      connection.id,
      ingested2.conversation.id,
    );
    expect(delivery2.deliveredTexts[0]).toContain('erased');

    const patientAfter2 = await db.client.patient.findUniqueOrThrow({
      where: { clinicId_id: { clinicId: clinic.id, id: scope.contactId } },
    });
    expect(patientAfter2.memoryEpoch).toBe(1);
    expect(patientAfter2.name).toBe(nameQuote);

    const retractedCompany =
      await db.client.customerMemoryFact.findUniqueOrThrow({
        where: { id: companyFact.id },
      });
    expect(retractedCompany.status).toBe('RETRACTED');
    expect(retractedCompany.value).toBeNull();
    const survivingBudget =
      await db.client.customerMemoryFact.findUniqueOrThrow({
        where: { id: budgetFact.id },
      });
    expect(survivingBudget.status).toBe('ACTIVE');
    expect(survivingBudget.memoryEpoch).toBe(1);

    // T053: Pre-watermark quote cannot be re-recorded for erased field
    await expect(
      db.client.$transaction((tx) =>
        persistVerifiedMemory(
          tx,
          scope,
          {
            turnId: randomUUID(),
            workerId: 'w',
            fence: 1n,
            expiresAt: new Date(Date.now() + 60_000),
          },
          {
            memoryEpoch: patientAfter2.memoryEpoch,
            memoryRevision: patientAfter2.memoryRevision,
          },
          {
            field: 'businessName',
            inquiryId: null,
            messageId: ingested1.message.id,
            startUtf16: msg1Text.indexOf(companyQuote),
            endUtf16: msg1Text.indexOf(companyQuote) + companyQuote.length,
            quote: companyQuote,
          },
        ),
      ),
    ).rejects.toThrow();

    // T054 + T055: Pre-watermark recentDialogue & historical search are excluded; NEW post-watermark message IS accepted!
    const msg3Text = 'My new company is Beta Labs';
    const ingested3 = await ingestCustomerMessage(
      clinic.id,
      connection.id,
      phoneNumberId,
      customerPhone,
      msg3Text,
    );
    await new DurableTurnStore(db.client).stageAdmittedGroupInTransaction(
      db.client,
      scope,
      { quietMs: 1000, maxWaitMs: 3000, maxMessages: 15 },
    );
    const lease3 = await db.client.conversationTurn.findFirstOrThrow({
      where: { ...scope, status: 'PENDING' },
      orderBy: [{ createdAt: 'desc' }],
    });
    const expires3 = new Date(Date.now() + 60_000);
    const claim3 = await db.client.conversationTurn.update({
      where: { id: lease3.id },
      data: {
        status: 'CLAIMED',
        leaseOwner: 'test-inspect',
        leaseClaimedAt: new Date(),
        leaseExpiresAt: expires3,
        leaseFence: { increment: 1 },
      },
    });
    const inspectLease3 = {
      turnId: claim3.id,
      workerId: 'test-inspect',
      fence: claim3.leaseFence,
      expiresAt: expires3,
    };
    const built3 = await new ContextBuilder(db.client).build(
      scope,
      inspectLease3,
    );
    expect(built3.status).toBe('READY');
    if (built3.status === 'READY') {
      expect(built3.tombstoneWatermark).toBeNull();
      expect(built3.rawSourceWatermark).toBeInstanceOf(Date);
      expect(built3.customerFacts.some((f) => f.field === 'businessName')).toBe(
        false,
      );
      expect(
        built3.recentDialogue.some((m) => m.text.includes(companyQuote)),
      ).toBe(false);
    }
    const hist3 = await new ObjectiveHistorySearch(db.client).search(
      scope,
      inspectLease3,
      companyQuote,
    );
    expect(hist3.status).toBe('READY');
    if (hist3.status === 'READY') {
      expect(hist3.matches.some((r) => r.text.includes(companyQuote))).toBe(
        false,
      );
    }
    await db.client.conversationTurn.update({
      where: { id: claim3.id },
      data: {
        status: 'PENDING',
        leaseOwner: null,
        leaseClaimedAt: null,
        leaseExpiresAt: null,
      },
    });

    // T055 + T048 + CORRECT_MEMORY
    const newCompany = 'Beta Labs';
    const shortName = 'अ';
    mockTurnRouter(sentPayloads, {
      analyze: (req) => {
        const [s0] = req.spans;
        if (!s0) throw new Error('Expected 1 span');
        return {
          analysis: {
            segments: [
              {
                id: 'seg-newco',
                spanIds: [s0.id],
                topic: 'New company name',
                kind: 'ACTION',
                evidenceRefs: [],
                action: {
                  capability: 'RECORD_MEMORY',
                  input: {
                    field: 'businessName',
                    sourceSpanId: s0.id,
                    messageId: s0.messageId,
                    startUtf16: msg3Text.indexOf(newCompany),
                    endUtf16: msg3Text.indexOf(newCompany) + newCompany.length,
                    quote: newCompany,
                  },
                },
              },
            ],
          },
          units: [
            {
              id: 'u-draft',
              spanIds: [s0.id],
              evidenceIds: ['business-profile'],
              text: 'Noted.',
            },
          ],
        };
      },
      compose: (req) => ({
        units: [
          {
            id: 'u-newco',
            spanIds: req.spans.map((s) => s.id),
            evidenceIds: req.memoryActionResults.map((m) => m.evidenceId),
            text: `Saved ${newCompany}.`,
          },
        ],
      }),
      verify: () => ({
        replyAccepted: true,
        units: [{ id: 'u-newco', accepted: true }],
      }),
    });
    await grouping.reconcile();
    const delivery3 = await deliverLatestOutbound(
      clinic.id,
      connection.id,
      ingested3.conversation.id,
    );
    expect(delivery3.deliveredTexts[0]).toContain(newCompany);

    // Turn 4: CORRECT_MEMORY customerName to single-char Indic 'अ' (T048) + REQUEST_OWNER
    const msg4Text = `Call me ${shortName}\nHave the owner call me`;
    const ingested4 = await ingestCustomerMessage(
      clinic.id,
      connection.id,
      phoneNumberId,
      customerPhone,
      msg4Text,
    );
    const activeNameFact = await db.client.customerMemoryFact.findFirstOrThrow({
      where: {
        clinicId: clinic.id,
        contactId: scope.contactId,
        field: 'customerName',
        status: 'ACTIVE',
      },
    });
    mockTurnRouter(sentPayloads, {
      analyze: (req) => {
        const [s0, s1] = req.spans;
        if (!s0 || !s1) throw new Error('Expected 2 spans');
        return {
          analysis: {
            segments: [
              {
                id: 'seg-cor-name',
                spanIds: [s0.id],
                topic: 'Correct name',
                kind: 'CORRECTION',
                evidenceRefs: [],
                action: {
                  capability: 'CORRECT_MEMORY',
                  input: {
                    factRef: activeNameFact.id,
                    sourceSpanId: s0.id,
                    messageId: s0.messageId,
                    startUtf16: msg4Text.indexOf(shortName),
                    endUtf16: msg4Text.indexOf(shortName) + shortName.length,
                    quote: shortName,
                  },
                },
              },
              {
                id: 'seg-owner',
                spanIds: [s1.id],
                topic: 'Owner callback requested',
                kind: 'ACTION',
                evidenceRefs: [],
                action: { capability: 'REQUEST_OWNER', input: {} },
              },
            ],
          },
          units: [
            {
              id: 'u-draft',
              spanIds: req.spans.map((s) => s.id),
              evidenceIds: ['business-profile'],
              text: 'Okay.',
            },
          ],
        };
      },
      compose: (req) => ({
        units: [
          {
            id: 'u-hand',
            spanIds: req.spans.map((s) => s.id),
            evidenceIds: req.memoryActionResults.map((m) => m.evidenceId),
            text: `Updated your name to ${shortName} and notified the owner to call you.`,
          },
        ],
      }),
      verify: () => ({
        replyAccepted: true,
        units: [{ id: 'u-hand', accepted: true }],
      }),
    });

    await grouping.reconcile();
    const delivery4 = await deliverLatestOutbound(
      clinic.id,
      connection.id,
      ingested4.conversation.id,
    );
    expect(delivery4.deliveredTexts[0]).toContain('notified the owner');

    const patientAfter4 = await db.client.patient.findUniqueOrThrow({
      where: { clinicId_id: { clinicId: clinic.id, id: scope.contactId } },
    });
    expect(patientAfter4.name).toBe(shortName);

    const convAfter4 = await db.client.conversation.findUniqueOrThrow({
      where: { id: ingested4.conversation.id },
    });
    expect(convAfter4.mode).toBe('HUMAN');
    expect(convAfter4.handoffReason).toBe('OWNER_REQUESTED');
    expect(convAfter4.takenOverAt).toBeNull();
    expect(
      await db.client.portfolioTask.count({
        where: { clinicId: clinic.id },
      }),
    ).toBeGreaterThanOrEqual(1);

    // Subsequent inbound message while HUMAN_PENDING does NOT invoke AI turn
    const aiBeforeCount = await db.client.portfolioAiReplyAttempt.count({
      where: { clinicId: clinic.id },
    });
    await ingestCustomerMessage(
      clinic.id,
      connection.id,
      phoneNumberId,
      customerPhone,
      'Are you there?',
    );
    await grouping.reconcile();
    const aiAfterCount = await db.client.portfolioAiReplyAttempt.count({
      where: { clinicId: clinic.id },
    });
    expect(aiAfterCount).toBe(aiBeforeCount);
  });

  it('prevents T051 lead analysis resurrection and T052 stale outbound delivery across concurrent erasure', async () => {
    const { clinic, connection, phoneNumberId } = await seedV2Tenant();
    const customerPhone = `+9198${String(Math.floor(10_000_000 + Math.random() * 89_000_000))}`;
    const ingested = await ingestCustomerMessage(
      clinic.id,
      connection.id,
      phoneNumberId,
      customerPhone,
      'Hi, my name is Priya at Zenith Corp and I need an audit.',
      undefined,
      false,
    );
    const contactId = ingested.conversation.patientId;
    await db.client.portfolioTurnAdmission.update({
      where: {
        clinicId_messageId: {
          clinicId: clinic.id,
          messageId: ingested.message.id,
        },
      },
      data: { state: 'BLOCKED', reason: 'TEST_SETUP' },
    });

    // T051: Erase contact memory mid-lead-analysis before persist runs
    let erasedDuringLead = false;
    let leadFetchCount = 0;
    vi.spyOn(globalThis, 'fetch').mockImplementation(async () => {
      leadFetchCount += 1;
      if (!erasedDuringLead) {
        erasedDuringLead = true;
        await eraseContactMemory(db.client, clinic.id, contactId, 'CUSTOMER');
      }
      if (leadFetchCount === 1) {
        return openRouterJson({
          customerName: 'Priya',
          purpose: 'Security audit at Zenith Corp',
          summary: 'Priya requested a security audit.',
          urgency: 'HIGH',
          nextAction: 'Schedule call',
          confidence: 0.9,
          evidenceMessageIds: [ingested.message.id],
        });
      }
      return openRouterJson({ supported: true });
    });

    await leadAi.reconcile(new Date(Date.now() + 60_000));
    const inquiriesAfterRace = await db.client.portfolioInquiry.findMany({
      where: { clinicId: clinic.id, contactId },
    });
    expect(inquiriesAfterRace).toHaveLength(0);

    // T052: Stage & commit a frozen reply before erasing contact memory, then attempt delivery
    const msg2Text = 'What timezone are you in?';
    const ingested2 = await ingestCustomerMessage(
      clinic.id,
      connection.id,
      phoneNumberId,
      customerPhone,
      msg2Text,
    );
    mockTurnRouter([], {
      analyze: (req) => {
        const [s0] = req.spans;
        if (!s0) throw new Error('Expected 1 span');
        return {
          analysis: {
            segments: [
              {
                id: 'seg-tz',
                spanIds: [s0.id],
                topic: 'Business timezone question',
                kind: 'QUESTION',
                evidenceRefs: ['business-profile'],
                action: { capability: 'NO_ACTION', input: {} },
              },
            ],
          },
          units: [
            {
              id: 'u-tz',
              spanIds: [s0.id],
              evidenceIds: ['business-profile'],
              text: 'We operate in Asia/Kolkata timezone.',
            },
          ],
        };
      },
      verify: () => ({
        replyAccepted: true,
        units: [{ id: 'u-tz', accepted: true }],
      }),
    });

    await grouping.reconcile();
    const queuedMsg = await db.client.message.findFirstOrThrow({
      where: {
        clinicId: clinic.id,
        conversationId: ingested2.conversation.id,
        direction: 'OUTBOUND',
        status: 'QUEUED',
      },
      orderBy: [{ createdAt: 'desc' }],
    });

    await eraseContactMemory(db.client, clinic.id, contactId, 'OWNER');

    await outboundProcessor.process({
      clinicId: clinic.id,
      whatsappConnectionId: connection.id,
      messageId: queuedMsg.id,
    });

    const blockedOutbound = await db.client.message.findUniqueOrThrow({
      where: { id: queuedMsg.id },
    });
    expect(blockedOutbound.status).toBe('FAILED');
  });

  it('enforces Owner Contact Memory HTTP auth, corrections, conflicts, and contact erasure', async () => {
    const tenantA = await seedV2Tenant();
    const tenantB = await seedV2Tenant();

    const staffPassword = 'StaffPassword123!';
    const staffEmail = `staff-${randomUUID().slice(0, 8)}@example.test`;
    const staffUser = await db.client.user.create({
      data: {
        email: staffEmail,
        name: 'Staff Viewer',
        passwordHash: await passwords.hash(staffPassword),
        emailVerifiedAt: new Date(),
      },
    });
    userIds.push(staffUser.id);
    await db.client.clinicUser.create({
      data: {
        clinicId: tenantA.clinic.id,
        userId: staffUser.id,
        role: 'RECEPTIONIST',
        status: 'ACTIVE',
      },
    });
    const staffLogin = await request(app.getHttpServer() as Server)
      .post('/api/v1/auth/login')
      .send({ identifier: staffEmail, password: staffPassword })
      .expect(200);
    const staffHeaders = {
      Authorization: `Bearer ${(staffLogin.body as { accessToken: string }).accessToken}`,
      'X-Clinic-Id': tenantA.clinic.id,
    };

    const patient = await db.client.patient.create({
      data: {
        clinicId: tenantA.clinic.id,
        name: 'Rohan Old',
        whatsappE164: `+9197${String(Math.floor(10_000_000 + Math.random() * 89_000_000))}`,
        memoryEpoch: 0,
        memoryRevision: 1,
      },
    });
    const conversation = await db.client.conversation.create({
      data: {
        clinicId: tenantA.clinic.id,
        patientId: patient.id,
        whatsappPhoneNumberId: tenantA.phoneNumberId,
        mode: 'BOT',
        botState: 'START',
      },
    });
    const turn = await db.client.conversationTurn.create({
      data: {
        clinicId: tenantA.clinic.id,
        conversationId: conversation.id,
        contactId: patient.id,
        status: 'COMPLETED',
      },
    });
    const inquiry = await db.client.portfolioInquiry.create({
      data: {
        clinicId: tenantA.clinic.id,
        contactId: patient.id,
        conversationId: conversation.id,
        customerPhone: patient.whatsappE164,
        customerName: 'Rohan Old',
        subject: 'Brand launch',
        aiSummary: 'Customer Rohan Old asked about brand launch.',
      },
    });
    const nameFact = await db.client.customerMemoryFact.create({
      data: {
        clinicId: tenantA.clinic.id,
        contactId: patient.id,
        inquiryId: null,
        conversationId: conversation.id,
        sourceTurnId: turn.id,
        field: 'customerName',
        value: { kind: 'CUSTOMER_STATED_TEXT', text: 'Rohan Old' },
        provenance: 'CUSTOMER_STATED',
        sourceSpans: [],
        observedAt: new Date(),
        revision: 1,
        memoryEpoch: 0,
        idempotencyKey: `owner-mem-${randomUUID()}`,
      },
    });

    await request(app.getHttpServer() as Server)
      .get(`/api/v1/business/current/contacts/${patient.id}/memory`)
      .set(staffHeaders)
      .expect(403);
    await request(app.getHttpServer() as Server)
      .get(`/api/v1/business/current/contacts/${patient.id}/memory`)
      .set(tenantB.headers)
      .expect(404);

    const listRes = await request(app.getHttpServer() as Server)
      .get(`/api/v1/business/current/contacts/${patient.id}/memory`)
      .set(tenantA.headers)
      .expect(200);
    expect((listRes.body as { facts: unknown[] }).facts).toHaveLength(1);

    await request(app.getHttpServer() as Server)
      .patch(
        `/api/v1/business/current/contacts/${patient.id}/memory/${nameFact.id}`,
      )
      .set(tenantA.headers)
      .send({ valueText: 'Rohan New', expectedRevision: 99 })
      .expect(409);

    const patchRes = await request(app.getHttpServer() as Server)
      .patch(
        `/api/v1/business/current/contacts/${patient.id}/memory/${nameFact.id}`,
      )
      .set(tenantA.headers)
      .send({ valueText: 'Rohan New', expectedRevision: 1 })
      .expect(200);
    expect((patchRes.body as { memoryRevision: number }).memoryRevision).toBe(
      2,
    );

    const updatedPatient = await db.client.patient.findUniqueOrThrow({
      where: { id: patient.id },
    });
    expect(updatedPatient.name).toBe('Rohan New');
    const updatedInquiry = await db.client.portfolioInquiry.findUniqueOrThrow({
      where: { id: inquiry.id },
    });
    expect(updatedInquiry.customerName).toBe('Rohan New');

    const delRes = await request(app.getHttpServer() as Server)
      .delete(`/api/v1/business/current/contacts/${patient.id}/memory`)
      .set(tenantA.headers)
      .send({ expectedEpoch: 0 })
      .expect(200);
    expect((delRes.body as { epoch: number }).epoch).toBe(1);

    const erasedPatient = await db.client.patient.findUniqueOrThrow({
      where: { id: patient.id },
    });
    expect(erasedPatient.name).toBeNull();
    expect(erasedPatient.memoryEpoch).toBe(1);

    const erasedInquiry = await db.client.portfolioInquiry.findUniqueOrThrow({
      where: { id: inquiry.id },
    });
    expect(erasedInquiry.customerName).toBeNull();
    expect(erasedInquiry.aiSummary).toBeNull();

    const auditCount = await db.client.auditLog.count({
      where: {
        clinicId: tenantA.clinic.id,
        action: {
          in: [
            'CUSTOMER_MEMORY_OWNER_CORRECTED',
            'CUSTOMER_MEMORY_OWNER_ERASED',
          ],
        },
      },
    });
    expect(auditCount).toBe(2);
  });
});
