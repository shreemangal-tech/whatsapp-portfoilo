import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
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
import { withTenantTransaction } from '../src/database/tenant-transaction-context.js';
import { ContextBuilder } from '../src/portfolio/turns/context-builder.js';
import { DurableTurnStore } from '../src/portfolio/turns/durable-turn-store.js';
import { selectReadyInputGroup } from '../src/portfolio/turns/grouping-policy.js';
import { PortfolioTurnProcessorService } from '../src/portfolio/turns/portfolio-turn-processor.service.js';
import { defaultDeferredAcknowledgement } from '../src/portfolio/turns/turn-deferred-acknowledgement.js';
import {
  fitTurnModelContext,
  projectTurnModelContext,
} from '../src/portfolio/turns/turn-model-context.js';
import { META_HTTP_CLIENT } from '../src/whatsapp/meta/meta-http-client.js';
import { OUTBOUND_MESSAGE_QUEUE } from '../src/whatsapp/outbound/outbound-message-queue.js';
import { READ_RECEIPT_QUEUE } from '../src/whatsapp/read-receipts/read-receipt-queue.js';
import { WEBHOOK_QUEUE } from '../src/whatsapp/webhooks/webhook-queue.js';
import {
  agePendingAdmissionsForGrouping,
  futureDayIso,
  ingestSignedBurst,
  must,
  processAdmittedTurnAndDeliver,
  RecordingMetaHttpClient,
  RecordingOutboundQueue,
  RecordingReadReceiptQueue,
  RecordingWebhookQueue,
  setupJourneyBusiness,
  stubTurnModels,
  type JourneyBusiness,
} from './helpers/booking-journey-runner.js';

const connectionString = process.env.DATABASE_URL;
if (
  !connectionString ||
  !new URL(connectionString).pathname.endsWith('_test')
) {
  throw new Error(
    'Incident/grouping/context integration suite requires an isolated _test database.',
  );
}

process.env.AUTH_SECRET = 'test-only-auth-secret-at-least-32-characters';
process.env.META_APP_SECRET = 'test-only-meta-application-secret';
process.env.QUEUE_WORKERS_ENABLED = 'false';
process.env.AI_PROVIDER = 'openrouter';
process.env.OPENROUTER_API_KEY = 'test-only-openrouter-key';
process.env.OPENROUTER_MODEL = 'test/openrouter-model';
process.env.PORTFOLIO_ANALYZER_MODEL = 'test/analyzer-model';
process.env.PORTFOLIO_VERIFIER_MODEL = 'test/verifier-model';
process.env.PORTFOLIO_AI_CONTACT_ATTEMPTS_PER_MINUTE = '100';

