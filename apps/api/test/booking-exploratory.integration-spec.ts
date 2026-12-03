import { randomUUID } from 'node:crypto';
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
import { PortfolioMeetingsService } from '../src/portfolio/portfolio-meetings.service.js';
import { META_HTTP_CLIENT } from '../src/whatsapp/meta/meta-http-client.js';
import { OUTBOUND_MESSAGE_QUEUE } from '../src/whatsapp/outbound/outbound-message-queue.js';
import { READ_RECEIPT_QUEUE } from '../src/whatsapp/read-receipts/read-receipt-queue.js';
import { WEBHOOK_QUEUE } from '../src/whatsapp/webhooks/webhook-queue.js';
import {
  evaluateExploratoryTranscript,
  evaluateRealModelGate,
  IsolatedCustomerSimulator,
  type ExploratoryGoalConfig,
  type RecordedExploratoryConversation,
  type RecordedTurn,
} from './booking-corpus/exploratory-simulator.js';
import {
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
} from './helpers/booking-journey-runner.js';

const connectionString = process.env.DATABASE_URL;
if (
  !connectionString ||
  !new URL(connectionString).pathname.endsWith('_test')
) {
  throw new Error(
    'Exploratory booking suite requires an isolated _test database.',
  );
}

process.env.AUTH_SECRET = 'test-only-auth-secret-at-least-32-characters';
process.env.META_APP_SECRET = 'test-only-meta-application-secret';
process.env.QUEUE_WORKERS_ENABLED = 'false';
process.env.OPENROUTER_API_KEY = 'test-only-openrouter-key';
process.env.PORTFOLIO_ANALYZER_MODEL = 'test/analyzer-model';
process.env.PORTFOLIO_VERIFIER_MODEL = 'test/verifier-model';
process.env.PORTFOLIO_AI_CONTACT_ATTEMPTS_PER_MINUTE = '100';

