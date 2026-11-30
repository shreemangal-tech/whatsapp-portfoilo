import { describe, expect, it } from 'vitest';
import type { Analysis } from './analysis-contract.js';
import type { BookingActionResult } from './turn-booking-actions.js';
import type { MemoryActionResult } from './turn-memory-objective-actions.js';
import {
  classifyTurnFailure,
  nonResolvingSpans,
  mayRetryTurn,
} from './turn-recovery-policy.js';

describe('V2 bounded recovery policy', () => {
  it.each([
    ['START_BOOKING', 'READY', true],
    ['CONFIRM_BOOKING', 'NEEDS_CUSTOMER_NAME', true],
    ['CONFIRM_BOOKING', 'SLOT_UNAVAILABLE', true],
    ['CONFIRM_BOOKING', 'POLICY_BLOCKED', true],
    ['CONFIRM_BOOKING', 'CONFIRMED', false],
    ['CONFIRM_BOOKING', 'PENDING_OWNER_APPROVAL', false],
    ['CANCEL_BOOKING', 'NOT_FOUND', true],
    ['CANCEL_BOOKING', 'CANCELLED', false],
    ['RESCHEDULE_BOOKING', 'SLOT_UNAVAILABLE', true],
    ['RESCHEDULE_BOOKING', 'RESCHEDULED', false],
    ['CREATE_INQUIRY', 'AMBIGUOUS_OBJECTIVE', true],
    ['CREATE_INQUIRY', 'CREATED', false],
    ['UPDATE_INQUIRY', 'UPDATED', false],
    ['RECORD_MEMORY', 'MEMORY_CONFLICT', true],
    ['RECORD_MEMORY', 'REJECTED', true],
    ['RECORD_MEMORY', 'RECORDED', false],
    ['CORRECT_MEMORY', 'REJECTED', true],
    ['CORRECT_MEMORY', 'CORRECTED', false],
    ['ERASE_MEMORY', 'ERASED', false],
    ['ERASE_CONTACT_MEMORY', 'CONTACT_ERASED', false],
    ['REQUEST_OWNER', 'OWNER_NOTIFIED', false],
  ] satisfies [
    Analysis['segments'][number]['action']['capability'],
    BookingActionResult['status'] | MemoryActionResult['status'],
    boolean,
  ][])(
    'classifies actual %s/%s as non-resolving=%s',
    (capability, status, open) => {
      const segment = {
        id: 'action',
        spanIds: ['source'],
        kind: 'ACTION',
        evidenceRefs: [],
        action: { capability },
      };
      const outcome = { segmentId: segment.id, capability, status };
      expect(
        nonResolvingSpans([segment], [{ spanIds: ['source'] }], [outcome]),
      ).toEqual(open ? ['source'] : []);
      expect(nonResolvingSpans([segment], [], [outcome])).toEqual([]);
      expect(
        nonResolvingSpans(
          [segment],
          [{ spanIds: ['source'] }],
          [{ ...outcome, segmentId: 'foreign' }],
        ),
      ).toEqual([]);
    },
  );
  it('keeps only the source containing a failed intent open alongside real successful results', () => {
    const memory = {
      id: 'memory',
      spanIds: ['compound'],
      kind: 'ACTION',
      evidenceRefs: [],
      action: { capability: 'RECORD_MEMORY' },
    };
    const booking = {
      ...memory,
      id: 'booking',
      action: { capability: 'CONFIRM_BOOKING' },
    };
    const question = {
      ...memory,
      id: 'question',
      spanIds: ['independent'],
      kind: 'QUESTION',
      action: { capability: 'NO_ACTION' },
    };
    expect(
      nonResolvingSpans(
        [memory, booking, question],
        [{ spanIds: ['compound', 'independent', 'compound'] }],
        [
          {
            segmentId: 'memory',
            capability: 'RECORD_MEMORY',
            status: 'RECORDED',
          },
          {
            segmentId: 'booking',
            capability: 'CONFIRM_BOOKING',
            status: 'NEEDS_CUSTOMER_NAME',
          },
        ],
      ),
    ).toEqual(['compound']);
    expect(
      nonResolvingSpans(
        [booking],
        [{ spanIds: ['compound'] }],
        [
          {
            segmentId: 'booking',
            capability: 'RECORD_MEMORY',
            status: 'REJECTED',
          },
        ],
      ),
    ).toEqual([]);
  });
  it('classifies transient failures while leaving mutation replay to the durable gate', () => {
    const stage = 'portfolio_turn_analysis';
    expect(
      classifyTurnFailure(stage, 'transport_error', false, false),
    ).toMatchObject({
      reason: 'provider_error',
      retryable: true,
    });
    expect(classifyTurnFailure(stage, 'timeout', false, true)).toMatchObject({
      reason: 'deadline',
      retryable: true,
    });
    for (const outcome of [
      'provider_rejected',
      'invalid_response',
      'response_received',
    ] as const) {
      expect(classifyTurnFailure(stage, outcome, false, false).retryable).toBe(
        false,
      );
    }
    expect(
      classifyTurnFailure(stage, 'transport_error', true, false).retryable,
    ).toBe(true);
    expect(
      classifyTurnFailure(stage, 'rate_limited', false, false).retryable,
    ).toBe(true);
    expect(
      classifyTurnFailure(undefined, undefined, false, true).retryable,
    ).toBe(true);
    expect(
      classifyTurnFailure(
        'portfolio_turn_composition',
        'transport_error',
        true,
        false,
      ).retryable,
    ).toBe(true);
    expect(
      classifyTurnFailure(
        'portfolio_turn_verification',
        'invalid_response',
        true,
        false,
      ).reason,
    ).toBe('verification_unusable');
  });
  it('bounds retries and never requeues persisted actions or staged delivery', () => {
    expect(mayRetryTurn(0, null, 0)).toBe(true);
    expect(mayRetryTurn(1, null, 0)).toBe(true);
    expect(mayRetryTurn(2, null, 0)).toBe(true);
    expect(mayRetryTurn(3, null, 0)).toBe(false);
    expect(mayRetryTurn(0, { actionResults: [{}] }, 0)).toBe(false);
    expect(mayRetryTurn(0, { memoryActionResults: [{}] }, 0)).toBe(false);
    expect(mayRetryTurn(0, { actionResults: null }, 0)).toBe(false);
    expect(mayRetryTurn(0, null, 1)).toBe(false);
  });
  it('keeps a clarification open even when another intent on the source is answered', () => {
    const clarification: Analysis['segments'][number] = {
      id: 'clarification',
      spanIds: ['one'],
      topic: 'Missing detail',
      kind: 'CLARIFICATION',
      evidenceRefs: ['assistant-identity'],
      action: { capability: 'NO_ACTION', input: {} },
    };
    const question: Analysis['segments'][number] = {
      ...clarification,
      id: 'question',
      spanIds: ['two'],
      kind: 'QUESTION',
    };
    expect(
      nonResolvingSpans(
        [clarification, question],
        [{ spanIds: ['one', 'two'] }],
      ),
    ).toEqual(['one']);
    expect(nonResolvingSpans([clarification], [])).toEqual([]);
    expect(
      nonResolvingSpans(
        [clarification, { ...question, spanIds: ['one'] }],
        [{ spanIds: ['one'] }],
      ),
    ).toEqual(['one']);
    expect(
      nonResolvingSpans(
        [
          {
            ...clarification,
            action: { capability: 'REQUEST_OWNER', input: {} },
          },
        ],
        [{ spanIds: ['one'] }],
      ),
    ).toEqual([]);
  });
});