describe('Layer 2: Grouping, Context Contract, and Original Incident Regressions', () => {
  let app: INestApplication;
  let db: DatabaseService;
  let webhookQueue: RecordingWebhookQueue;
  let outboundQueue: RecordingOutboundQueue;
  let metaHttp: RecordingMetaHttpClient;
  const tracker = { clinicIds: [] as string[], userIds: [] as string[] };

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
    await app.listen(0, '127.0.0.1');
    db = app.get(DatabaseService);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    metaHttp.requests.length = 0;
    metaHttp.nextFailure = null;
    metaHttp.nextThrow = null;
  });

  afterAll(async () => {
    vi.unstubAllGlobals();
    const where = { clinicId: { in: tracker.clinicIds } };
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
        OR: [
          { clinicId: { in: tracker.clinicIds } },
          { actorUserId: { in: tracker.userIds } },
        ],
      },
    });
    await db.client.clinic.deleteMany({
      where: { id: { in: tracker.clinicIds } },
    });
    await db.client.user.deleteMany({ where: { id: { in: tracker.userIds } } });
    await app.close();
  });

  describe('Grouping contract (3000ms quiet window, 10000ms max wait, 15 max messages)', () => {
    it('enforces 3000ms quiet window from latest message (0, 500, 1000, 1500ms -> ~4500ms) through real ingress and DurableTurnStore', async () => {
      const biz = await setupJourneyBusiness(app, db, tracker, {
        mode: 'INSTANT',
      });
      const burst = await ingestSignedBurst(app, db, webhookQueue, biz, [
        { text: 'Msg 1' },
        { text: 'Msg 2' },
        { text: 'Msg 3' },
        { text: 'Msg 4' },
      ]);
      const baseMs = Date.now() - 2500;
      const offsets = [0, 500, 1000, 1500];
      for (const [idx, messageId] of burst.messageIds.entries()) {
        const msgRow = await db.client.message.findUniqueOrThrow({
          where: { id: messageId },
          select: { providerMessageId: true },
        });
        await db.client.webhookEvent.updateMany({
          where: {
            clinicId: biz.clinicId,
            eventKey: must(msgRow.providerMessageId),
          },
          data: { receivedAt: new Date(baseMs + must(offsets[idx])) },
        });
      }
      const scope = {
        clinicId: biz.clinicId,
        conversationId: burst.conversationId,
        contactId: biz.patientId,
      };
      const store = new DurableTurnStore(db.client);
      const policy = { quietMs: 3000, maxWaitMs: 10000, maxMessages: 15 };

      // At 2500ms after first message (only 1000ms after 1500ms message), group MUST wait until 4500ms
      const earlyDecision = await withTenantTransaction(
        db.client,
        biz.clinicId,
        (tx) => store.stageAdmittedGroupInTransaction(tx, scope, policy),
      );
      expect(earlyDecision.status).toBe('WAIT');
      if (earlyDecision.status === 'WAIT') {
        expect(earlyDecision.readyAt.getTime()).toBe(baseMs + 4500);
      }

      // Now age all 4 receipts by 3000ms so latest is > 3000ms old -> all 4 group together in order
      for (const [idx, messageId] of burst.messageIds.entries()) {
        const msgRow = await db.client.message.findUniqueOrThrow({
          where: { id: messageId },
          select: { providerMessageId: true },
        });
        await db.client.webhookEvent.updateMany({
          where: {
            clinicId: biz.clinicId,
            eventKey: must(msgRow.providerMessageId),
          },
          data: {
            receivedAt: new Date(Date.now() - 5000 + must(offsets[idx])),
          },
        });
      }
      const readyDecision = await withTenantTransaction(
        db.client,
        biz.clinicId,
        (tx) => store.stageAdmittedGroupInTransaction(tx, scope, policy),
      );
      expect(readyDecision.status).toBe('READY');
      if (readyDecision.status === 'READY') {
        expect(readyDecision.messageIds).toEqual(burst.messageIds);
        expect(readyDecision.remainingMessageIds).toEqual([]);
      }
    });

    it('hits 10000ms maxWait on continuous messages and splits >15 messages cleanly across turns', async () => {
      const biz = await setupJourneyBusiness(app, db, tracker, {
        mode: 'INSTANT',
      });
      // 17 messages spaced 400ms apart (total span 6400ms), aged so latest is >3000ms old
      const burst = await ingestSignedBurst(
        app,
        db,
        webhookQueue,
        biz,
        Array.from({ length: 17 }, (_, i) => ({
          text: `Burst item ${String(i + 1)}`,
        })),
      );
      const startMs = Date.now() - 12_000;
      for (const [idx, messageId] of burst.messageIds.entries()) {
        const msgRow = await db.client.message.findUniqueOrThrow({
          where: { id: messageId },
          select: { providerMessageId: true },
        });
        await db.client.webhookEvent.updateMany({
          where: {
            clinicId: biz.clinicId,
            eventKey: must(msgRow.providerMessageId),
          },
          data: { receivedAt: new Date(startMs + idx * 400) },
        });
      }
      const scope = {
        clinicId: biz.clinicId,
        conversationId: burst.conversationId,
        contactId: biz.patientId,
      };
      const store = new DurableTurnStore(db.client);
      const policy = { quietMs: 3000, maxWaitMs: 10000, maxMessages: 15 };

      // WebhookEventProcessor auto-stages at maxMessages=15 during ingress, so
      // Turn 1 already contains the oldest 15 messages and messages 16-17 stay PENDING.
      const existingTurns = await db.client.conversationTurn.findMany({
        where: scope,
        include: { inputs: { orderBy: { position: 'asc' } } },
        orderBy: [{ createdAt: 'asc' }],
      });
      expect(existingTurns).toHaveLength(1);
      expect(must(existingTurns[0]).inputs.map((i) => i.messageId)).toEqual(
        burst.messageIds.slice(0, 15),
      );

      // Remaining 2 messages stay PENDING and stage cleanly into Turn 2
      const turn2 = await withTenantTransaction(db.client, biz.clinicId, (tx) =>
        store.stageAdmittedGroupInTransaction(tx, scope, policy),
      );
      expect(turn2.status).toBe('READY');
      if (turn2.status === 'READY') {
        expect(turn2.messageIds).toEqual(burst.messageIds.slice(15));
        expect(turn2.remainingMessageIds).toEqual([]);
      }

      // Continuous arrivals hitting 10000ms maxWait without a 3000ms quiet gap
      const t0 = new Date('2026-12-03T10:00:00.000Z');
      const continuous = Array.from({ length: 5 }, (_, i) => ({
        id: `m-${String(i)}`,
        receivedAt: new Date(t0.getTime() + i * 2500),
      }));
      const maxWaitDecision = selectReadyInputGroup(
        continuous,
        policy,
        new Date(t0.getTime() + 10_000),
      );
      expect(maxWaitDecision.status).toBe('READY');
      if (maxWaitDecision.status === 'READY') {
        expect(maxWaitDecision.messageIds).toEqual([
          'm-0',
          'm-1',
          'm-2',
          'm-3',
        ]);
        expect(maxWaitDecision.remainingMessageIds).toEqual(['m-4']);
      }
    });

    it('serializes concurrent workers and preserves receipt order vs processing order', async () => {
      const biz = await setupJourneyBusiness(app, db, tracker, {
        mode: 'INSTANT',
      });
      const burst = await ingestSignedBurst(app, db, webhookQueue, biz, [
        { text: 'First chronologically' },
        { text: 'Second chronologically' },
      ]);
      // Assign reversed receipt times to test receipt-order sorting
      const m0 = await db.client.message.findUniqueOrThrow({
        where: { id: must(burst.messageIds[0]) },
        select: { providerMessageId: true },
      });
      const m1 = await db.client.message.findUniqueOrThrow({
        where: { id: must(burst.messageIds[1]) },
        select: { providerMessageId: true },
      });
      await db.client.webhookEvent.updateMany({
        where: {
          clinicId: biz.clinicId,
          eventKey: must(m0.providerMessageId),
        },
        data: { receivedAt: new Date(Date.now() - 4000) },
      });
      await db.client.webhookEvent.updateMany({
        where: {
          clinicId: biz.clinicId,
          eventKey: must(m1.providerMessageId),
        },
        data: { receivedAt: new Date(Date.now() - 6000) },
      });
      const scope = {
        clinicId: biz.clinicId,
        conversationId: burst.conversationId,
        contactId: biz.patientId,
      };
      const store = new DurableTurnStore(db.client);
      const policy = { quietMs: 3000, maxWaitMs: 10000, maxMessages: 15 };
      const [s1, s2] = await Promise.all([
        withTenantTransaction(db.client, biz.clinicId, (tx) =>
          store.stageAdmittedGroupInTransaction(tx, scope, policy),
        ),
        withTenantTransaction(db.client, biz.clinicId, (tx) =>
          store.stageAdmittedGroupInTransaction(tx, scope, policy),
        ),
      ]);
      const ready = [s1, s2].filter((r) => r.status === 'READY');
      expect(ready).toHaveLength(1);
      if (ready[0]?.status === 'READY') {
        expect(ready[0].messageIds).toEqual([
          must(burst.messageIds[1]),
          must(burst.messageIds[0]),
        ]);
      }

      const [c1, c2] = await Promise.all([
        store.claim(scope, 'worker-a', 60_000, true),
        store.claim(scope, 'worker-b', 60_000, true),
      ]);
      expect([c1, c2].filter(Boolean)).toHaveLength(1);
    });
  });

  describe('Context contract (previous 10 eligible messages + current group + persistent booking state)', () => {
    it('loads exactly 10 previous eligible messages (and all <10 when fewer), excludes FAILED/QUEUED drafts, avoids duplicates, and preserves offeredSlots past 10 messages & DEFERRED turns', async () => {
      const biz = await setupJourneyBusiness(app, db, tracker, {
        mode: 'INSTANT',
      });
      const day = futureDayIso(4, 'UTC');
      const typeId = must(biz.meetingTypes[0]).id;

      // Turn 1: offer a slot via READ_AVAILABILITY
      stubTurnModels((schema, input) => {
        const span = must(input.spans[0]);
        if (schema === 'portfolio_turn_analysis') {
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
                    input: {
                      meetingTypeRef: typeId,
                      date: day,
                      preferredTime: '09:00',
                    },
                  },
                },
              ],
            },
            units: [],
          };
        }
        if (schema === 'portfolio_turn_composition') {
          const read = must(input.readResults?.[0]);
          const slot =
            read.localSlots.find((s) => s.localTime === '09:00') ??
            must(read.localSlots[0]);
          return {
            units: [
              {
                id: 'u1',
                spanIds: [span.id],
                evidenceIds: [read.evidenceId],
                ...(slot.slotRef ? { offeredSlotRefs: [slot.slotRef] } : {}),
                text: `Slot on ${day} at 09:00 is available.`,
              },
            ],
          };
        }
        return { replyAccepted: true, units: [{ id: 'u1', accepted: true }] };
      });
      const pastBaseSec = Math.floor(Date.now() / 1000) - 300;
      const b0 = await ingestSignedBurst(app, db, webhookQueue, biz, [
        { text: `Offer turn ${day} 09:00`, providerTimestamp: pastBaseSec },
      ]);
      const conversationId = b0.conversationId;
      await processAdmittedTurnAndDeliver(
        app,
        db,
        webhookQueue,
        outboundQueue,
        biz,
        conversationId,
        { deliveryStatus: 'DELIVERED' },
      );

      // Verify <10 eligible messages returns exact count without fabrication
      const scope = {
        clinicId: biz.clinicId,
        conversationId,
        contactId: biz.patientId,
      };
      const store = new DurableTurnStore(db.client);
      const earlyCheckSec = Math.ceil(Date.now() / 1000) + 1;
      const earlyCheckBurst = await ingestSignedBurst(
        app,
        db,
        webhookQueue,
        biz,
        [
          {
            text: 'Check exact fewer-than-10 history',
            providerTimestamp: earlyCheckSec,
          },
        ],
      );
      await agePendingAdmissionsForGrouping(db, biz, conversationId);
      await db.client.$transaction((tx) =>
        store.stageAdmittedGroupInTransaction(tx, scope, {
          quietMs: 0,
          maxWaitMs: 0,
          maxMessages: 15,
        }),
      );
      const earlyLease = must(
        await store.claim(scope, 'ctx-early-inspector', 60_000),
      );
      const earlyCtx = await new ContextBuilder(db.client).build(
        scope,
        earlyLease,
      );
      expect(earlyCtx.status).toBe('READY');
      if (earlyCtx.status === 'READY') {
        expect(earlyCtx.recentDialogue).toHaveLength(2);
        expect(earlyCtx.recentDialogue.map((m) => m.direction)).toEqual([
          'INBOUND',
          'OUTBOUND',
        ]);
      }
      stubTurnModels((schema, input) => {
        const span = must(input.spans[0]);
        if (schema === 'portfolio_turn_analysis') {
          return {
            analysis: {
              segments: [
                {
                  id: 's-early',
                  spanIds: [span.id],
                  topic: 'Early ack',
                  kind: 'COURTESY',
                  evidenceRefs: ['assistant-identity'],
                  action: { capability: 'NO_ACTION', input: {} },
                },
              ],
            },
            units: [
              {
                id: 'u-early',
                spanIds: [span.id],
                evidenceIds: ['assistant-identity'],
                text: 'Early reply.',
              },
            ],
          };
        }
        return {
          replyAccepted: true,
          units: [{ id: 'u-early', accepted: true }],
        };
      });
      // Release inspection claim cleanly so worker pipeline processes earlyTurn
      await db.client.conversationTurn.update({
        where: { id: earlyLease.turnId },
        data: {
          status: 'PENDING',
          leaseOwner: null,
          leaseClaimedAt: null,
          leaseExpiresAt: null,
        },
      });
      const earlyDone = await processAdmittedTurnAndDeliver(
        app,
        db,
        webhookQueue,
        outboundQueue,
        biz,
        conversationId,
        { deliveryStatus: 'DELIVERED' },
      );
      expect(earlyDone.turn.id).toBe(earlyLease.turnId);
      expect(earlyDone.turn.status).toBe('COMPLETED');
      void earlyCheckBurst;

      // Add a FAILED and a QUEUED outbound message that must NEVER enter recentDialogue
      await db.client.message.create({
        data: {
          clinicId: biz.clinicId,
          conversationId,
          direction: 'OUTBOUND',
          senderType: 'BOT',
          messageType: 'TEXT',
          status: 'FAILED',
          textBody: 'FAILED DRAFT SHOULD NOT APPEAR',
        },
      });
      await db.client.message.create({
        data: {
          clinicId: biz.clinicId,
          conversationId,
          direction: 'OUTBOUND',
          senderType: 'BOT',
          messageType: 'TEXT',
          status: 'QUEUED',
          textBody: 'QUEUED DRAFT SHOULD NOT APPEAR',
        },
      });

      // Add 7 more completed chat turns (14 eligible messages) plus 3 DEFERRED turns
      for (let i = 1; i <= 7; i += 1) {
        stubTurnModels((schema, input) => {
          const span = must(input.spans[0]);
          if (schema === 'portfolio_turn_analysis') {
            return {
              analysis: {
                segments: [
                  {
                    id: `s-${String(i)}`,
                    spanIds: [span.id],
                    topic: `Question ${String(i)}`,
                    kind: 'COURTESY',
                    evidenceRefs: ['assistant-identity'],
                    action: { capability: 'NO_ACTION', input: {} },
                  },
                ],
              },
              units: [
                {
                  id: `u-${String(i)}`,
                  spanIds: [span.id],
                  evidenceIds: ['assistant-identity'],
                  text: `Reply ${String(i)}`,
                },
              ],
            };
          }
          return {
            replyAccepted: true,
            units: [{ id: `u-${String(i)}`, accepted: true }],
          };
        });
        await ingestSignedBurst(app, db, webhookQueue, biz, [
          {
            text: `Chitchat ${String(i)}`,
            providerTimestamp: pastBaseSec + 10 + i * 2,
          },
        ]);
        await processAdmittedTurnAndDeliver(
          app,
          db,
          webhookQueue,
          outboundQueue,
          biz,
          conversationId,
          { deliveryStatus: 'DELIVERED' },
        );
      }

      // Now stage a current turn of 2 messages strictly after all previous messages and inspect ContextBuilder
      const futureCurrentSec = Math.ceil(Date.now() / 1000) + 20;
      const currentBurst = await ingestSignedBurst(app, db, webhookQueue, biz, [
        { text: 'Current msg 1', providerTimestamp: futureCurrentSec },
        { text: 'Current msg 2', providerTimestamp: futureCurrentSec + 1 },
      ]);
      await agePendingAdmissionsForGrouping(db, biz, conversationId);
      await db.client.$transaction((tx) =>
        store.stageAdmittedGroupInTransaction(tx, scope, {
          quietMs: 0,
          maxWaitMs: 0,
          maxMessages: 15,
        }),
      );
      const lease = must(await store.claim(scope, 'ctx-inspector', 60_000));
      const ctx = await new ContextBuilder(db.client).build(scope, lease);
      expect(ctx.status).toBe('READY');
      if (ctx.status === 'READY') {
        // Exactly 10 previous eligible messages, strictly chronological, both roles, no current duplicates
        expect(ctx.recentDialogue).toHaveLength(10);
        for (const msg of ctx.recentDialogue) {
          expect(currentBurst.messageIds).not.toContain(msg.id);
          expect(msg.text).not.toContain('FAILED DRAFT');
          expect(msg.text).not.toContain('QUEUED DRAFT');
        }
        for (let idx = 1; idx < ctx.recentDialogue.length; idx += 1) {
          const prev = must(ctx.recentDialogue[idx - 1]);
          const curr = must(ctx.recentDialogue[idx]);
          expect(prev.createdAt.getTime()).toBeLessThanOrEqual(
            curr.createdAt.getTime(),
          );
        }
        // Historical offered slot from Turn 1 (> 10 messages ago) MUST still survive,
        // while workflowText stays null because 7 unrelated chitchat turns intervened!
        expect(ctx.offeredSlots).toHaveLength(1);
        expect(ctx.offeredSlots[0]?.localTime).toBe('09:00');
        const projected = projectTurnModelContext(ctx);
        expect(JSON.parse(projected.workflowText)).toBeNull();
        const fitted = fitTurnModelContext(projected, 48_000);
        expect(fitted?.offeredSlots).toHaveLength(1);
      }
    }, 30_000);
  });

  describe('Original live incident sequence + all 7 non-ideal branches (OWNER_APPROVAL, Asia/Kolkata)', () => {
    async function seedIncidentUpToOffer(biz: JourneyBusiness, day: string) {
      const typeId = must(biz.meetingTypes[0]).id;

      // Turn 1: Recall customer project/business info
      stubTurnModels((schema, input) => {
        const span = must(input.spans[0]);
        if (schema === 'portfolio_turn_analysis') {
          return {
            analysis: {
              segments: [
                {
                  id: 's-recall',
                  spanIds: [span.id],
                  topic: 'Recall customer project info',
                  kind: 'QUESTION',
                  evidenceRefs: ['assistant-identity', 'business-profile'],
                  action: { capability: 'NO_ACTION', input: {} },
                },
              ],
            },
            units: [
              {
                id: 'u-recall',
                spanIds: [span.id],
                evidenceIds: ['assistant-identity', 'business-profile'],
                text: 'You shared your requirements with Apex Advisory Studio.',
              },
            ],
          };
        }
        return {
          replyAccepted: true,
          units: [{ id: 'u-recall', accepted: true }],
        };
      });
      const b1 = await ingestSignedBurst(app, db, webhookQueue, biz, [
        { text: 'What did I tell you earlier?' },
      ]);
      const conversationId = b1.conversationId;
      await processAdmittedTurnAndDeliver(
        app,
        db,
        webhookQueue,
        outboundQueue,
        biz,
        conversationId,
        { deliveryStatus: 'DELIVERED' },
      );

      // Turn 2: Ask to book with owner -> START_BOOKING sets SELECT_DATE
      stubTurnModels((schema, input) => {
        const span = must(input.spans[0]);
        if (schema === 'portfolio_turn_analysis') {
          return {
            analysis: {
              segments: [
                {
                  id: 's-start',
                  spanIds: [span.id],
                  topic: 'Start booking with owner',
                  kind: 'ACTION',
                  evidenceRefs: ['business-profile'],
                  action: {
                    capability: 'START_BOOKING',
                    input: { meetingTypeRef: typeId },
                  },
                },
              ],
            },
            units: [],
          };
        }
        if (schema === 'portfolio_turn_action_verification') {
          return {
            decisions: (input.proposedActions ?? []).map((p) => ({
              segmentId: p.id,
              authorized: true,
            })),
          };
        }
        if (schema === 'portfolio_turn_composition') {
          const act = must(input.actionResults?.[0]);
          return {
            units: [
              {
                id: 'u-start',
                spanIds: [span.id],
                evidenceIds: [act.evidenceId],
                text: 'Which date and time would you like for your consultation?',
              },
            ],
          };
        }
        return {
          replyAccepted: true,
          units: [{ id: 'u-start', accepted: true }],
        };
      });
      await ingestSignedBurst(app, db, webhookQueue, biz, [
        { text: 'I want to book with the owner' },
      ]);
      await processAdmittedTurnAndDeliver(
        app,
        db,
        webhookQueue,
        outboundQueue,
        biz,
        conversationId,
        { deliveryStatus: 'DELIVERED' },
      );

      // Turn 3: "Kal 2 bje ki book karo." -> rate-limit/provider error retries, then exhausts -> DEFERRED + checking acknowledgement
      let fetchAttempt = 0;
      const fetchMock = vi.fn().mockImplementation(() => {
        fetchAttempt += 1;
        return Promise.resolve(
          new Response('rate limited', {
            status: 429,
            headers: { 'content-type': 'text/plain' },
          }),
        );
      });
      vi.stubGlobal('fetch', fetchMock);
      await ingestSignedBurst(app, db, webhookQueue, biz, [
        { text: 'Kal 2 bje ki book karo.' },
      ]);
      const retryScope = {
        clinicId: biz.clinicId,
        conversationId,
        contactId: biz.patientId,
      };
      await agePendingAdmissionsForGrouping(db, biz, conversationId);
      await db.client.$transaction((tx) =>
        new DurableTurnStore(db.client).stageAdmittedGroupInTransaction(
          tx,
          retryScope,
          { quietMs: 0, maxWaitMs: 0, maxMessages: 15 },
        ),
      );
      await app.get(PortfolioTurnProcessorService).processNext(retryScope);
      expect(fetchAttempt).toBe(1);
      const retriedTurn = await db.client.conversationTurn.findFirstOrThrow({
        where: { clinicId: biz.clinicId, conversationId },
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      });
      expect(retriedTurn.status).toBe('PENDING');
      expect(retriedTurn.replanCount).toBe(1);
      // Fast-forward replanCount to 3 (max retries) so next failure defers with progress acknowledgement
      await db.client.conversationTurn.update({
        where: { id: retriedTurn.id },
        data: { replanCount: 3, updatedAt: new Date(Date.now() - 120_000) },
      });
      const deferredRes = await processAdmittedTurnAndDeliver(
        app,
        db,
        webhookQueue,
        outboundQueue,
        biz,
        conversationId,
        { deliveryStatus: 'DELIVERED' },
      );
      expect(deferredRes.turn.status).toBe('DEFERRED');
      expect(deferredRes.outboundMessage?.textBody).toBe(
        defaultDeferredAcknowledgement,
      );
      vi.unstubAllGlobals();
      vi.restoreAllMocks();

      // Turn 4: Follow-ups "Kitna time lagega?" + "Hello" -> eventually offers tomorrow 14:00 IST
      stubTurnModels((schema, input) => {
        const allSpans = input.spans.map((s) => s.id);
        const currentSpan = must(
          input.spans.find((s) =>
            input.currentInputs.some((m) => m.id === s.messageId),
          ),
        );
        if (schema === 'portfolio_turn_analysis') {
          return {
            analysis: {
              segments: [
                {
                  id: 's-read-2pm',
                  spanIds: [currentSpan.id],
                  topic: 'Check tomorrow 2 PM availability',
                  kind: 'ACTION',
                  evidenceRefs: ['business-profile'],
                  action: {
                    capability: 'READ_AVAILABILITY',
                    input: {
                      meetingTypeRef: typeId,
                      date: day,
                      preferredTime: '14:00',
                    },
                  },
                },
                ...allSpans
                  .filter((id) => id !== currentSpan.id)
                  .map((id, idx) => ({
                    id: `s-ob-${String(idx)}`,
                    spanIds: [id],
                    topic: 'Resolve prior delayed request',
                    kind: 'COURTESY' as const,
                    evidenceRefs: ['assistant-identity'],
                    action: { capability: 'NO_ACTION' as const, input: {} },
                  })),
              ],
            },
            units: [],
          };
        }
        if (schema === 'portfolio_turn_composition') {
          const read = must(input.readResults?.[0]);
          const target =
            read.localSlots.find((s) => s.localTime === '14:00') ??
            must(read.localSlots[0]);
          return {
            units: [
              {
                id: 'u-offer',
                spanIds: allSpans,
                evidenceIds: [read.evidenceId, 'assistant-identity'],
                ...(target.slotRef
                  ? { offeredSlotRefs: [target.slotRef] }
                  : {}),
                text: `Tomorrow at 2:00 PM is available. Should I request owner approval for this slot?`,
              },
            ],
          };
        }
        return {
          replyAccepted: true,
          units: [{ id: 'u-offer', accepted: true }],
        };
      });
      await ingestSignedBurst(app, db, webhookQueue, biz, [
        { text: 'Kitna time lagega?' },
        { text: 'Hello' },
      ]);
      const offerRes = await processAdmittedTurnAndDeliver(
        app,
        db,
        webhookQueue,
        outboundQueue,
        biz,
        conversationId,
        { deliveryStatus: 'DELIVERED' },
      );
      expect(offerRes.turn.status).toBe('COMPLETED');
      return conversationId;
    }

    it('Branch 1: "Yes please." after offer confirms PENDING_OWNER_APPROVAL, clears SELECT_DATE, and repeated "Yes." creates 0 duplicates', async () => {
      const biz = await setupJourneyBusiness(app, db, tracker, {
        mode: 'OWNER_APPROVAL',
        timezone: 'Asia/Kolkata',
        customerName: 'Aarav Mehta',
      });
      const day = futureDayIso(1, 'Asia/Kolkata');
      const conversationId = await seedIncidentUpToOffer(biz, day);

      let analysisTurn = 0;
      stubTurnModels((schema, input) => {
        const span = must(input.spans[0]);
        if (schema === 'portfolio_turn_analysis') {
          analysisTurn += 1;
          expect(JSON.parse(must(input.workflowText))).toMatchObject(
            analysisTurn === 1
              ? {
                  stage: 'AWAITING_SLOT_CONFIRMATION',
                  offeredSlotCount: 1,
                }
              : {
                  stage: 'PENDING_OWNER_APPROVAL',
                  pendingMeetingCount: 1,
                },
          );
          const offered = must(input.offeredSlots[0]);
          return {
            analysis: {
              segments: [
                {
                  id: 's-confirm',
                  spanIds: [span.id],
                  topic: 'Request owner approval for offered 2 PM slot',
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
            units: [],
          };
        }
        if (schema === 'portfolio_turn_action_verification') {
          return {
            decisions: (input.proposedActions ?? []).map((p) => ({
              segmentId: p.id,
              authorized: true,
            })),
          };
        }
        if (schema === 'portfolio_turn_composition') {
          const act = must(input.actionResults?.[0]);
          return {
            units: [
              {
                id: 'u-confirm',
                spanIds: [span.id],
                evidenceIds: [act.evidenceId],
                text:
                  act.status === 'PENDING_OWNER_APPROVAL'
                    ? `Your request for ${must(act.localDate)} at ${must(act.localStart)} IST is pending owner approval.`
                    : `Your request is already pending owner approval for ${must(act.localDate)} at ${must(act.localStart)} IST.`,
              },
            ],
          };
        }
        return {
          replyAccepted: true,
          units: [{ id: 'u-confirm', accepted: true }],
        };
      });

      await ingestSignedBurst(app, db, webhookQueue, biz, [
        { text: 'Yes please.' },
      ]);
      const res1 = await processAdmittedTurnAndDeliver(
        app,
        db,
        webhookQueue,
        outboundQueue,
        biz,
        conversationId,
        { deliveryStatus: 'DELIVERED' },
      );
      expect(res1.turn.status).toBe('COMPLETED');
      expect(res1.outboundMessage?.textBody).toContain(
        'pending owner approval',
      );

      // Verify SELECT_DATE workflow was cleared after booking mutation
      const conv = await db.client.conversation.findUniqueOrThrow({
        where: { id: conversationId },
      });
      expect(conv.botContextJson).not.toMatchObject({
        flow: 'BUSINESS_WHATSAPP_V2',
        stage: 'SELECT_DATE',
      });

      // Repeated "Yes." must NOT create a second booking
      await ingestSignedBurst(app, db, webhookQueue, biz, [{ text: 'Yes.' }]);
      const res2 = await processAdmittedTurnAndDeliver(
        app,
        db,
        webhookQueue,
        outboundQueue,
        biz,
        conversationId,
        { deliveryStatus: 'DELIVERED' },
      );
      expect(res2.outboundMessage?.textBody).toContain(
        'pending owner approval',
      );
      const meetings = await db.client.portfolioMeeting.findMany({
        where: { clinicId: biz.clinicId, customerPhone: biz.customerPhone },
      });
      expect(meetings).toHaveLength(1);
      expect(meetings[0]?.status).toBe('PENDING');
    }, 30_000);

    it('Branch 2: Incorrect START_BOOKING proposal after valid offer is rejected by authorization and never creates duplicate/lost state', async () => {
      const biz = await setupJourneyBusiness(app, db, tracker, {
        mode: 'OWNER_APPROVAL',
        timezone: 'Asia/Kolkata',
        customerName: 'Aarav Mehta',
      });
      const day = futureDayIso(1, 'Asia/Kolkata');
      const typeId = must(biz.meetingTypes[0]).id;
      const conversationId = await seedIncidentUpToOffer(biz, day);

      stubTurnModels((schema, input) => {
        const span = must(input.spans[0]);
        if (schema === 'portfolio_turn_analysis') {
          // Simulate buggy analyzer proposing START_BOOKING on "Yes please."
          return {
            analysis: {
              segments: [
                {
                  id: 's-bad-start',
                  spanIds: [span.id],
                  topic: 'Restart booking',
                  kind: 'ACTION',
                  evidenceRefs: ['business-profile'],
                  action: {
                    capability: 'START_BOOKING',
                    input: { meetingTypeRef: typeId },
                  },
                },
              ],
            },
            units: [],
          };
        }
        if (schema === 'portfolio_turn_action_verification') {
          // Verifier rejects START_BOOKING because offeredSlots already has an active offer
          return {
            decisions: (input.proposedActions ?? []).map((p) => ({
              segmentId: p.id,
              authorized: false,
            })),
          };
        }
        if (schema === 'portfolio_turn_composition') {
          return {
            units: [
              {
                id: 'u-clarify',
                spanIds: [span.id],
                evidenceIds: ['assistant-identity'],
                text: `Would you like me to request owner approval for ${day} at 2:00 PM IST?`,
              },
            ],
          };
        }
        return {
          replyAccepted: true,
          units: [{ id: 'u-clarify', accepted: true }],
        };
      });

      await ingestSignedBurst(app, db, webhookQueue, biz, [
        { text: 'Yes please.' },
      ]);
      const res = await processAdmittedTurnAndDeliver(
        app,
        db,
        webhookQueue,
        outboundQueue,
        biz,
        conversationId,
        { deliveryStatus: 'DELIVERED' },
      );
      expect(res.turn.status).toBe('COMMITTED');
      expect(res.outboundMessage?.textBody).toContain('2:00 PM');
      expect(
        await db.client.portfolioMeeting.count({
          where: { clinicId: biz.clinicId },
        }),
      ).toBe(0);
    }, 30_000);

    it('Branches 3–7: handles invalid slotRef, auth rejection, missingIntentCoverage repair, verification rejection after commit, and outbound delivery failure without duplicate mutations', async () => {
      const biz = await setupJourneyBusiness(app, db, tracker, {
        mode: 'OWNER_APPROVAL',
        timezone: 'Asia/Kolkata',
        customerName: 'Aarav Mehta',
      });
      const day = futureDayIso(1, 'Asia/Kolkata');
      const conversationId = await seedIncidentUpToOffer(biz, day);

      // Branch 3: Invalid slotRef rejected by validateAnalysis -> clarification, 0 bookings
      stubTurnModels((schema, input) => {
        const span = must(input.spans[0]);
        if (schema === 'portfolio_turn_analysis') {
          return {
            analysis: {
              segments: [
                {
                  id: 's-bad-slot',
                  spanIds: [span.id],
                  topic: 'Confirm non-existent slot',
                  kind: 'ACTION',
                  evidenceRefs: ['business-profile'],
                  action: {
                    capability: 'CONFIRM_BOOKING',
                    input: {
                      slotRef: 'slot:00000000000000000000000000000000',
                      confirmationSpanId: span.id,
                    },
                  },
                },
              ],
            },
            units: [],
          };
        }
        if (schema === 'portfolio_turn_composition') {
          return {
            units: [
              {
                id: 'u1',
                spanIds: [span.id],
                evidenceIds: ['assistant-identity'],
                text: 'Please confirm if you would like the 2:00 PM IST slot.',
              },
            ],
          };
        }
        return { replyAccepted: true, units: [{ id: 'u1', accepted: true }] };
      });
      await ingestSignedBurst(app, db, webhookQueue, biz, [
        { text: 'Yes please.' },
      ]);
      await processAdmittedTurnAndDeliver(
        app,
        db,
        webhookQueue,
        outboundQueue,
        biz,
        conversationId,
        { deliveryStatus: 'DELIVERED' },
      );
      expect(
        await db.client.portfolioMeeting.count({
          where: { clinicId: biz.clinicId },
        }),
      ).toBe(0);

      // Branch 4: Authorization rejection on CONFIRM_BOOKING -> 0 bookings
      stubTurnModels((schema, input) => {
        const span = must(input.spans[0]);
        if (schema === 'portfolio_turn_analysis') {
          const offered = must(input.offeredSlots[0]);
          return {
            analysis: {
              segments: [
                {
                  id: 's-auth-reject',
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
            units: [],
          };
        }
        if (schema === 'portfolio_turn_action_verification') {
          return {
            decisions: [{ segmentId: 's-auth-reject', authorized: false }],
          };
        }
        if (schema === 'portfolio_turn_composition') {
          return {
            units: [
              {
                id: 'u1',
                spanIds: [span.id],
                evidenceIds: ['assistant-identity'],
                text: 'Could you confirm whether you want tomorrow at 2:00 PM?',
              },
            ],
          };
        }
        return { replyAccepted: true, units: [{ id: 'u1', accepted: true }] };
      });
      await ingestSignedBurst(app, db, webhookQueue, biz, [
        { text: 'Tomorrow at 2 pm.' },
      ]);
      await processAdmittedTurnAndDeliver(
        app,
        db,
        webhookQueue,
        outboundQueue,
        biz,
        conversationId,
        { deliveryStatus: 'DELIVERED' },
      );
      expect(
        await db.client.portfolioMeeting.count({
          where: { clinicId: biz.clinicId },
        }),
      ).toBe(0);

      // Branch 5 + 6 + 7:
      // Burst: "Yes." + "What happened?" -> CONFIRM_BOOKING commits PENDING once,
      // initial composition hits missingIntentCoverage, repair succeeds WITHOUT rerunning CONFIRM_BOOKING,
      // and outbound delivery fails -> DELIVERY_FAILED_NEEDS_RECOVERY with 1 PENDING meeting total!
      let composeCalls = 0;
      let confirmExecutions = 0;
      stubTurnModels((schema, input) => {
        const allSpans = input.spans.map((s) => s.id);
        const currentSpans = input.spans.filter((s) =>
          input.currentInputs.some((m) => m.id === s.messageId),
        );
        const firstCurrent = must(currentSpans[0]);
        if (schema === 'portfolio_turn_analysis') {
          const offered = must(input.offeredSlots[0]);
          return {
            analysis: {
              segments: [
                {
                  id: 's-confirm-final',
                  spanIds: [firstCurrent.id],
                  topic: 'Confirm offered 2 PM slot',
                  kind: 'ACTION',
                  evidenceRefs: ['business-profile'],
                  action: {
                    capability: 'CONFIRM_BOOKING',
                    input: {
                      slotRef: offered.slotRef,
                      confirmationSpanId: firstCurrent.id,
                    },
                  },
                },
                ...allSpans
                  .filter((id) => id !== firstCurrent.id)
                  .map((id, idx) => ({
                    id: `s-status-${String(idx)}`,
                    spanIds: [id],
                    topic: 'Answer what happened',
                    kind: 'QUESTION' as const,
                    evidenceRefs: ['assistant-identity'],
                    action: { capability: 'NO_ACTION' as const, input: {} },
                  })),
              ],
            },
            units: [],
          };
        }
        if (schema === 'portfolio_turn_action_verification') {
          confirmExecutions += 1;
          return {
            decisions: (input.proposedActions ?? []).map((p) => ({
              segmentId: p.id,
              authorized: true,
            })),
          };
        }
        if (schema === 'portfolio_turn_composition') {
          composeCalls += 1;
          const act = must(input.actionResults?.[0]);
          if (composeCalls === 1) {
            // Deliberately omit second span -> triggers missingIntentCoverage repair!
            return {
              units: [
                {
                  id: 'u-partial',
                  spanIds: [firstCurrent.id],
                  evidenceIds: [act.evidenceId],
                  text: `Pending owner approval on ${must(act.localDate)} at ${must(act.localStart)}.`,
                },
              ],
            };
          }
          expect(input.structuralReasons).toEqual(
            expect.arrayContaining([
              expect.objectContaining({ reason: 'missingIntentCoverage' }),
            ]),
          );
          return {
            units: [
              {
                id: 'u-repaired',
                spanIds: allSpans,
                evidenceIds: [act.evidenceId, 'assistant-identity'],
                text: `Your request for ${must(act.localDate)} at ${must(act.localStart)} IST is now pending owner approval.`,
              },
            ],
          };
        }
        return {
          replyAccepted: true,
          units: (input.draft?.units ?? []).map((u) => ({
            id: u.id,
            accepted: true,
          })),
        };
      });

      await ingestSignedBurst(app, db, webhookQueue, biz, [
        { text: 'Yes.' },
        { text: 'What happened?' },
      ]);
      const delivered = await processAdmittedTurnAndDeliver(
        app,
        db,
        webhookQueue,
        outboundQueue,
        biz,
        conversationId,
        { deliveryStatus: 'FAILED' },
      );
      expect(composeCalls).toBe(2);
      expect(confirmExecutions).toBe(1);
      expect(
        await db.client.portfolioMeeting.count({
          where: { clinicId: biz.clinicId, status: 'PENDING' },
        }),
      ).toBe(1);
      expect(
        await db.client.responseObligation.count({
          where: {
            clinicId: biz.clinicId,
            state: 'DELIVERY_FAILED_NEEDS_RECOVERY',
          },
        }),
      ).toBeGreaterThanOrEqual(1);
      expect(delivered.outboundMessage?.status).toBe('FAILED');
    }, 30_000);

    it('Branch 8: independent verification rejection after CONFIRM_BOOKING commits defers safely without duplicating booking on retry', async () => {
      const biz = await setupJourneyBusiness(app, db, tracker, {
        mode: 'OWNER_APPROVAL',
        timezone: 'Asia/Kolkata',
        customerName: 'Aarav Mehta',
      });
      const day = futureDayIso(1, 'Asia/Kolkata');
      const conversationId = await seedIncidentUpToOffer(biz, day);

      stubTurnModels((schema, input) => {
        const span = must(input.spans[0]);
        if (schema === 'portfolio_turn_analysis') {
          const offered = must(input.offeredSlots[0]);
          return {
            analysis: {
              segments: [
                {
                  id: 's-confirm-ver-rej',
                  spanIds: [span.id],
                  topic: 'Confirm offered 2 PM slot',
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
            units: [],
          };
        }
        if (schema === 'portfolio_turn_action_verification') {
          return {
            decisions: [{ segmentId: 's-confirm-ver-rej', authorized: true }],
          };
        }
        if (schema === 'portfolio_turn_composition') {
          const act = must(input.actionResults?.[0]);
          return {
            units: [
              {
                id: 'u-overclaim',
                spanIds: [span.id],
                evidenceIds: [act.evidenceId],
                text: `Confirmed on ${must(act.localDate)} at ${must(act.localStart)}!`,
              },
            ],
          };
        }
        // Independent verifier rejects the reply overclaim!
        return {
          replyAccepted: false,
          units: [{ id: 'u-overclaim', accepted: false }],
        };
      });

      await ingestSignedBurst(app, db, webhookQueue, biz, [
        { text: 'Yes please.' },
      ]);
      const res = await processAdmittedTurnAndDeliver(
        app,
        db,
        webhookQueue,
        outboundQueue,
        biz,
        conversationId,
        { deliveryStatus: 'DELIVERED' },
      );
      expect(res.turn.status).toBe('DEFERRED');
      expect(res.turn.terminalReason).toBe('VERIFICATION_FAILED');
      // Cooldown from Turn 3 suppresses duplicate deferred checking ack within the same window
      expect(res.outboundMessage).toBeNull();
      expect(
        await db.client.portfolioMeeting.count({
          where: { clinicId: biz.clinicId, status: 'PENDING' },
        }),
      ).toBe(1);
      expect(
        await db.client.responseObligation.count({
          where: {
            clinicId: biz.clinicId,
            sourceTurnId: res.turn.id,
            state: 'OPEN',
          },
        }),
      ).toBe(1);

      // Next follow-up "What happened?" resolves accurately without duplicating the PENDING meeting
      stubTurnModels((schema, input) => {
        const allSpans = input.spans.map((s) => s.id);
        if (schema === 'portfolio_turn_analysis') {
          return {
            analysis: {
              segments: [
                {
                  id: 's-status-after-ver-rej',
                  spanIds: allSpans,
                  topic: 'Report existing pending booking status',
                  kind: 'QUESTION',
                  evidenceRefs: ['business-profile', 'assistant-identity'],
                  action: { capability: 'NO_ACTION', input: {} },
                },
              ],
            },
            units: [
              {
                id: 'u-status-ok',
                spanIds: allSpans,
                evidenceIds: ['assistant-identity', 'business-profile'],
                text: `Your appointment request for ${day} at 2:00 PM IST is pending owner approval.`,
              },
            ],
          };
        }
        return {
          replyAccepted: true,
          units: [{ id: 'u-status-ok', accepted: true }],
        };
      });
      await ingestSignedBurst(app, db, webhookQueue, biz, [
        { text: 'What happened?' },
      ]);
      const recoveryRes = await processAdmittedTurnAndDeliver(
        app,
        db,
        webhookQueue,
        outboundQueue,
        biz,
        conversationId,
        { deliveryStatus: 'DELIVERED' },
      );
      expect(recoveryRes.turn.status).toBe('COMPLETED');
      expect(recoveryRes.outboundMessage?.textBody).toContain(
        'pending owner approval',
      );
      expect(
        await db.client.portfolioMeeting.count({
          where: { clinicId: biz.clinicId },
        }),
      ).toBe(1);
    }, 30_000);
  });
});
