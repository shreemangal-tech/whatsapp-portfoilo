import { randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { Prisma } from '@clinic/database';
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
import { DurableTurnStore } from '../src/portfolio/turns/durable-turn-store.js';
import { offeredSlotRef } from '../src/portfolio/turns/turn-calendar-offers.js';
import { PortfolioTurnProcessorService } from '../src/portfolio/turns/portfolio-turn-processor.service.js';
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
  type ModelTurnPayload,
} from './helpers/booking-journey-runner.js';

const connectionString = process.env.DATABASE_URL;
if (
  !connectionString ||
  !new URL(connectionString).pathname.endsWith('_test')
) {
  throw new Error(
    'Workflow & offer durability suite requires an isolated _test database.',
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
process.env.PORTFOLIO_AI_CONTACT_ATTEMPTS_PER_MINUTE = '200';

function parseWorkflow(
  payload: ModelTurnPayload,
): Record<string, unknown> | null {
  if (!payload.workflowText) return null;
  return JSON.parse(payload.workflowText) as Record<string, unknown>;
}

describe('Layer 2: P1 workflow projection & P2 >25-turn offer durability regressions', () => {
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
    await db.client.customerMemoryTombstone.deleteMany({ where });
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
    await db.client.user.deleteMany({
      where: { id: { in: tracker.userIds } },
    });
    await app.close();
  });

  async function offerSlotTurn(
    biz: JourneyBusiness,
    conversationId: string | null,
    meetingTypeId: string,
    day: string,
    localTime: string,
    promptText: string,
  ): Promise<{ conversationId: string; rawSlotRef: string }> {
    let rawSlotStartsAt = '';
    stubTurnModels((schema, input) => {
      const span = must(input.spans[0]);
      if (schema === 'portfolio_turn_analysis') {
        return {
          analysis: {
            segments: [
              {
                id: 's-read',
                spanIds: [span.id],
                topic: `Check ${localTime}`,
                kind: 'ACTION',
                evidenceRefs: ['business-profile'],
                action: {
                  capability: 'READ_AVAILABILITY',
                  input: {
                    meetingTypeRef: meetingTypeId,
                    date: day,
                    preferredTime: localTime,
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
          read.localSlots.find((s) => s.localTime === localTime) ??
          must(read.localSlots[0]);
        rawSlotStartsAt = slot.startsAt;
        return {
          units: [
            {
              id: 'u-offer',
              spanIds: [span.id],
              evidenceIds: [read.evidenceId],
              offeredSlotRefs: [must(slot.slotRef)],
              text: `${day} at ${localTime} is available. Would you like to confirm?`,
            },
          ],
        };
      }
      return {
        replyAccepted: true,
        units: [{ id: 'u-offer', accepted: true }],
      };
    });
    const burst = await ingestSignedBurst(app, db, webhookQueue, biz, [
      { text: promptText },
    ]);
    const cid = conversationId ?? burst.conversationId;
    const res = await processAdmittedTurnAndDeliver(
      app,
      db,
      webhookQueue,
      outboundQueue,
      biz,
      cid,
      { deliveryStatus: 'DELIVERED' },
    );
    expect(res.turn.status).toBe('COMPLETED');
    return {
      conversationId: cid,
      rawSlotRef: offeredSlotRef(
        biz.clinicId,
        cid,
        meetingTypeId,
        rawSlotStartsAt,
      ),
    };
  }

  async function runInfoTurn(
    biz: JourneyBusiness,
    conversationId: string,
    text: string,
    onAnalyze?: (payload: ModelTurnPayload) => void,
    kind: 'COURTESY' | 'QUESTION' = 'COURTESY',
    answer?: (payload: ModelTurnPayload) => {
      evidenceIds: string[];
      text: string;
    },
  ) {
    stubTurnModels((schema, input) => {
      const span = must(input.spans[0]);
      if (schema === 'portfolio_turn_analysis') {
        onAnalyze?.(input);
        const response = answer?.(input);
        const fact =
          !response && kind === 'QUESTION'
            ? must(input.publishedFacts[0])
            : null;
        const evidenceIds =
          response?.evidenceIds ?? (fact ? [fact.id] : ['assistant-identity']);
        return {
          analysis: {
            segments: [
              {
                id: 's-info',
                spanIds: [span.id],
                topic: 'Informational reply',
                kind,
                evidenceRefs: evidenceIds,
                action: { capability: 'NO_ACTION', input: {} },
              },
            ],
          },
          units: [
            {
              id: 'u-info',
              spanIds: [span.id],
              evidenceIds,
              text:
                response?.text ??
                fact?.answer ??
                'Noted, happy to help with anything else.',
            },
          ],
        };
      }
      return {
        replyAccepted: true,
        units: [{ id: 'u-info', accepted: true }],
      };
    });
    await ingestSignedBurst(app, db, webhookQueue, biz, [{ text }]);
    return processAdmittedTurnAndDeliver(
      app,
      db,
      webhookQueue,
      outboundQueue,
      biz,
      conversationId,
      { deliveryStatus: 'DELIVERED' },
    );
  }

  it('A (P1): after successful INSTANT booking, model workflow no longer projects AWAITING_SLOT_CONFIRMATION, confirmed meeting stays visible, and repeated "Yes" creates 0 duplicates', async () => {
    const biz = await setupJourneyBusiness(app, db, tracker, {
      mode: 'INSTANT',
      timezone: 'Asia/Kolkata',
      customerName: 'Rohan Sharma',
    });
    const day = futureDayIso(2, 'Asia/Kolkata');
    const typeId = must(biz.meetingTypes[0]).id;

    const { conversationId } = await offerSlotTurn(
      biz,
      null,
      typeId,
      day,
      '14:00',
      'Kal 2 baje check karo',
    );

    // Answered business questions must not consume the pending offer. Verify
    // both the next question's actual input and the short confirmation below.
    for (const question of [
      'What are your hours?',
      'Do you support remote projects?',
    ]) {
      await runInfoTurn(
        biz,
        conversationId,
        question,
        (input) => {
          expect(parseWorkflow(input)?.stage).toBe(
            'AWAITING_SLOT_CONFIRMATION',
          );
        },
        'QUESTION',
      );
    }

    // Customer confirms after the interruption -> CONFIRMED exactly once.
    let confirmWorkflowSeen: Record<string, unknown> | null = null;
    stubTurnModels((schema, input) => {
      const span = must(input.spans[0]);
      if (schema === 'portfolio_turn_analysis') {
        confirmWorkflowSeen = parseWorkflow(input);
        const offered = must(input.offeredSlots[0]);
        return {
          analysis: {
            segments: [
              {
                id: 's-confirm',
                spanIds: [span.id],
                topic: 'Confirm offered slot',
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
              id: 'u-booked',
              spanIds: [span.id],
              evidenceIds: [act.evidenceId],
              text: `Confirmed for ${must(act.localDate)} at ${must(act.localStart)} IST.`,
            },
          ],
        };
      }
      return {
        replyAccepted: true,
        units: [{ id: 'u-booked', accepted: true }],
      };
    });
    await ingestSignedBurst(app, db, webhookQueue, biz, [
      { text: 'Yes please' },
    ]);
    const booked = await processAdmittedTurnAndDeliver(
      app,
      db,
      webhookQueue,
      outboundQueue,
      biz,
      conversationId,
      { deliveryStatus: 'DELIVERED' },
    );
    expect(booked.turn.status).toBe('COMPLETED');
    expect(confirmWorkflowSeen).toMatchObject({
      stage: 'AWAITING_SLOT_CONFIRMATION',
    });

    // Turn 3: Next customer message -> model projection MUST NOT say AWAITING_SLOT_CONFIRMATION!
    let postConfirmPayload: ModelTurnPayload | null = null;
    await runInfoTurn(biz, conversationId, 'Thanks!', (input) => {
      postConfirmPayload = input;
    });
    const postPayload = must<ModelTurnPayload>(postConfirmPayload);
    const postWorkflow = parseWorkflow(postPayload);
    expect(postWorkflow?.stage).not.toBe('AWAITING_SLOT_CONFIRMATION');
    expect(postWorkflow).toBeNull();
    expect(postPayload.customerMeetings).toHaveLength(1);
    expect(postPayload.customerMeetings[0]?.status).toBe('CONFIRMED');

    // Turn 4: Repeated "Yes" creates 0 additional appointments
    stubTurnModels((schema, input) => {
      const span = must(input.spans[0]);
      if (schema === 'portfolio_turn_analysis') {
        expect(parseWorkflow(input)).toBeNull();
        return {
          analysis: {
            segments: [
              {
                id: 's-repeat',
                spanIds: [span.id],
                topic: 'Already booked status',
                kind: 'COURTESY',
                evidenceRefs: ['assistant-identity'],
                action: { capability: 'NO_ACTION', input: {} },
              },
            ],
          },
          units: [
            {
              id: 'u-repeat',
              spanIds: [span.id],
              evidenceIds: ['assistant-identity'],
              text: 'Your appointment is already confirmed.',
            },
          ],
        };
      }
      return {
        replyAccepted: true,
        units: [{ id: 'u-repeat', accepted: true }],
      };
    });
    await ingestSignedBurst(app, db, webhookQueue, biz, [{ text: 'Yes' }]);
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
    ).toBe(1);
  }, 30_000);

  it('B (P1): after OWNER_APPROVAL submission, projection distinguishes PENDING_OWNER_APPROVAL from pending customer consent and status inquiry creates 0 bookings', async () => {
    const biz = await setupJourneyBusiness(app, db, tracker, {
      mode: 'OWNER_APPROVAL',
      timezone: 'Asia/Kolkata',
      customerName: 'Aarav Mehta',
    });
    const day = futureDayIso(2, 'Asia/Kolkata');
    const typeId = must(biz.meetingTypes[0]).id;

    const { conversationId } = await offerSlotTurn(
      biz,
      null,
      typeId,
      day,
      '15:00',
      '3 PM available?',
    );

    stubTurnModels((schema, input) => {
      const span = must(input.spans[0]);
      if (schema === 'portfolio_turn_analysis') {
        const offered = must(input.offeredSlots[0]);
        return {
          analysis: {
            segments: [
              {
                id: 's-req',
                spanIds: [span.id],
                topic: 'Submit for owner approval',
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
          decisions: [{ segmentId: 's-req', authorized: true }],
        };
      }
      if (schema === 'portfolio_turn_composition') {
        const act = must(input.actionResults?.[0]);
        return {
          units: [
            {
              id: 'u-pend',
              spanIds: [span.id],
              evidenceIds: [act.evidenceId],
              text: `Your request for ${must(act.localDate)} at ${must(act.localStart)} IST is pending owner approval.`,
            },
          ],
        };
      }
      return { replyAccepted: true, units: [{ id: 'u-pend', accepted: true }] };
    });
    await ingestSignedBurst(app, db, webhookQueue, biz, [
      { text: 'Yes please' },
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

    // Status inquiry -> MUST see PENDING_OWNER_APPROVAL, NOT AWAITING_SLOT_CONFIRMATION!
    let statusPayload: ModelTurnPayload | null = null;
    const statusTurn = await runInfoTurn(
      biz,
      conversationId,
      'What happened?',
      (input) => {
        statusPayload = input;
      },
      'QUESTION',
      (input) => ({
        evidenceIds: [must(input.customerMeetings[0]).evidenceId],
        text: 'Your appointment request is pending owner approval.',
      }),
    );
    expect(statusTurn.turn.status).toBe('COMPLETED');
    const captured = must<ModelTurnPayload>(statusPayload);
    expect(parseWorkflow(captured)).toMatchObject({
      flow: 'BUSINESS_WHATSAPP_V2',
      stage: 'PENDING_OWNER_APPROVAL',
      pendingMeetingCount: 1,
      meetingTypeIds: [typeId],
    });
    expect(captured.customerMeetings).toHaveLength(1);
    expect(captured.customerMeetings[0]?.status).toBe('PENDING');
    expect(
      await db.client.portfolioMeeting.count({
        where: { clinicId: biz.clinicId },
      }),
    ).toBe(1);
  }, 30_000);

  it('C (P1): switching meeting type overrides prior offer workflow with SELECT_DATE(typeB) and rejects ambiguous confirmation', async () => {
    const biz = await setupJourneyBusiness(app, db, tracker, {
      mode: 'INSTANT',
      timezone: 'Asia/Kolkata',
      meetingTypeCount: 2,
      customerName: 'Neha Singh',
    });
    const day = futureDayIso(2, 'Asia/Kolkata');
    const typeA = must(biz.meetingTypes[0]).id;
    const typeB = must(biz.meetingTypes[1]).id;

    // Turn 1: Offer for Type A
    const { conversationId } = await offerSlotTurn(
      biz,
      null,
      typeA,
      day,
      '10:00',
      'Discovery Call at 10 AM?',
    );

    // Turn 2: Customer explicitly switches to Type B (START_BOOKING(typeB))
    stubTurnModels((schema, input) => {
      const span = must(input.spans[0]);
      if (schema === 'portfolio_turn_analysis') {
        return {
          analysis: {
            segments: [
              {
                id: 's-switch-b',
                spanIds: [span.id],
                topic: 'Switch to Strategy Session',
                kind: 'ACTION',
                evidenceRefs: ['business-profile'],
                action: {
                  capability: 'START_BOOKING',
                  input: { meetingTypeRef: typeB },
                },
              },
            ],
          },
          units: [],
        };
      }
      if (schema === 'portfolio_turn_action_verification') {
        return {
          decisions: [{ segmentId: 's-switch-b', authorized: true }],
        };
      }
      if (schema === 'portfolio_turn_composition') {
        const act = must(input.actionResults?.[0]);
        return {
          units: [
            {
              id: 'u-b',
              spanIds: [span.id],
              evidenceIds: [act.evidenceId],
              text: 'Which date and time would you like for your Strategy Session?',
            },
          ],
        };
      }
      return { replyAccepted: true, units: [{ id: 'u-b', accepted: true }] };
    });
    await ingestSignedBurst(app, db, webhookQueue, biz, [
      { text: 'Actually I want a Strategy Session instead.' },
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

    // Turn 3: Next turn MUST see SELECT_DATE for typeB (NOT AWAITING_SLOT_CONFIRMATION for typeA!),
    // and verifier rejects ambiguous "Yes" so Type A is NOT booked!
    let switchedWorkflow: Record<string, unknown> | null = null;
    stubTurnModels((schema, input) => {
      const span = must(input.spans[0]);
      if (schema === 'portfolio_turn_analysis') {
        switchedWorkflow = parseWorkflow(input);
        // Simulate confused analyzer proposing Type A's old slot
        const oldOfferA = must(input.offeredSlots[0]);
        return {
          analysis: {
            segments: [
              {
                id: 's-ambig',
                spanIds: [span.id],
                topic: 'Ambiguous yes',
                kind: 'ACTION',
                evidenceRefs: ['business-profile'],
                action: {
                  capability: 'CONFIRM_BOOKING',
                  input: {
                    slotRef: oldOfferA.slotRef,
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
          decisions: [{ segmentId: 's-ambig', authorized: false }],
        };
      }
      if (schema === 'portfolio_turn_composition') {
        return {
          units: [
            {
              id: 'u-clarify-b',
              spanIds: [span.id],
              evidenceIds: ['assistant-identity'],
              text: 'What date and time would you like for the Strategy Session?',
            },
          ],
        };
      }
      return {
        replyAccepted: true,
        units: [{ id: 'u-clarify-b', accepted: true }],
      };
    });
    await ingestSignedBurst(app, db, webhookQueue, biz, [{ text: 'Yes' }]);
    await processAdmittedTurnAndDeliver(
      app,
      db,
      webhookQueue,
      outboundQueue,
      biz,
      conversationId,
      { deliveryStatus: 'DELIVERED' },
    );

    expect(switchedWorkflow).toMatchObject({
      flow: 'BUSINESS_WHATSAPP_V2',
      stage: 'SELECT_DATE',
      meetingTypeId: typeB,
    });
    expect(
      await db.client.portfolioMeeting.count({
        where: { clinicId: biz.clinicId },
      }),
    ).toBe(0);
  }, 30_000);

  it('D (P1): declined/abandoned offers & superseded offers do not reopen AWAITING_SLOT_CONFIRMATION, and cancelled bookings leave idle workflow', async () => {
    const biz = await setupJourneyBusiness(app, db, tracker, {
      mode: 'INSTANT',
      timezone: 'Asia/Kolkata',
      customerName: 'Vikram Joshi',
    });
    const day = futureDayIso(2, 'Asia/Kolkata');
    const typeId = must(biz.meetingTypes[0]).id;

    // 1. Superseding offer: 10:00 then 11:00
    const first = await offerSlotTurn(
      biz,
      null,
      typeId,
      day,
      '10:00',
      'Check 10 AM',
    );
    await offerSlotTurn(
      biz,
      first.conversationId,
      typeId,
      day,
      '11:00',
      'Actually check 11 AM instead',
    );

    // Inspect turn right after Turn 2 offer: activeSlotRefs must point ONLY to 11:00 (count 1)
    let afterSupersedePayload: ModelTurnPayload | null = null;
    await runInfoTurn(
      biz,
      first.conversationId,
      'No thanks, maybe later.',
      (input) => {
        afterSupersedePayload = input;
      },
    );
    const superseded = must<ModelTurnPayload>(afterSupersedePayload);
    const selected = must(
      superseded.offeredSlots.find(
        (slot) =>
          slot.localDate === day &&
          slot.localTime === '11:00' &&
          slot.meetingTypeId === typeId,
      ),
    );
    const supWorkflow = parseWorkflow(superseded);
    expect(supWorkflow).toMatchObject({
      flow: 'BUSINESS_WHATSAPP_V2',
      stage: 'AWAITING_SLOT_CONFIRMATION',
      offeredSlotCount: 1,
      activeSlotRefs: [selected.slotRef],
    });
    expect(
      must<ModelTurnPayload>(afterSupersedePayload).offeredSlots,
    ).toHaveLength(2);

    // 2. After customer declined ("No thanks, maybe later."), next unrelated turn MUST see workflow === null
    let afterDeclinePayload: ModelTurnPayload | null = null;
    await runInfoTurn(
      biz,
      first.conversationId,
      'What are your office hours?',
      (input) => {
        afterDeclinePayload = input;
      },
    );
    expect(
      parseWorkflow(must<ModelTurnPayload>(afterDeclinePayload)),
    ).toBeNull();
    // Historical offers remain in context for explicit reference if needed
    expect(
      must<ModelTurnPayload>(afterDeclinePayload).offeredSlots,
    ).toHaveLength(2);

    // 3. Explicit historical confirmation of first offered slot -> confirms -> then cancel -> workflow remains null
    stubTurnModels((schema, input) => {
      const span = must(input.spans[0]);
      if (schema === 'portfolio_turn_analysis') {
        expect(parseWorkflow(input)).toBeNull();
        const earlierTenAm = must(
          input.offeredSlots.find((s) => s.localTime === '10:00'),
        );
        return {
          analysis: {
            segments: [
              {
                id: 's-hist',
                spanIds: [span.id],
                topic: 'Explicitly book earlier 10 AM offer',
                kind: 'ACTION',
                evidenceRefs: ['business-profile'],
                action: {
                  capability: 'CONFIRM_BOOKING',
                  input: {
                    slotRef: earlierTenAm.slotRef,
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
        return { decisions: [{ segmentId: 's-hist', authorized: true }] };
      }
      if (schema === 'portfolio_turn_composition') {
        const act = must(input.actionResults?.[0]);
        return {
          units: [
            {
              id: 'u-hist',
              spanIds: [span.id],
              evidenceIds: [act.evidenceId],
              text: `Confirmed for ${must(act.localDate)} at ${must(act.localStart)} IST.`,
            },
          ],
        };
      }
      return { replyAccepted: true, units: [{ id: 'u-hist', accepted: true }] };
    });
    await ingestSignedBurst(app, db, webhookQueue, biz, [
      { text: 'Actually please book that earlier 10:00 AM slot.' },
    ]);
    await processAdmittedTurnAndDeliver(
      app,
      db,
      webhookQueue,
      outboundQueue,
      biz,
      first.conversationId,
      { deliveryStatus: 'DELIVERED' },
    );

    const meeting = await db.client.portfolioMeeting.findFirstOrThrow({
      where: { clinicId: biz.clinicId, status: 'CONFIRMED' },
    });

    // Cancel that confirmed meeting
    stubTurnModels((schema, input) => {
      const span = must(input.spans[0]);
      if (schema === 'portfolio_turn_analysis') {
        return {
          analysis: {
            segments: [
              {
                id: 's-cancel',
                spanIds: [span.id],
                topic: 'Cancel meeting',
                kind: 'ACTION',
                evidenceRefs: ['business-profile'],
                action: {
                  capability: 'CANCEL_BOOKING',
                  input: {
                    meetingRef: meeting.id,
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
        return { decisions: [{ segmentId: 's-cancel', authorized: true }] };
      }
      if (schema === 'portfolio_turn_composition') {
        const act = must(input.actionResults?.[0]);
        return {
          units: [
            {
              id: 'u-cancel',
              spanIds: [span.id],
              evidenceIds: [act.evidenceId],
              text: 'Your appointment has been cancelled.',
            },
          ],
        };
      }
      return {
        replyAccepted: true,
        units: [{ id: 'u-cancel', accepted: true }],
      };
    });
    await ingestSignedBurst(app, db, webhookQueue, biz, [
      { text: 'Cancel my appointment please' },
    ]);
    await processAdmittedTurnAndDeliver(
      app,
      db,
      webhookQueue,
      outboundQueue,
      biz,
      first.conversationId,
      { deliveryStatus: 'DELIVERED' },
    );

    let afterCancelPayload: ModelTurnPayload | null = null;
    await runInfoTurn(biz, first.conversationId, 'Thank you', (input) => {
      afterCancelPayload = input;
    });
    expect(
      parseWorkflow(must<ModelTurnPayload>(afterCancelPayload)),
    ).toBeNull();
    expect(
      must<ModelTurnPayload>(afterCancelPayload).customerMeetings,
    ).toHaveLength(0);
  }, 45_000);

  it('E (P2): future offeredSlot remains retrievable and confirmable after 28 unrelated informational turns while recentDialogue stays capped at 10', async () => {
    const biz = await setupJourneyBusiness(app, db, tracker, {
      mode: 'INSTANT',
      timezone: 'Asia/Kolkata',
      customerName: 'Priya Nair',
    });
    const day = futureDayIso(3, 'Asia/Kolkata');
    const typeId = must(biz.meetingTypes[0]).id;

    // Seed Turn 1 offer in the past (>28 turns ago in clock order) so inbound/outbound timestamps never collide
    const pastBase = Math.floor(Date.now() / 1000) - 3600;
    let firstSlotRef = '';
    stubTurnModels((schema, input) => {
      const span = must(input.spans[0]);
      if (schema === 'portfolio_turn_analysis') {
        return {
          analysis: {
            segments: [
              {
                id: 's-offer-old',
                spanIds: [span.id],
                topic: 'Check availability',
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
            ],
          },
          units: [],
        };
      }
      if (schema === 'portfolio_turn_composition') {
        const read = must(input.readResults?.[0]);
        const slot =
          read.localSlots.find((s) => s.localTime === '14:00') ??
          must(read.localSlots[0]);
        firstSlotRef = must(slot.slotRef);
        return {
          units: [
            {
              id: 'u-old-offer',
              spanIds: [span.id],
              evidenceIds: [read.evidenceId],
              offeredSlotRefs: [firstSlotRef],
              text: `${day} at 14:00 IST is available.`,
            },
          ],
        };
      }
      return {
        replyAccepted: true,
        units: [{ id: 'u-old-offer', accepted: true }],
      };
    });
    const b0 = await ingestSignedBurst(app, db, webhookQueue, biz, [
      { text: 'Is 2 PM in 3 days open?', providerTimestamp: pastBase },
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

    // Run 28 completed informational turns (> 25!)
    for (let i = 1; i <= 28; i += 1) {
      stubTurnModels((schema, input) => {
        const span = must(input.spans[0]);
        if (schema === 'portfolio_turn_analysis') {
          return {
            analysis: {
              segments: [
                {
                  id: `s-i-${String(i)}`,
                  spanIds: [span.id],
                  topic: `Info ${String(i)}`,
                  kind: 'COURTESY',
                  evidenceRefs: ['assistant-identity'],
                  action: { capability: 'NO_ACTION', input: {} },
                },
              ],
            },
            units: [
              {
                id: `u-i-${String(i)}`,
                spanIds: [span.id],
                evidenceIds: ['assistant-identity'],
                text: `Info reply ${String(i)}.`,
              },
            ],
          };
        }
        return {
          replyAccepted: true,
          units: [{ id: `u-i-${String(i)}`, accepted: true }],
        };
      });
      await ingestSignedBurst(app, db, webhookQueue, biz, [
        {
          text: `Unrelated question ${String(i)}`,
          providerTimestamp: pastBase + 10 + i * 2,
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

    // Turn 30: Customer explicitly refers back to that earlier 14:00 offer and confirms
    let turn30Payload: ModelTurnPayload | null = null;
    stubTurnModels((schema, input) => {
      const span = must(input.spans[0]);
      if (schema === 'portfolio_turn_analysis') {
        turn30Payload = input;
        const survivingOffer = must(
          input.offeredSlots.find((s) => s.localTime === '14:00'),
        );
        return {
          analysis: {
            segments: [
              {
                id: 's-late-confirm',
                spanIds: [span.id],
                topic: 'Confirm earlier offered slot',
                kind: 'ACTION',
                evidenceRefs: ['business-profile'],
                action: {
                  capability: 'CONFIRM_BOOKING',
                  input: {
                    slotRef: survivingOffer.slotRef,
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
          decisions: [{ segmentId: 's-late-confirm', authorized: true }],
        };
      }
      if (schema === 'portfolio_turn_composition') {
        const act = must(input.actionResults?.[0]);
        return {
          units: [
            {
              id: 'u-late-confirm',
              spanIds: [span.id],
              evidenceIds: [act.evidenceId],
              text: `Confirmed for ${must(act.localDate)} at ${must(act.localStart)} IST.`,
            },
          ],
        };
      }
      return {
        replyAccepted: true,
        units: [{ id: 'u-late-confirm', accepted: true }],
      };
    });
    const lateSec = Math.ceil(Date.now() / 1000) + 10;
    await ingestSignedBurst(app, db, webhookQueue, biz, [
      {
        text: 'Please go ahead and confirm that 14:00 slot you offered earlier.',
        providerTimestamp: lateSec,
      },
    ]);
    const lateRes = await processAdmittedTurnAndDeliver(
      app,
      db,
      webhookQueue,
      outboundQueue,
      biz,
      conversationId,
      { deliveryStatus: 'DELIVERED' },
    );

    const capturedTurn30 = must<ModelTurnPayload>(turn30Payload);
    expect(capturedTurn30.recentDialogue).toHaveLength(10);
    expect(parseWorkflow(capturedTurn30)).toBeNull();
    expect(lateRes.turn.status).toBe('COMPLETED');
    expect(
      await db.client.portfolioMeeting.count({
        where: { clinicId: biz.clinicId, status: 'CONFIRMED' },
      }),
    ).toBe(1);
  }, 60_000);

  it('F + G: newly busy offered slot returns SLOT_UNAVAILABLE cleanly, erasure/cross-tenant isolation fail closed, worker restart & concurrent confirmation execute at most once', async () => {
    const bizA = await setupJourneyBusiness(app, db, tracker, {
      mode: 'INSTANT',
      timezone: 'UTC',
      customerName: 'Tenant A Client',
    });
    const bizB = await setupJourneyBusiness(app, db, tracker, {
      mode: 'INSTANT',
      timezone: 'UTC',
      customerName: 'Tenant B Client',
    });
    const day = futureDayIso(3, 'UTC');
    const typeA = must(bizA.meetingTypes[0]).id;
    const typeB = must(bizB.meetingTypes[0]).id;

    // 1. Availability change (F): offer 09:00 -> competing customer takes 09:00 -> explicit confirm returns SLOT_UNAVAILABLE
    const offerA = await offerSlotTurn(
      bizA,
      null,
      typeA,
      day,
      '09:00',
      '09:00 free?',
    );
    const offerASlot = await offerSlotTurn(
      bizA,
      offerA.conversationId,
      typeA,
      day,
      '10:00',
      'What about 10:00?',
    );
    const meetingsService = app.get(PortfolioMeetingsService);
    await db.client.$transaction((tx) =>
      meetingsService.requestInTransaction(
        tx,
        bizA.clinicId,
        {
          meetingTypeId: typeA,
          customerName: 'Other Client',
          customerPhone: '+14155559999',
          startsAt: `${day}T09:00:00.000Z`,
          idempotencyKey: `competing-${day}-0900-${randomUUID()}`,
        },
        { ownerConfirmed: true, customerAlreadyNotified: true },
      ),
    );

    stubTurnModels((schema, input) => {
      const span = must(input.spans[0]);
      if (schema === 'portfolio_turn_analysis') {
        const busySlot = must(
          input.offeredSlots.find((s) => s.localTime === '09:00'),
        );
        return {
          analysis: {
            segments: [
              {
                id: 's-busy',
                spanIds: [span.id],
                topic: 'Book 09:00',
                kind: 'ACTION',
                evidenceRefs: ['business-profile'],
                action: {
                  capability: 'CONFIRM_BOOKING',
                  input: {
                    slotRef: busySlot.slotRef,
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
        return { decisions: [{ segmentId: 's-busy', authorized: true }] };
      }
      if (schema === 'portfolio_turn_composition') {
        const act = must(input.actionResults?.[0]);
        expect(act.status).toBe('SLOT_UNAVAILABLE');
        return {
          units: [
            {
              id: 'u-busy',
              spanIds: [span.id],
              evidenceIds: [act.evidenceId],
              text: '09:00 UTC is no longer available.',
            },
          ],
        };
      }
      return { replyAccepted: true, units: [{ id: 'u-busy', accepted: true }] };
    });
    await ingestSignedBurst(app, db, webhookQueue, bizA, [
      { text: 'Book 09:00 please' },
    ]);
    await processAdmittedTurnAndDeliver(
      app,
      db,
      webhookQueue,
      outboundQueue,
      bizA,
      offerA.conversationId,
      { deliveryStatus: 'DELIVERED' },
    );
    expect(
      await db.client.portfolioMeeting.count({
        where: { clinicId: bizA.clinicId, customerPhone: bizA.customerPhone },
      }),
    ).toBe(0);

    // 2. Concurrent confirmation on 10:00 UTC + cross-tenant slotRef check (G)
    const offerB = await offerSlotTurn(
      bizB,
      null,
      typeB,
      day,
      '10:00',
      '10:00 free?',
    );
    // Cross-tenant reference must fail closed with 0 bookings in Tenant A or B
    stubTurnModels((schema, input) => {
      const span = must(input.spans[0]);
      if (schema === 'portfolio_turn_analysis') {
        return {
          analysis: {
            segments: [
              {
                id: 's-xtenant',
                spanIds: [span.id],
                topic: 'Foreign slotRef',
                kind: 'ACTION',
                evidenceRefs: ['business-profile'],
                action: {
                  capability: 'CONFIRM_BOOKING',
                  input: {
                    slotRef: offerB.rawSlotRef,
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
              id: 'u-xtenant',
              spanIds: [span.id],
              evidenceIds: ['assistant-identity'],
              text: 'Could you share the date and time you prefer?',
            },
          ],
        };
      }
      return {
        replyAccepted: true,
        units: [{ id: 'u-xtenant', accepted: true }],
      };
    });
    await ingestSignedBurst(app, db, webhookQueue, bizA, [
      { text: 'Confirm that foreign slot' },
    ]);
    await processAdmittedTurnAndDeliver(
      app,
      db,
      webhookQueue,
      outboundQueue,
      bizA,
      offerA.conversationId,
      { deliveryStatus: 'DELIVERED' },
    );
    expect(
      await db.client.portfolioMeeting.count({
        where: { clinicId: bizA.clinicId, customerPhone: bizA.customerPhone },
      }),
    ).toBe(0);

    // Concurrent duplicate workers trying to confirm 10:00 for bizA -> executes at most once!
    const confirmScope = {
      clinicId: bizA.clinicId,
      conversationId: offerA.conversationId,
      contactId: bizA.patientId,
    };
    stubTurnModels((schema, input) => {
      const span = must(input.spans[0]);
      if (schema === 'portfolio_turn_analysis') {
        return {
          analysis: {
            segments: [
              {
                id: 's-conc',
                spanIds: [span.id],
                topic: 'Confirm 10:00',
                kind: 'ACTION',
                evidenceRefs: ['business-profile'],
                action: {
                  capability: 'CONFIRM_BOOKING',
                  input: {
                    slotRef: must(
                      input.offeredSlots.find((s) => s.localTime === '10:00'),
                    ).slotRef,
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
        return { decisions: [{ segmentId: 's-conc', authorized: true }] };
      }
      if (schema === 'portfolio_turn_composition') {
        const act = must(input.actionResults?.[0]);
        return {
          units: [
            {
              id: 'u-conc',
              spanIds: [span.id],
              evidenceIds: [act.evidenceId],
              text: `Confirmed for ${must(act.localDate)} at ${must(act.localStart)}.`,
            },
          ],
        };
      }
      return { replyAccepted: true, units: [{ id: 'u-conc', accepted: true }] };
    });
    await ingestSignedBurst(app, db, webhookQueue, bizA, [
      { text: 'Confirm 10:00 UTC' },
    ]);
    await agePendingAdmissionsForGrouping(db, bizA, offerA.conversationId);
    await db.client.$transaction((tx) =>
      new DurableTurnStore(db.client).stageAdmittedGroupInTransaction(
        tx,
        confirmScope,
        {
          quietMs: 0,
          maxWaitMs: 0,
          maxMessages: 15,
        },
      ),
    );
    await Promise.all([
      app.get(PortfolioTurnProcessorService).processNext(confirmScope),
      app.get(PortfolioTurnProcessorService).processNext(confirmScope),
    ]);
    expect(
      await db.client.portfolioMeeting.count({
        where: {
          clinicId: bizA.clinicId,
          customerPhone: bizA.customerPhone,
          status: 'CONFIRMED',
        },
      }),
    ).toBe(1);

    // 3. Worker restart reclaims expired lease and preserves legitimate continuation
    const offerBeforeRestart = await offerSlotTurn(
      bizA,
      offerA.conversationId,
      typeA,
      day,
      '11:00',
      '11:00?',
    );
    await ingestSignedBurst(app, db, webhookQueue, bizA, [
      { text: 'Yes please confirm 11:00' },
    ]);
    await agePendingAdmissionsForGrouping(db, bizA, offerA.conversationId);
    const restartStore = new DurableTurnStore(db.client);
    await db.client.$transaction((tx) =>
      restartStore.stageAdmittedGroupInTransaction(tx, confirmScope, {
        quietMs: 0,
        maxWaitMs: 0,
        maxMessages: 15,
      }),
    );
    const crashedLease = must(
      await restartStore.claim(confirmScope, 'crashed-worker', 60_000, true),
    );
    await db.client.$executeRaw(
      Prisma.sql`UPDATE conversation_turns
        SET lease_claimed_at = clock_timestamp() - interval '120 seconds',
            lease_expires_at = clock_timestamp() - interval '10 seconds'
        WHERE id = ${crashedLease.turnId}::uuid`,
    );
    let restartSawActiveOffer = false;
    stubTurnModels((schema, input) => {
      const span = must(input.spans[0]);
      if (schema === 'portfolio_turn_analysis') {
        restartSawActiveOffer =
          parseWorkflow(input)?.stage === 'AWAITING_SLOT_CONFIRMATION';
        const eleven = must(
          input.offeredSlots.find((s) => s.localTime === '11:00'),
        );
        return {
          analysis: {
            segments: [
              {
                id: 's-restart',
                spanIds: [span.id],
                topic: 'Confirm after worker restart',
                kind: 'ACTION',
                evidenceRefs: ['business-profile'],
                action: {
                  capability: 'CONFIRM_BOOKING',
                  input: {
                    slotRef: eleven.slotRef,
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
        return { decisions: [{ segmentId: 's-restart', authorized: true }] };
      }
      if (schema === 'portfolio_turn_composition') {
        const act = must(input.actionResults?.[0]);
        return {
          units: [
            {
              id: 'u-restart',
              spanIds: [span.id],
              evidenceIds: [act.evidenceId],
              text: `Confirmed for ${must(act.localDate)} at ${must(act.localStart)}.`,
            },
          ],
        };
      }
      return {
        replyAccepted: true,
        units: [{ id: 'u-restart', accepted: true }],
      };
    });
    await app.get(PortfolioTurnProcessorService).processNext(confirmScope);
    expect(restartSawActiveOffer).toBe(true);
    expect(
      await db.client.portfolioMeeting.count({
        where: {
          clinicId: bizA.clinicId,
          customerPhone: bizA.customerPhone,
          status: 'CONFIRMED',
        },
      }),
    ).toBe(2);

    // 4. Erased evidence (CustomerMemoryTombstone '*') cannot be resurrected
    await offerSlotTurn(
      bizA,
      offerA.conversationId,
      typeA,
      day,
      '12:00',
      '12:00?',
    );
    await db.client.customerMemoryTombstone.create({
      data: {
        clinicId: bizA.clinicId,
        contactId: bizA.patientId,
        field: '*',
        memoryEpoch: 1,
        actorKind: 'CUSTOMER',
        sourceWatermark: new Date(Date.now() + 60_000),
      },
    });
    let afterErasePayload: ModelTurnPayload | null = null;
    await runInfoTurn(bizA, offerA.conversationId, 'Hello', (input) => {
      afterErasePayload = input;
    });
    expect(must<ModelTurnPayload>(afterErasePayload).offeredSlots).toHaveLength(
      0,
    );
    expect(parseWorkflow(must<ModelTurnPayload>(afterErasePayload))).toBeNull();
    void offerA;
    void offerASlot;
    void offerBeforeRestart;
  }, 45_000);
});
