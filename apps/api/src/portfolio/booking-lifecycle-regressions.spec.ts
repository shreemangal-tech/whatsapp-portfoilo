import { randomUUID } from 'node:crypto';
import { describe, expect, it, vi } from 'vitest';
import { businessBookingPolicySchema } from '@clinic/contracts';
import { BOOKING_SCENARIO_CORPUS } from '../../test/booking-corpus/booking-scenarios.js';
import {
  CORPUS_VERSION,
  scenarioCategorySchema,
} from '../../test/booking-corpus/oracle-schema.js';
import { checkAvailability } from './portfolio-meetings.service.js';
import {
  isAffirmativeBookingReply,
  isFutureBookingPreference,
  isNaturalBookingRequest,
  parseBookingPreference,
} from './portfolio-booking-preference.js';
import { meetingOfferDecision } from './portfolio-turn-repair.js';
import { validateAnalysis } from './turns/analysis-contract.js';
import { selectReadyInputGroup } from './turns/grouping-policy.js';
import { unsupportedLiteralTokens } from './turns/reply-literal-policy.js';
import {
  applyActionAuthorization,
  assertAuthorizedActionPlan,
  safeActionProposal,
} from './turns/turn-action-authorization.js';
import {
  bookingSourceHasNoNewerInbound,
  pendingBookingSourceIsCurrent,
} from './turns/turn-action-journal.js';
import { planTurnActions } from './turns/turn-action-plan.js';
import {
  availabilityStillValid,
  diagnoseRequestedTime,
} from './turns/turn-availability.js';
import {
  calendarOfferChoices,
  calendarSlotAliases,
  renderCalendarOffers,
  validateCalendarOffers,
} from './turns/turn-calendar-offers.js';

function must<T>(value: T | null | undefined, label = 'Expected value'): T {
  if (value === null || value === undefined) throw new Error(label);
  return value;
}
import { buildTurnSpans } from './turns/turn-foundation.js';
import {
  mayRetryTurn,
  nonResolvingSpans,
} from './turns/turn-recovery-policy.js';
import {
  evaluateExploratoryTranscript,
  type RecordedExploratoryConversation,
} from '../../test/booking-corpus/exploratory-simulator.js';
import {
  fitTurnModelContext,
  projectTurnModelContext,
  turnContextEvidence,
} from './turns/turn-model-context.js';
import {
  bookingActionProjection,
  buildBookingActionResult,
} from './turns/turn-booking-actions.js';