describe('Layer 2 deterministic template exploratory simulator & rule-based evaluator (plus Layer 3 gate)', () => {
  let app: INestApplication;
  let db: DatabaseService;
  let webhookQueue: RecordingWebhookQueue;
  let outboundQueue: RecordingOutboundQueue;
  let metaHttp: RecordingMetaHttpClient;
  const tracker = { clinicIds: [] as string[], userIds: [] as string[] };
  const recordedSessions: RecordedExploratoryConversation[] = [];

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
    vi.restoreAllMocks();
    metaHttp.requests.length = 0;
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
    process.stdout.write(
      `EXPLORATORY_METRICS ${JSON.stringify({
        sessions: recordedSessions.length,
        realModelGate: evaluateRealModelGate(),
      })}\n`,
    );
    await app.close();
  });

  const goals: ExploratoryGoalConfig[] = [
    {
      seed: 101,
      objective: 'BOOK_INSTANT',
      language: 'hinglish',
      customerName: 'Neha Joshi',
      preferredDayOffset: 3,
      preferredTime24h: '09:00',
      constraints: {
        environment: 'ISOLATED_TEST',
        maxTurns: 4,
        maxDurationMs: 25_000,
        maxEstimatedCostCredits: 0,
        latencyThresholdMs: 10_000,
      },
    },
    {
      seed: 202,
      objective: 'BOOK_APPROVAL',
      language: 'en',
      customerName: 'Rohan Iyer',
      preferredDayOffset: 3,
      preferredTime24h: '09:00',
      constraints: {
        environment: 'ISOLATED_TEST',
        maxTurns: 4,
        maxDurationMs: 25_000,
        maxEstimatedCostCredits: 0,
        latencyThresholdMs: 10_000,
      },
    },
    {
      seed: 303,
      objective: 'CORRECTION_MIDWAY',
      language: 'hinglish',
      customerName: 'Vikram Singh',
      preferredDayOffset: 1,
      preferredTime24h: '15:00',
      constraints: {
        environment: 'ISOLATED_TEST',
        maxTurns: 4,
        maxDurationMs: 25_000,
        maxEstimatedCostCredits: 0,
        latencyThresholdMs: 10_000,
      },
    },
    {
      seed: 404,
      objective: 'AMBIGUOUS_HEDGING',
      language: 'en',
      customerName: 'Sara Ali',
      preferredDayOffset: 3,
      preferredTime24h: '09:00',
      constraints: {
        environment: 'ISOLATED_TEST',
        maxTurns: 3,
        maxDurationMs: 25_000,
        maxEstimatedCostCredits: 0,
        latencyThresholdMs: 10_000,
      },
    },
    {
      seed: 505,
      objective: 'RESCHEDULE_CONFLICT',
      language: 'en',
      customerName: 'Dev Patel',
      preferredDayOffset: 3,
      preferredTime24h: '10:00',
      constraints: {
        environment: 'ISOLATED_TEST',
        maxTurns: 2,
        maxDurationMs: 25_000,
        maxEstimatedCostCredits: 0,
        latencyThresholdMs: 10_000,
      },
    },
    {
      seed: 606,
      objective: 'CANCEL_BOOKING',
      language: 'en',
      customerName: 'Ananya Rao',
      preferredDayOffset: 3,
      preferredTime24h: '09:00',
      constraints: {
        environment: 'ISOLATED_TEST',
        maxTurns: 2,
        maxDurationMs: 25_000,
        maxEstimatedCostCredits: 0,
        latencyThresholdMs: 10_000,
      },
    },
    {
      seed: 707,
      objective: 'INQUIRY_ONLY_REQUEST',
      language: 'en',
      customerName: 'Kiran Rao',
      preferredDayOffset: 3,
      preferredTime24h: '10:00',
      constraints: {
        environment: 'ISOLATED_TEST',
        maxTurns: 2,
        maxDurationMs: 25_000,
        maxEstimatedCostCredits: 0,
        latencyThresholdMs: 10_000,
      },
    },
  ];

  it('verifies Layer 3 real-model testing remains explicitly NOT RUN without paid authorization', () => {
    const gate = evaluateRealModelGate({
      ...process.env,
      RUN_REAL_MODEL_EVAL: undefined,
    });
    expect(gate.status).toBe('NOT_RUN');
  });

  it.each(goals)(
    'explores multi-turn objective $objective (seed=$seed, lang=$language) and passes independent + DB evaluation',
    async (goal) => {
      const start = performance.now();
      const mode =
        goal.objective === 'BOOK_APPROVAL'
          ? 'OWNER_APPROVAL'
          : goal.objective === 'INQUIRY_ONLY_REQUEST'
            ? 'REQUEST_ONLY'
            : 'INSTANT';
      const biz = await setupJourneyBusiness(app, db, tracker, {
        mode,
        timezone: goal.language === 'hinglish' ? 'Asia/Kolkata' : 'UTC',
        customerName: goal.customerName,
      });
      const typeId = must(biz.meetingTypes[0]).id;
      const targetDay = futureDayIso(goal.preferredDayOffset, biz.timezone);
      const meetingsService = app.get(PortfolioMeetingsService);

      if (
        goal.objective === 'CANCEL_BOOKING' ||
        goal.objective === 'RESCHEDULE_CONFLICT'
      ) {
        await db.client.$transaction((tx) =>
          meetingsService.requestInTransaction(
            tx,
            biz.clinicId,
            {
              meetingTypeId: typeId,
              customerName: goal.customerName,
              customerPhone: biz.customerPhone,
              startsAt: `${targetDay}T09:00:00.000Z`,
              idempotencyKey: randomUUID(),
            },
            { ownerConfirmed: true, customerAlreadyNotified: true },
          ),
        );
      }

      stubTurnModels((schema, input) => {
        const allSpans = input.spans.map((s) => s.id);
        const firstSpan = must(input.spans[0]);
        const latestText = input.currentInputs.map((m) => m.text).join(' ');

        if (schema === 'portfolio_turn_analysis') {
          if (/maybe|not now/i.test(latestText)) {
            return {
              analysis: {
                segments: [
                  {
                    id: 's-hedge',
                    spanIds: allSpans,
                    topic: 'Hedging consent',
                    kind: 'CLARIFICATION',
                    evidenceRefs: ['assistant-identity'],
                    action: { capability: 'NO_ACTION', input: {} },
                  },
                ],
              },
              units: [],
            };
          }
          if (/cancel/i.test(latestText) && input.customerMeetings.length) {
            return {
              analysis: {
                segments: [
                  {
                    id: 's-cancel',
                    spanIds: allSpans,
                    topic: 'Cancel meeting',
                    kind: 'ACTION',
                    evidenceRefs: ['business-profile'],
                    action: {
                      capability: 'CANCEL_BOOKING',
                      input: {
                        meetingRef: must(input.customerMeetings[0]).id,
                        confirmationSpanId: firstSpan.id,
                      },
                    },
                  },
                ],
              },
              units: [],
            };
          }
          if (
            /move|reschedule/i.test(latestText) &&
            input.customerMeetings.length &&
            input.offeredSlots.length
          ) {
            return {
              analysis: {
                segments: [
                  {
                    id: 's-resched',
                    spanIds: allSpans,
                    topic: 'Reschedule',
                    kind: 'ACTION',
                    evidenceRefs: ['business-profile'],
                    action: {
                      capability: 'RESCHEDULE_BOOKING',
                      input: {
                        meetingRef: must(input.customerMeetings[0]).id,
                        slotRef: must(input.offeredSlots[0]).slotRef,
                        confirmationSpanId: firstSpan.id,
                      },
                    },
                  },
                ],
              },
              units: [],
            };
          }
          if (
            /^(?:yes|haan|ok|confirm)/i.test(latestText.trim()) &&
            input.offeredSlots.length
          ) {
            const slot = must(input.offeredSlots[0]);
            return {
              analysis: {
                segments: [
                  {
                    id: 's-confirm',
                    spanIds: allSpans,
                    topic: 'Confirm slot',
                    kind: 'ACTION',
                    evidenceRefs: ['business-profile'],
                    action: {
                      capability: 'CONFIRM_BOOKING',
                      input: {
                        slotRef: slot.slotRef,
                        confirmationSpanId: firstSpan.id,
                      },
                    },
                  },
                ],
              },
              units: [],
            };
          }
          if (goal.objective === 'INQUIRY_ONLY_REQUEST') {
            return {
              analysis: {
                segments: [
                  {
                    id: 's-inq',
                    spanIds: allSpans,
                    topic: 'Meeting request inquiry',
                    kind: 'ACTION',
                    evidenceRefs: ['business-profile'],
                    action: {
                      capability: 'CREATE_INQUIRY',
                      input: {
                        sourceSpanId: firstSpan.id,
                        subject: 'Meeting request (request-only)',
                      },
                    },
                  },
                ],
              },
              units: [],
            };
          }
          const timeMatch =
            /(\d{1,2}:\d{2})/.exec(latestText)?.[1] ??
            (/3\s*pm/i.test(latestText)
              ? '15:00'
              : /2\s*pm/i.test(latestText)
                ? '14:00'
                : goal.preferredTime24h);
          return {
            analysis: {
              segments: [
                {
                  id: 's-read',
                  spanIds: allSpans,
                  topic: 'Check availability',
                  kind: 'ACTION',
                  evidenceRefs: ['business-profile'],
                  action: {
                    capability: 'READ_AVAILABILITY',
                    input: {
                      meetingTypeRef: typeId,
                      date: targetDay,
                      preferredTime: timeMatch.padStart(5, '0'),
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
          const action = input.actionResults?.[0];
          const read = input.readResults?.[0];
          const mem = input.memoryActionResults?.[0];
          if (action) {
            if (action.status === 'CONFIRMED') {
              return {
                units: [
                  {
                    id: 'u1',
                    spanIds: allSpans,
                    evidenceIds: [action.evidenceId],
                    text:
                      goal.language === 'hinglish'
                        ? `Aapki appointment ${must(action.localDate)} ko ${must(action.localStart)} par confirm ho gayi hai.`
                        : `Confirmed on ${must(action.localDate)} at ${must(action.localStart)}.`,
                  },
                ],
              };
            }
            if (action.status === 'PENDING_OWNER_APPROVAL') {
              return {
                units: [
                  {
                    id: 'u1',
                    spanIds: allSpans,
                    evidenceIds: [action.evidenceId],
                    text: `Your request for ${must(action.localDate)} at ${must(action.localStart)} is pending owner approval.`,
                  },
                ],
              };
            }
            if (action.status === 'CANCELLED') {
              return {
                units: [
                  {
                    id: 'u1',
                    spanIds: allSpans,
                    evidenceIds: [action.evidenceId],
                    text: `Your meeting on ${must(action.localDate)} at ${must(action.localStart)} has been cancelled.`,
                  },
                ],
              };
            }
            if (action.status === 'SLOT_UNAVAILABLE') {
              return {
                units: [
                  {
                    id: 'u1',
                    spanIds: allSpans,
                    evidenceIds: [action.evidenceId],
                    text: 'That slot is unavailable; your original meeting remains unchanged.',
                  },
                ],
              };
            }
          }
          if (read) {
            const slot = read.requestedTimeCheck?.matchingSlotRef
              ? read.localSlots.find(
                  (s) => s.slotRef === read.requestedTimeCheck?.matchingSlotRef,
                )
              : read.localSlots[0];
            return {
              units: [
                {
                  id: 'u1',
                  spanIds: allSpans,
                  evidenceIds: [read.evidenceId],
                  ...(slot?.slotRef ? { offeredSlotRefs: [slot.slotRef] } : {}),
                  text:
                    goal.language === 'hinglish'
                      ? 'Yeh time available hai, kya main confirm kar du?'
                      : 'This slot is available. Would you like to proceed?',
                },
              ],
            };
          }
          if (mem) {
            return {
              units: [
                {
                  id: 'u1',
                  spanIds: allSpans,
                  evidenceIds: [mem.evidenceId],
                  text: 'Online booking is turned off; I have saved your inquiry for the owner.',
                },
              ],
            };
          }
          return {
            units: [
              {
                id: 'u1',
                spanIds: allSpans,
                evidenceIds: ['assistant-identity'],
                text: 'No problem — let me know whenever you are ready to proceed.',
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

      const simulator = new IsolatedCustomerSimulator(goal);
      const recordedTurns: RecordedTurn[] = [];
      let conversationId = '';

      // Seed offered slot 10:00 while still free, THEN have another customer claim 10:00
      if (goal.objective === 'RESCHEDULE_CONFLICT') {
        const seedBurst = await ingestSignedBurst(app, db, webhookQueue, biz, [
          { text: `Check ${targetDay} at 10:00` },
        ]);
        conversationId = seedBurst.conversationId;
        await processAdmittedTurnAndDeliver(
          app,
          db,
          webhookQueue,
          outboundQueue,
          biz,
          conversationId,
          { deliveryStatus: 'DELIVERED' },
        );
        await db.client.$transaction((tx) =>
          meetingsService.requestInTransaction(
            tx,
            biz.clinicId,
            {
              meetingTypeId: typeId,
              customerName: 'Blocking Client',
              customerPhone: '+14155550888',
              startsAt: `${targetDay}T10:00:00.000Z`,
              idempotencyKey: randomUUID(),
            },
            { ownerConfirmed: true, customerAlreadyNotified: true },
          ),
        );
      }

      let lastAssistantText: string | null = null;
      for (let i = 0; i < goal.constraints.maxTurns; i++) {
        const nextCustomerMsg = simulator.nextMessage(lastAssistantText);
        if (!nextCustomerMsg) break;
        expect(performance.now() - start).toBeLessThan(
          goal.constraints.maxDurationMs,
        );
        const turnStart = performance.now();
        recordedTurns.push({
          turnIndex: i,
          direction: 'CUSTOMER',
          text: nextCustomerMsg,
          timestampIso: new Date().toISOString(),
          latencyMs: 0,
        });
        const burst = await ingestSignedBurst(app, db, webhookQueue, biz, [
          { text: nextCustomerMsg },
        ]);
        conversationId = burst.conversationId;
        const result = await processAdmittedTurnAndDeliver(
          app,
          db,
          webhookQueue,
          outboundQueue,
          biz,
          conversationId,
          { deliveryStatus: 'DELIVERED' },
        );
        const replyText = result.outboundMessage?.textBody ?? '';
        lastAssistantText = replyText;
        recordedTurns.push({
          turnIndex: i,
          direction: 'ASSISTANT',
          text: replyText,
          timestampIso: new Date().toISOString(),
          latencyMs: performance.now() - turnStart,
        });
      }

      const meetings = await db.client.portfolioMeeting.findMany({
        where: { clinicId: biz.clinicId },
      });
      const record: RecordedExploratoryConversation = {
        explorationKind: 'DETERMINISTIC_TEMPLATE_EXPLORATION',
        seed: goal.seed,
        objective: goal.objective,
        language: goal.language,
        constraints: goal.constraints,
        durationMs: performance.now() - start,
        estimatedCostCredits: 0,
        ...(goal.objective === 'BOOK_INSTANT' ||
        goal.objective === 'BOOK_APPROVAL' ||
        goal.objective === 'CORRECTION_MIDWAY'
          ? {
              expectedOutcome: {
                localDate: targetDay,
                localTime: goal.preferredTime24h,
                meetingTypeName: must(biz.meetingTypes[0]).name,
              },
            }
          : {}),
        turns: recordedTurns,
        finalDbSnapshot: {
          appointmentCount: meetings.length,
          confirmedCount: meetings.filter((m) => m.status === 'CONFIRMED')
            .length,
          pendingCount: meetings.filter((m) => m.status === 'PENDING').length,
          cancelledCount: meetings.filter((m) => m.status === 'CANCELLED')
            .length,
          inquiryCount: await db.client.portfolioInquiry.count({
            where: { clinicId: biz.clinicId },
          }),
          ownerTaskCount: await db.client.portfolioTask.count({
            where: { clinicId: biz.clinicId },
          }),
        },
      };
      recordedSessions.push(record);

      const evaluation = evaluateExploratoryTranscript(record);
      expect(evaluation.explorationKind).toBe(
        'DETERMINISTIC_TEMPLATE_EXPLORATION',
      );
      expect(evaluation.certifiesAiUnderstanding).toBe(false);
      expect(evaluation.certifiesDatabaseOrAuth).toBe(false);
      expect(evaluation.issues).toEqual([]);
      if (goal.objective === 'RESCHEDULE_CONFLICT') {
        expect(record.finalDbSnapshot.confirmedCount).toBe(2);
        const own = must(
          meetings.find((m) => m.customerPhone === biz.customerPhone),
        );
        expect(own.status).toBe('CONFIRMED');
        expect(own.startsAt.toISOString()).toBe(`${targetDay}T09:00:00.000Z`);
      }
    },
    30_000,
  );
});