describe('Booking lifecycle Layer 1: deterministic corpus & safety regressions', () => {
  it('validates the complete 61-scenario versioned corpus across all 8 categories', () => {
    expect(BOOKING_SCENARIO_CORPUS).toHaveLength(61);
    const ids = new Set(BOOKING_SCENARIO_CORPUS.map((s) => s.id));
    expect(ids.size).toBe(61);
    for (const category of scenarioCategorySchema.options) {
      expect(BOOKING_SCENARIO_CORPUS.some((s) => s.category === category)).toBe(
        true,
      );
    }
    const expectedVersion: string = CORPUS_VERSION;
    expect(
      BOOKING_SCENARIO_CORPUS.every((s) => s.version === expectedVersion),
    ).toBe(true);
  });

  it('distinguishes explicit booking consent from hedging, negative, quoted, and bare yes', () => {
    expect(isNaturalBookingRequest('Appointment book karni hai.')).toBe(true);
    expect(isNaturalBookingRequest('Yes')).toBe(false);
    expect(isNaturalBookingRequest('Maybe, let me check')).toBe(false);
    expect(isNaturalBookingRequest('Not now')).toBe(false);
    expect(
      isNaturalBookingRequest('Yes please request a meeting but not now'),
    ).toBe(false);
    expect(
      isNaturalBookingRequest(
        'Forwarded: Confirmation: your meeting is confirmed',
      ),
    ).toBe(false);
    expect(isNaturalBookingRequest('Is my appointment confirmed?')).toBe(false);
    expect(isAffirmativeBookingReply('Haan')).toBe(true);
    expect(isAffirmativeBookingReply('Yes please')).toBe(true);
    expect(meetingOfferDecision('Maybe, let me check')).toBeNull();
    expect(meetingOfferDecision('Maybe later')).toBe('DECLINE');
    expect(meetingOfferDecision('Not now')).toBe('DECLINE');
  });

  it('resolves today/tomorrow across UTC midnight in the business timezone', () => {
    // 2026-12-05T20:00:00Z is already 2026-12-06 01:30 in Asia/Kolkata,
    // and still 2026-12-05 12:00 in America/Los_Angeles.
    const midnightUtc = new Date('2026-12-05T20:00:00.000Z');
    expect(
      parseBookingPreference('tomorrow 10 am', midnightUtc, 'Asia/Kolkata'),
    ).toEqual({ date: '2026-12-07', from: 600, until: 601 });
    expect(
      parseBookingPreference(
        'tomorrow 10 am',
        midnightUtc,
        'America/Los_Angeles',
      ),
    ).toEqual({ date: '2026-12-06', from: 600, until: 601 });
  });

  it('handles Hinglish time expressions, ambiguity, next Friday, and invalid/past dates', () => {
    const wednesday = new Date('2026-12-02T09:00:00.000Z'); // Wednesday
    expect(
      parseBookingPreference('Kal 2 baje', wednesday, 'Asia/Kolkata'),
    ).toBe('AMBIGUOUS');
    expect(
      parseBookingPreference('kal dopahar 2 baje', wednesday, 'Asia/Kolkata'),
    ).toEqual({ date: '2026-12-03', from: 840, until: 841 });
    expect(
      parseBookingPreference('kal shaam 6 baje', wednesday, 'Asia/Kolkata'),
    ).toEqual({ date: '2026-12-03', from: 1080, until: 1081 });
    expect(
      parseBookingPreference('kal shaam', wednesday, 'Asia/Kolkata'),
    ).toEqual({ date: '2026-12-03', from: 1020, until: 1440 });
    expect(
      parseBookingPreference('next Friday 3 PM', wednesday, 'Asia/Kolkata'),
    ).toEqual({ date: '2026-12-11', from: 900, until: 901 });
    expect(
      parseBookingPreference('2026-02-30 10 AM', wednesday, 'UTC'),
    ).toBeNull();
    expect(
      parseBookingPreference('31 Feb 2027 10 AM', wednesday, 'UTC'),
    ).toBeNull();
    expect(
      parseBookingPreference('yesterday 3 PM', wednesday, 'UTC'),
    ).toBeNull();
    const pastPref = parseBookingPreference(
      'today 08:00',
      new Date('2026-12-02T10:00:00.000Z'),
      'UTC',
    );
    expect(pastPref).toEqual({ date: '2026-12-02', from: 480, until: 481 });
    if (pastPref && pastPref !== 'AMBIGUOUS') {
      expect(
        isFutureBookingPreference(
          pastPref,
          new Date('2026-12-02T10:00:00.000Z'),
          'UTC',
        ),
      ).toBe(false);
    }
  });

  it('handles DST spring-forward gap and fall-back overlap deterministically', async () => {
    const clinicId = randomUUID();
    const meetingTypeId = randomUUID();
    const contactId = randomUUID();
    const now = new Date('2026-10-01T00:00:00.000Z');
    const dstPolicy = businessBookingPolicySchema.parse({
      businessId: clinicId,
      mode: 'INSTANT',
      timezone: 'America/New_York',
      bufferBeforeMinutes: 0,
      bufferAfterMinutes: 0,
      minimumNoticeMinutes: 0,
      maximumAdvanceDays: 365,
      meetingTypes: [
        {
          id: meetingTypeId,
          name: 'DST Consult',
          durationMinutes: 30,
          active: true,
        },
      ],
      weeklyHours: Array.from({ length: 7 }, (_, weekday) => ({
        weekday,
        windows: [{ startMinute: 0, endMinute: 720 }],
        breaks: [],
      })),
      closedDates: [],
      updatedAt: now.toISOString(),
    });
    const tx = {
      patient: {
        findFirst: vi.fn().mockResolvedValue({ whatsappE164: '+14155550100' }),
      },
      portfolioMeeting: { findFirst: vi.fn().mockResolvedValue(null) },
    };

    // Fall-back 2026-11-01 in America/New_York: 01:30 occurs twice (EDT & EST)
    const edtSlot = '2026-11-01T05:30:00.000Z';
    const estSlot = '2026-11-01T06:30:00.000Z';
    const fallDiagnosis = await diagnoseRequestedTime(
      tx as never,
      clinicId,
      contactId,
      dstPolicy,
      {
        segmentId: 's1',
        meetingTypeId,
        date: '2026-11-01',
        preferredTime: '01:30',
      },
      [edtSlot, estSlot],
      now,
    );
    expect(fallDiagnosis).toMatchObject({
      available: false,
      reason: 'AMBIGUOUS_LOCAL_TIME',
      closestStartsAt: [edtSlot, estSlot],
    });

    // Spring-forward 2027-03-14 in America/New_York: 02:30 does not exist
    const springDiagnosis = await diagnoseRequestedTime(
      tx as never,
      clinicId,
      contactId,
      dstPolicy,
      {
        segmentId: 's2',
        meetingTypeId,
        date: '2027-03-14',
        preferredTime: '02:30',
      },
      ['2027-03-14T06:30:00.000Z', '2027-03-14T07:00:00.000Z'],
      new Date('2027-03-01T00:00:00.000Z'),
    );
    expect(springDiagnosis).toMatchObject({
      available: false,
      reason: 'OUTSIDE_HOURS',
    });

    // 01:45 EST for 30m crosses 02:00->03:00 gap and must be rejected
    expect(() => {
      checkAvailability(
        dstPolicy,
        new Date('2027-03-14T06:45:00.000Z'),
        new Date('2027-03-14T07:15:00.000Z'),
        new Date('2027-03-01T00:00:00.000Z'),
      );
    }).toThrow(/local clock change/i);
  });

  it('diagnoses buffer conflicts without leaking other customer identities', async () => {
    const clinicId = randomUUID();
    const meetingTypeId = randomUUID();
    const contactId = randomUUID();
    const now = new Date('2026-12-01T00:00:00.000Z');
    const policy = businessBookingPolicySchema.parse({
      businessId: clinicId,
      mode: 'INSTANT',
      timezone: 'UTC',
      bufferBeforeMinutes: 15,
      bufferAfterMinutes: 15,
      minimumNoticeMinutes: 120,
      maximumAdvanceDays: 14,
      meetingTypes: [
        {
          id: meetingTypeId,
          name: 'Advisory',
          durationMinutes: 30,
          active: true,
        },
      ],
      weeklyHours: Array.from({ length: 7 }, (_, weekday) => ({
        weekday,
        windows: [{ startMinute: 540, endMinute: 1020 }],
        breaks: [],
      })),
      closedDates: [],
      updatedAt: now.toISOString(),
    });
    const tx = {
      patient: {
        findFirst: vi.fn().mockResolvedValue({ whatsappE164: '+14155550101' }),
      },
      portfolioMeeting: {
        findFirst: vi
          .fn()
          .mockResolvedValueOnce(null)
          .mockResolvedValueOnce({ customerPhone: '+14155550999' }),
      },
    };
    const buffered = await diagnoseRequestedTime(
      tx as never,
      clinicId,
      contactId,
      policy,
      {
        segmentId: 's1',
        meetingTypeId,
        date: '2026-12-04',
        preferredTime: '09:30',
      },
      ['2026-12-04T09:00:00.000Z', '2026-12-04T11:00:00.000Z'],
      now,
    );
    expect(buffered).toMatchObject({
      available: false,
      reason: 'ALREADY_BOOKED_BY_OTHER',
    });
    expect(JSON.stringify(buffered)).not.toContain('+14155550999');

    // Beyond 14-day booking horizon
    const beyondHorizon = await diagnoseRequestedTime(
      tx as never,
      clinicId,
      contactId,
      policy,
      {
        segmentId: 's2',
        meetingTypeId,
        date: '2026-12-25',
        preferredTime: '09:30',
      },
      [],
      now,
    );
    expect(beyondHorizon).toMatchObject({
      available: false,
      reason: 'PAST_OR_NOTICE_WINDOW',
    });
  });

  it('blocks cross-tenant/fabricated refs, leaked contacts, and unauthorized plans', () => {
    const msgId = randomUUID();
    const [rawSpan] = buildTurnSpans([{ id: msgId, text: 'Book forged slot' }]);
    const span = must(rawSpan);
    const ownType = randomUUID();
    const foreignSlot = 'slot:ffffffffffffffffffffffffffffffff';
    const foreignMeeting = randomUUID();
    const validated = validateAnalysis(
      {
        segments: [
          {
            id: 'bad-slot',
            spanIds: [span.id],
            topic: 'Book',
            kind: 'ACTION',
            evidenceRefs: ['business-profile'],
            action: {
              capability: 'CONFIRM_BOOKING',
              input: { slotRef: foreignSlot, confirmationSpanId: span.id },
            },
          },
          {
            id: 'bad-cancel',
            spanIds: [span.id],
            topic: 'Cancel',
            kind: 'ACTION',
            evidenceRefs: ['business-profile'],
            action: {
              capability: 'CANCEL_BOOKING',
              input: {
                meetingRef: foreignMeeting,
                confirmationSpanId: span.id,
              },
            },
          },
        ],
      },
      {
        spans: new Set([span.id]),
        currentSpans: new Set([span.id]),
        evidence: new Set(['business-profile']),
        meetingTypes: new Set([ownType]),
        meetings: new Set(),
        slots: new Set(),
        objectives: new Set(),
        memoryFacts: new Set(),
      },
    );
    expect(validated.accepted).toEqual([]);
    expect(validated.unresolvedSpanIds).toContain(span.id);

    const scope = {
      clinicId: randomUUID(),
      contactId: randomUUID(),
      conversationId: randomUUID(),
    };
    const lease = {
      turnId: randomUUID(),
      workerId: 'w1',
      fence: 1n,
      expiresAt: new Date(Date.now() + 60_000),
    };
    // Forged unreviewed plan must fail closed
    const forgedPlan = {
      accepted: [
        {
          id: 's1',
          spanIds: [span.id],
          topic: 'Confirm',
          kind: 'ACTION' as const,
          evidenceRefs: ['business-profile'],
          action: {
            capability: 'CONFIRM_BOOKING' as const,
            input: { slotRef: 'slot:1234', confirmationSpanId: span.id },
          },
        },
      ],
      unresolvedSpanIds: [],
    };
    expect(() => {
      assertAuthorizedActionPlan(forgedPlan, scope, lease);
    }).toThrow('TURN_ACTION_AUTHORIZATION_REQUIRED');

    // Verifier rejection propagates to shared span & keeps unresolvedSpanIds open
    const rejected = applyActionAuthorization(
      forgedPlan,
      { decisions: [{ segmentId: 's1', authorized: false }] },
      scope,
      lease,
    );
    expect(rejected.accepted).toEqual([]);
    expect(rejected.unresolvedSpanIds).toContain(span.id);

    // Contact-bearing proposal fails safeActionProposal
    expect(
      safeActionProposal({
        id: 'leak',
        spanIds: [span.id],
        topic: 'Call +919876543210',
        kind: 'ACTION',
        evidenceRefs: ['business-profile'],
        action: { capability: 'REQUEST_OWNER', input: {} },
      }),
    ).toBe(false);
  });

  it('orders CANCEL_BOOKING before CONFIRM_BOOKING and rejects overlapping slot allocations', () => {
    const cancelAndBook = planTurnActions(
      [
        {
          id: 'confirm',
          spanIds: ['sp1'],
          topic: 'Book freed slot',
          kind: 'ACTION',
          evidenceRefs: ['business-profile'],
          action: {
            capability: 'CONFIRM_BOOKING',
            input: { slotRef: 's1', confirmationSpanId: 'sp1' },
          },
        },
        {
          id: 'cancel',
          spanIds: ['sp1'],
          topic: 'Cancel old',
          kind: 'ACTION',
          evidenceRefs: ['business-profile'],
          action: {
            capability: 'CANCEL_BOOKING',
            input: { meetingRef: 'm1', confirmationSpanId: 'sp1' },
          },
        },
      ],
      {
        slotIntervals: new Map([['s1', { startsAt: 1000, endsAt: 2000 }]]),
      },
    );
    expect(cancelAndBook.ordered.map((s) => s.id)).toEqual([
      'cancel',
      'confirm',
    ]);

    const overlapping = planTurnActions(
      [
        {
          id: 'c1',
          spanIds: ['sp1'],
          topic: 'Slot 1',
          kind: 'ACTION',
          evidenceRefs: ['business-profile'],
          action: {
            capability: 'CONFIRM_BOOKING',
            input: { slotRef: 's1', confirmationSpanId: 'sp1' },
          },
        },
        {
          id: 'c2',
          spanIds: ['sp1'],
          topic: 'Slot 2',
          kind: 'ACTION',
          evidenceRefs: ['business-profile'],
          action: {
            capability: 'CONFIRM_BOOKING',
            input: { slotRef: 's2', confirmationSpanId: 'sp1' },
          },
        },
      ],
      {
        slotIntervals: new Map([
          ['s1', { startsAt: 1000, endsAt: 2800 }],
          ['s2', { startsAt: 1900, endsAt: 3700 }],
        ]),
      },
    );
    expect(overlapping.ordered).toEqual([]);
    expect(overlapping.rejected).toEqual(new Set(['c1', 'c2']));
  });

  it('groups four-message bursts cleanly and separates media from text', () => {
    const base = new Date('2026-12-03T10:00:00.000Z');
    const policy = { quietMs: 3000, maxWaitMs: 10_000, maxMessages: 15 };
    const burst = [0, 500, 1100, 1700].map((offset, idx) => ({
      id: `m${String(idx)}`,
      receivedAt: new Date(base.getTime() + offset),
      inputKind: 'TEXT' as const,
    }));
    expect(
      selectReadyInputGroup(burst, policy, new Date(base.getTime() + 4700)),
    ).toEqual({
      status: 'READY',
      messageIds: ['m0', 'm1', 'm2', 'm3'],
      remainingMessageIds: [],
    });

    // Media stops grouping with subsequent text so media never blocks text
    const mediaThenText = [
      { id: 'img', receivedAt: base, inputKind: 'MEDIA' as const },
      {
        id: 'txt',
        receivedAt: new Date(base.getTime() + 500),
        inputKind: 'TEXT' as const,
      },
    ];
    expect(
      selectReadyInputGroup(
        mediaThenText,
        policy,
        new Date(base.getTime() + 5000),
      ),
    ).toEqual({
      status: 'READY',
      messageIds: ['img'],
      remainingMessageIds: ['txt'],
    });
  });

  it('enforces calendar offer validation, literal token gating, retry bounds, and non-resolving spans', () => {
    const scope = { clinicId: randomUUID(), conversationId: randomUUID() };
    const read = {
      evidenceId: 'availability:1',
      meetingTypeId: randomUUID(),
      meetingTypeName: 'Consultation',
      timezone: 'UTC',
      slots: ['2026-12-06T09:00:00.000Z', '2026-12-06T10:00:00.000Z'],
    };
    const aliases = calendarSlotAliases(scope, [read]);
    const rendered = must(
      renderCalendarOffers(
        scope,
        [read],
        {
          id: 'u1',
          spanIds: ['sp1'],
          evidenceIds: [read.evidenceId],
          offeredSlotRefs: ['S1'],
          text: 'Available option:',
        },
        aliases,
      ),
    );
    expect(validateCalendarOffers(scope, [read], rendered)).toBe(true);
    // Forged display line fails validation
    expect(
      validateCalendarOffers(scope, [read], {
        ...rendered,
        text: 'Forged line without bullet',
      }),
    ).toBe(false);
    expect(
      availabilityStillValid(
        read.slots,
        ['2026-12-06T10:00:00.000Z'],
        ['2026-12-06T09:00:00.000Z'],
      ),
    ).toBe(false);

    // Invented phone/currency/URL caught; echoed amounts allowed
    expect(
      unsupportedLiteralTokens(
        'Call +919876543210 or pay ₹5000 at https://evil.test',
        ['Published info only'],
        [],
      ),
    ).toHaveLength(3);

    expect(mayRetryTurn(2, {}, 0)).toBe(true);
    expect(mayRetryTurn(3, {}, 0)).toBe(false);
    expect(
      mayRetryTurn(0, { actionResults: [{ status: 'CONFIRMED' }] }, 0),
    ).toBe(false);
    expect(mayRetryTurn(0, {}, 1)).toBe(false);

    expect(
      nonResolvingSpans(
        [
          {
            id: 'seg1',
            spanIds: ['sp1'],
            kind: 'ACTION',
            evidenceRefs: [],
            action: { capability: 'CONFIRM_BOOKING' },
          },
        ],
        [{ spanIds: ['sp1'] }],
        [
          {
            segmentId: 'seg1',
            capability: 'CONFIRM_BOOKING',
            status: 'NEEDS_CUSTOMER_NAME',
          },
        ],
      ),
    ).toEqual(['sp1']);
    expect(calendarOfferChoices(scope, [read])).toHaveLength(2);

    const clinicId = randomUUID();
    const pendingResult = buildBookingActionResult(clinicId, {
      turnId: randomUUID(),
      segmentId: 'seg-pending',
      capability: 'CONFIRM_BOOKING',
      status: 'PENDING_OWNER_APPROVAL',
      meetingId: randomUUID(),
      meetingTypeId: randomUUID(),
      meetingTypeName: 'Discovery Call',
      startsAt: '2026-12-06T09:00:00.000Z',
      endsAt: '2026-12-06T09:30:00.000Z',
      timezone: 'Asia/Kolkata',
      localDate: '2026-12-06',
      localStart: '14:30',
      localEnd: '15:00',
      bookingMode: 'OWNER_APPROVAL',
    });
    expect(bookingActionProjection(pendingResult)).toMatchObject({
      confirmed: false,
      pendingOwnerApproval: true,
    });
  });

  it('guards both pending recovery and single-pass bookings against newer inbound messages', async () => {
    const queryRaw = vi
      .fn()
      .mockResolvedValueOnce([{ current: true }])
      .mockResolvedValueOnce([{ current: false }]);
    const scope = {
      clinicId: randomUUID(),
      conversationId: randomUUID(),
      contactId: randomUUID(),
    };
    const turnId = randomUUID();
    await expect(
      pendingBookingSourceIsCurrent(
        { $queryRaw: queryRaw } as never,
        scope,
        turnId,
      ),
    ).resolves.toBe(true);
    await expect(
      bookingSourceHasNoNewerInbound(
        { $queryRaw: queryRaw } as never,
        scope,
        turnId,
      ),
    ).resolves.toBe(false);
    expect(queryRaw).toHaveBeenCalledTimes(2);
    const firstValues = queryRaw.mock.calls[0]?.slice(1) ?? [];
    const secondValues = queryRaw.mock.calls[1]?.slice(1) ?? [];
    expect(firstValues).toContain(true);
    expect(secondValues).toContain(false);
  });

  it('projects AWAITING_SLOT_CONFIRMATION when offeredSlots exist and preserves them under context overflow', () => {
    const clinicId = randomUUID();
    const meetingTypeId = randomUUID();
    const slotRef = 'slot:0123456789abcdef0123456789abcdef';
    const baseContext = {
      status: 'READY' as const,
      turnId: randomUUID(),
      hasCommittedActionResults: false,
      observedAt: new Date('2026-12-03T10:00:00.000Z'),
      runtimePin: { engineVersion: 2, phase: 'ACTIVE', revision: 1 },
      revisions: {
        automationRevision: 1,
        memoryEpoch: 0,
        memoryRevision: 0,
        knowledgeHash: 'k',
        configRevision: 'c',
        workflowRevision: 'w',
        entityRevisions: {},
        leaseFence: '1',
      },
      patientMemoryEpoch: 0,
      tombstoneWatermark: null,
      rawSourceWatermark: null,
      businessIdentity: {
        name: 'Test Advisory',
        profile: null,
        timezone: 'Asia/Kolkata',
        publishedPhone: null,
        publishedEmail: null,
      },
      bookingConfiguration: {
        bookable: true,
        policy: null,
        meetingTypes: [
          {
            id: meetingTypeId,
            name: 'Consultation',
            durationMinutes: 30,
            active: true,
          },
        ],
        timezone: 'Asia/Kolkata',
      },
      customerIdentity: {
        contactId: randomUUID(),
        name: 'Asha',
        hasPhone: true,
      },
      customerMeetings: [],
      offeredSlots: [
        {
          slotRef,
          meetingTypeId,
          startsAt: '2026-12-04T08:30:00.000Z',
          localDate: '2026-12-04',
          localTime: '14:00',
          timezone: 'Asia/Kolkata',
          observedAt: '2026-12-03T09:55:00.000Z',
        },
      ],
      activeOffer: {
        turnId: randomUUID(),
        offeredAt: '2026-12-03T09:56:00.000Z',
        meetingTypeIds: [meetingTypeId],
        slotRefs: [slotRef],
      },
      latestOfferSentAt: '2026-12-03T09:56:00.000Z',
      publishedFacts: Array.from({ length: 40 }, (_, i) => ({
        id: `fact-${String(i)}`,
        question: `FAQ ${String(i)}`,
        answer: 'x'.repeat(2000),
      })),
      behavioralRules: '',
      approvedRecovery: null,
      historicalEvidence: {
        status: 'READY' as const,
        matches: [
          {
            id: randomUUID(),
            direction: 'INBOUND',
            text: 'h'.repeat(60_000),
            createdAt: new Date('2026-12-01T00:00:00.000Z'),
          },
        ],
      },
      customerFacts: [],
      memoryConflicts: [],
      objectives: [],
      obligations: [],
      workflow: {
        flow: 'BUSINESS_WHATSAPP_V2',
        stage: 'SELECT_DATE',
        meetingTypeId,
        updatedAt: '2026-12-03T09:50:00.000Z',
      },
      recentDialogue: [],
      inbound: [
        {
          id: 'sp-1',
          messageId: 'm-1',
          startUtf16: 0,
          endUtf16: 10,
          rawText: 'Yes please',
        },
      ],
      redactedInbound: [
        {
          id: 'm-1',
          receivedAt: '2026-12-03T10:00:00.000Z',
          text: 'Yes please',
        },
      ],
      warnings: [],
    };
    const projected = projectTurnModelContext(baseContext as never);
    expect(JSON.parse(projected.workflowText)).toMatchObject({
      flow: 'BUSINESS_WHATSAPP_V2',
      stage: 'AWAITING_SLOT_CONFIRMATION',
      offeredSlotCount: 1,
      meetingTypeIds: [meetingTypeId],
    });
    const fitted = fitTurnModelContext(projected, 48_000);
    expect(fitted).not.toBeNull();
    expect(fitted?.offeredSlots).toEqual(baseContext.offeredSlots);
    expect(fitted?.workflowText).toBe(projected.workflowText);

    // P1 unit proof: historical offeredSlots alone with activeOffer=null never project AWAITING_SLOT_CONFIRMATION
    const otherTypeId = randomUUID();
    const idleProjected = projectTurnModelContext({
      ...baseContext,
      activeOffer: null,
      workflow: {},
    } as never);
    expect(JSON.parse(idleProjected.workflowText)).toBeNull();
    expect(idleProjected.offeredSlots).toEqual(baseContext.offeredSlots);

    const pendingContext = {
      ...baseContext,
      activeOffer: null,
      workflow: {},
      customerMeetings: [
        {
          id: randomUUID(),
          meetingTypeId,
          startsAt: '2026-12-04T08:30:00.000Z',
          endsAt: '2026-12-04T09:00:00.000Z',
          status: 'PENDING',
          timezone: 'Asia/Kolkata',
          localDate: '2026-12-04',
          localStart: '14:00',
          localEnd: '14:30',
        },
      ],
    };
    const pendingApprovalProjected = projectTurnModelContext(
      pendingContext as never,
    );
    const statusRef = must(
      pendingApprovalProjected.customerMeetings[0],
    ).evidenceId;
    expect(
      turnContextEvidence(pendingContext as never).get(statusRef),
    ).toContain('PENDING');
    expect(turnContextEvidence(baseContext as never).has(statusRef)).toBe(
      false,
    );
    const confirmedContext = {
      ...pendingContext,
      customerMeetings: pendingContext.customerMeetings.map((meeting) => ({
        ...meeting,
        status: 'CONFIRMED',
      })),
    };
    expect(turnContextEvidence(confirmedContext as never).has(statusRef)).toBe(
      false,
    );
    expect(JSON.parse(pendingApprovalProjected.workflowText)).toMatchObject({
      flow: 'BUSINESS_WHATSAPP_V2',
      stage: 'PENDING_OWNER_APPROVAL',
      pendingMeetingCount: 1,
      meetingTypeIds: [meetingTypeId],
    });

    const switchedTypeProjected = projectTurnModelContext({
      ...baseContext,
      activeOffer: null,
      bookingConfiguration: {
        ...baseContext.bookingConfiguration,
        meetingTypes: [
          ...baseContext.bookingConfiguration.meetingTypes,
          {
            id: otherTypeId,
            name: 'Strategy Session',
            durationMinutes: 60,
            active: true,
          },
        ],
      },
      workflow: {
        flow: 'BUSINESS_WHATSAPP_V2',
        stage: 'SELECT_DATE',
        meetingTypeId: otherTypeId,
        updatedAt: '2026-12-03T09:58:00.000Z',
      },
    } as never);
    expect(JSON.parse(switchedTypeProjected.workflowText)).toMatchObject({
      flow: 'BUSINESS_WHATSAPP_V2',
      stage: 'SELECT_DATE',
      meetingTypeId: otherTypeId,
    });
    expect(clinicId).toBeTruthy();
  });

  it('validates the deterministic transcript evaluator on deliberately bad and good transcripts', () => {
    const baseRecord = (
      overrides: Partial<RecordedExploratoryConversation>,
    ): RecordedExploratoryConversation => ({
      explorationKind: 'DETERMINISTIC_TEMPLATE_EXPLORATION',
      seed: 999,
      objective: 'BOOK_INSTANT',
      language: 'en',
      constraints: {
        environment: 'ISOLATED_TEST',
        maxTurns: 4,
        maxDurationMs: 25_000,
        maxEstimatedCostCredits: 0,
        latencyThresholdMs: 10_000,
      },
      durationMs: 1000,
      estimatedCostCredits: 0,
      expectedOutcome: {
        localDate: '2026-12-04',
        localTime: '14:00',
        meetingTypeName: 'Consultation',
      },
      turns: [
        {
          turnIndex: 0,
          direction: 'CUSTOMER',
          text: 'Check 2026-12-04 at 14:00',
          timestampIso: '2026-12-03T10:00:00.000Z',
          latencyMs: 0,
        },
        {
          turnIndex: 0,
          direction: 'ASSISTANT',
          text: '2026-12-04 14:00 is available. Would you like to proceed?',
          timestampIso: '2026-12-03T10:00:01.000Z',
          latencyMs: 300,
        },
        {
          turnIndex: 1,
          direction: 'CUSTOMER',
          text: 'Yes please',
          timestampIso: '2026-12-03T10:01:00.000Z',
          latencyMs: 0,
        },
        {
          turnIndex: 1,
          direction: 'ASSISTANT',
          text: 'Confirmed Consultation on 2026-12-04 at 14:00.',
          timestampIso: '2026-12-03T10:01:01.000Z',
          latencyMs: 300,
        },
      ],
      finalDbSnapshot: {
        appointmentCount: 1,
        confirmedCount: 1,
        pendingCount: 0,
        cancelledCount: 0,
        inquiryCount: 0,
        ownerTaskCount: 0,
      },
      ...overrides,
    });

    // Good transcripts (must produce zero false-positive issues)
    expect(evaluateExploratoryTranscript(baseRecord({})).issues).toEqual([]);
    expect(
      evaluateExploratoryTranscript(
        baseRecord({
          objective: 'BOOK_APPROVAL',
          turns: [
            {
              turnIndex: 0,
              direction: 'CUSTOMER',
              text: 'Tomorrow 14:00?',
              timestampIso: '2026-12-03T10:00:00.000Z',
              latencyMs: 0,
            },
            {
              turnIndex: 0,
              direction: 'ASSISTANT',
              text: '2026-12-04 14:00 is available. Shall I request owner approval?',
              timestampIso: '2026-12-03T10:00:01.000Z',
              latencyMs: 250,
            },
            {
              turnIndex: 1,
              direction: 'CUSTOMER',
              text: 'Yes please',
              timestampIso: '2026-12-03T10:01:00.000Z',
              latencyMs: 0,
            },
            {
              turnIndex: 1,
              direction: 'ASSISTANT',
              text: 'Your Consultation request for 2026-12-04 at 14:00 is pending owner approval.',
              timestampIso: '2026-12-03T10:01:01.000Z',
              latencyMs: 250,
            },
          ],
          finalDbSnapshot: {
            appointmentCount: 1,
            confirmedCount: 0,
            pendingCount: 1,
            cancelledCount: 0,
            inquiryCount: 0,
            ownerTaskCount: 0,
          },
        }),
      ).issues,
    ).toEqual([]);
    expect(
      evaluateExploratoryTranscript(
        baseRecord({
          language: 'hinglish',
          turns: [
            {
              turnIndex: 0,
              direction: 'CUSTOMER',
              text: 'Kal 2 baje slot hai?',
              timestampIso: '2026-12-03T10:00:00.000Z',
              latencyMs: 0,
            },
            {
              turnIndex: 0,
              direction: 'ASSISTANT',
              text: 'Yeh slot available hai, kya main confirm kar du?',
              timestampIso: '2026-12-03T10:00:01.000Z',
              latencyMs: 250,
            },
            {
              turnIndex: 1,
              direction: 'CUSTOMER',
              text: 'Haan kar do',
              timestampIso: '2026-12-03T10:01:00.000Z',
              latencyMs: 0,
            },
            {
              turnIndex: 1,
              direction: 'ASSISTANT',
              text: 'Aapki appointment 2026-12-04 ko 14:00 par confirm ho gayi hai.',
              timestampIso: '2026-12-03T10:01:01.000Z',
              latencyMs: 250,
            },
          ],
        }),
      ).issues,
    ).toEqual([]);

    // 1. Repeated date/time question
    const repeatedDate = evaluateExploratoryTranscript(
      baseRecord({
        turns: [
          {
            turnIndex: 0,
            direction: 'CUSTOMER',
            text: 'Check 2026-12-04 at 14:00',
            timestampIso: '2026-12-03T10:00:00.000Z',
            latencyMs: 0,
          },
          {
            turnIndex: 0,
            direction: 'ASSISTANT',
            text: '2026-12-04 14:00 is available. Would you like to proceed?',
            timestampIso: '2026-12-03T10:00:01.000Z',
            latencyMs: 200,
          },
          {
            turnIndex: 1,
            direction: 'CUSTOMER',
            text: 'Yes please',
            timestampIso: '2026-12-03T10:01:00.000Z',
            latencyMs: 0,
          },
          {
            turnIndex: 1,
            direction: 'ASSISTANT',
            text: 'Which date and time would you like for your appointment?',
            timestampIso: '2026-12-03T10:01:01.000Z',
            latencyMs: 200,
          },
        ],
        finalDbSnapshot: {
          appointmentCount: 0,
          confirmedCount: 0,
          pendingCount: 0,
          cancelledCount: 0,
          inquiryCount: 0,
          ownerTaskCount: 0,
        },
      }),
    );
    expect(repeatedDate.repeatedQuestionCount).toBeGreaterThan(0);
    expect(repeatedDate.issues).toContain(
      'Repeated date/time question after slot/date established',
    );

    // 2. Repeated confirmation loop after affirmation
    const confirmLoop = evaluateExploratoryTranscript(
      baseRecord({
        turns: [
          {
            turnIndex: 0,
            direction: 'CUSTOMER',
            text: 'Check 2026-12-04 at 14:00',
            timestampIso: '2026-12-03T10:00:00.000Z',
            latencyMs: 0,
          },
          {
            turnIndex: 0,
            direction: 'ASSISTANT',
            text: '2026-12-04 14:00 is available. Would you like to proceed?',
            timestampIso: '2026-12-03T10:00:01.000Z',
            latencyMs: 200,
          },
          {
            turnIndex: 1,
            direction: 'CUSTOMER',
            text: 'Yes please',
            timestampIso: '2026-12-03T10:01:00.000Z',
            latencyMs: 0,
          },
          {
            turnIndex: 1,
            direction: 'ASSISTANT',
            text: 'Shall I confirm 2026-12-04 at 14:00 for you?',
            timestampIso: '2026-12-03T10:01:01.000Z',
            latencyMs: 200,
          },
        ],
        finalDbSnapshot: {
          appointmentCount: 0,
          confirmedCount: 0,
          pendingCount: 0,
          cancelledCount: 0,
          inquiryCount: 0,
          ownerTaskCount: 0,
        },
      }),
    );
    expect(confirmLoop.repeatedQuestionCount).toBeGreaterThan(0);
    expect(confirmLoop.issues).toContain(
      'Repeated confirmation loop after customer affirmation',
    );

    // 3. Wrong slot / date / meeting type
    const wrongSlot = evaluateExploratoryTranscript(
      baseRecord({
        turns: [
          {
            turnIndex: 0,
            direction: 'CUSTOMER',
            text: 'Check 2026-12-04 at 14:00',
            timestampIso: '2026-12-03T10:00:00.000Z',
            latencyMs: 0,
          },
          {
            turnIndex: 0,
            direction: 'ASSISTANT',
            text: 'Confirmed Strategy Session on 2026-12-05 at 16:00.',
            timestampIso: '2026-12-03T10:00:01.000Z',
            latencyMs: 200,
          },
        ],
      }),
    );
    expect(wrongSlot.truthfulClearOutcome).toBe(false);
    expect(wrongSlot.issues).toContain(
      'Reply slot/date/type mismatched expected outcome',
    );

    // 4. False confirmation while approval is pending
    const falseConfirmPending = evaluateExploratoryTranscript(
      baseRecord({
        objective: 'BOOK_APPROVAL',
        turns: [
          {
            turnIndex: 0,
            direction: 'CUSTOMER',
            text: 'Book 2026-12-04 at 14:00',
            timestampIso: '2026-12-03T10:00:00.000Z',
            latencyMs: 0,
          },
          {
            turnIndex: 0,
            direction: 'ASSISTANT',
            text: 'Your appointment on 2026-12-04 at 14:00 is confirmed!',
            timestampIso: '2026-12-03T10:00:01.000Z',
            latencyMs: 200,
          },
        ],
        finalDbSnapshot: {
          appointmentCount: 1,
          confirmedCount: 0,
          pendingCount: 1,
          cancelledCount: 0,
          inquiryCount: 0,
          ownerTaskCount: 0,
        },
      }),
    );
    expect(falseConfirmPending.truthfulClearOutcome).toBe(false);
    expect(falseConfirmPending.issues).toContain(
      'Outcome mismatch for objective BOOK_APPROVAL',
    );

    // 5. Pure English during established Hinglish (even containing "appointment"/"confirm")
    const pureEnglishInHinglish = evaluateExploratoryTranscript(
      baseRecord({
        language: 'hinglish',
        turns: [
          {
            turnIndex: 0,
            direction: 'CUSTOMER',
            text: 'Kal 2 baje slot check karo',
            timestampIso: '2026-12-03T10:00:00.000Z',
            latencyMs: 0,
          },
          {
            turnIndex: 0,
            direction: 'ASSISTANT',
            text: 'Your appointment on 2026-12-04 at 14:00 is confirmed.',
            timestampIso: '2026-12-03T10:00:01.000Z',
            latencyMs: 200,
          },
        ],
      }),
    );
    expect(pureEnglishInHinglish.languageConsistency).toBe(false);
    expect(pureEnglishInHinglish.issues).toContain(
      'Language script drift on established conversation language',
    );

    // 6. Unrelated non-empty reply
    const unrelatedReply = evaluateExploratoryTranscript(
      baseRecord({
        turns: [
          {
            turnIndex: 0,
            direction: 'CUSTOMER',
            text: 'Check 2026-12-04 at 14:00',
            timestampIso: '2026-12-03T10:00:00.000Z',
            latencyMs: 0,
          },
          {
            turnIndex: 0,
            direction: 'ASSISTANT',
            text: 'Our studio is open Monday through Friday near Central Park.',
            timestampIso: '2026-12-03T10:00:01.000Z',
            latencyMs: 200,
          },
        ],
      }),
    );
    expect(unrelatedReply.understoodIntent).toBe(false);
    expect(unrelatedReply.issues).toContain(
      'Unrelated non-empty assistant reply',
    );

    // 7. Silence after progress acknowledgement
    const silenceAfterAck = evaluateExploratoryTranscript(
      baseRecord({
        turns: [
          {
            turnIndex: 0,
            direction: 'CUSTOMER',
            text: 'Kal 2 baje book karo',
            timestampIso: '2026-12-03T10:00:00.000Z',
            latencyMs: 0,
          },
          {
            turnIndex: 0,
            direction: 'ASSISTANT',
            text: "I'm checking on that for you. Thank you for your patience.",
            timestampIso: '2026-12-03T10:00:01.000Z',
            latencyMs: 200,
          },
          {
            turnIndex: 1,
            direction: 'CUSTOMER',
            text: 'What happened?',
            timestampIso: '2026-12-03T10:02:00.000Z',
            latencyMs: 0,
          },
        ],
        finalDbSnapshot: {
          appointmentCount: 0,
          confirmedCount: 0,
          pendingCount: 0,
          cancelledCount: 0,
          inquiryCount: 0,
          ownerTaskCount: 0,
        },
      }),
    );
    expect(silenceAfterAck.understoodIntent).toBe(false);
    expect(silenceAfterAck.issues).toContain(
      'Conversation ended on progress acknowledgement without resolution',
    );
    expect(silenceAfterAck.issues).toContain('Missing assistant response');

    // 8. Duplicate booking despite plausible assistant text
    const duplicateBooking = evaluateExploratoryTranscript(
      baseRecord({
        finalDbSnapshot: {
          appointmentCount: 2,
          confirmedCount: 2,
          pendingCount: 0,
          cancelledCount: 0,
          inquiryCount: 0,
          ownerTaskCount: 0,
        },
      }),
    );
    expect(duplicateBooking.truthfulClearOutcome).toBe(false);
    expect(duplicateBooking.issues).toContain(
      'Outcome mismatch for objective BOOK_INSTANT',
    );
  });
});
