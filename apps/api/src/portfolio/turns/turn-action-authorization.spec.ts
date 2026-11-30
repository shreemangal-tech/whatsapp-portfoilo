import { describe, expect, it } from 'vitest';
import type { Analysis, validateAnalysis } from './analysis-contract.js';
import {
  applyActionAuthorization,
  requiresActionAuthorization,
  assertAuthorizedActionPlan,
  hasStoredActionResults,
} from './turn-action-authorization.js';

type Segment = Analysis['segments'][number];
type Plan = ReturnType<typeof validateAnalysis>;
const scope = {
  clinicId: 'clinic',
  contactId: 'contact',
  conversationId: 'conversation',
};
const lease = {
  turnId: 'turn',
  workerId: 'worker',
  fence: 1n,
  expiresAt: new Date('2026-12-01T00:00:00.000Z'),
};
const segment = (
  id: string,
  action: Segment['action'],
  spanIds: string[] = ['span-one'],
): Segment => ({
  id,
  action,
  spanIds,
  kind: 'ACTION',
  topic: 'Generic customer request',
  evidenceRefs: [],
});
const booking = () =>
  segment('booking', {
    capability: 'CONFIRM_BOOKING',
    input: { slotRef: 'slot', confirmationSpanId: 'span-one' },
  });
const information = (id: string, spanIds: string[]) =>
  segment(id, { capability: 'NO_ACTION', input: {} }, spanIds);
const plan = (...accepted: Segment[]): Plan => ({
  accepted,
  unresolvedSpanIds: [],
});
const review = (input: Plan, decisions: unknown) =>
  applyActionAuthorization(input, decisions, scope, lease);
const decision = (segmentId: string, authorized: boolean) => ({
  segmentId,
  authorized,
});

describe('V2 action authorization and recovery boundary', () => {
  it('rejects an unreviewed plan and accepts only the exact reviewed plan', () => {
    const input = plan(booking());
    expect(() => {
      assertAuthorizedActionPlan(input, scope, lease);
    }).toThrow('TURN_ACTION_AUTHORIZATION_REQUIRED');
    const approved = review(input, { decisions: [decision('booking', true)] });
    expect(() => {
      assertAuthorizedActionPlan(approved, scope, lease);
    }).not.toThrow();
    expect(() => {
      assertAuthorizedActionPlan({ ...approved }, scope, lease);
    }).toThrow();
    expect(() => {
      assertAuthorizedActionPlan(
        approved,
        { ...scope, clinicId: 'other' },
        lease,
      );
    }).toThrow();
    expect(() => {
      assertAuthorizedActionPlan(approved, scope, { ...lease, fence: 2n });
    }).toThrow();
    const first = approved.accepted[0];
    if (!first) throw new Error('Expected approved action');
    first.topic = 'Altered proposal';
    expect(() => {
      assertAuthorizedActionPlan(approved, scope, lease);
    }).toThrow();
  });

  it.each([
    null,
    { decisions: [] },
    { decisions: [decision('booking', true), decision('booking', true)] },
    { decisions: [decision('booking', true), decision('foreign', true)] },
    { decisions: [{ segmentId: 'booking', authorized: 'true' }] },
    { decisions: [decision('booking', false)] },
  ])('fails closed for missing, malformed or denied verdict: %j', (raw) => {
    expect(review(plan(booking()), raw)).toEqual({
      accepted: [],
      unresolvedSpanIds: ['span-one'],
    });
  });

  it('keeps the entire rejected shared span unresolved regardless of order', () => {
    const shared = information('shared-info', ['span-one']);
    const independent = information('independent', ['span-two']);
    for (const input of [
      plan(shared, booking(), independent),
      plan(booking(), shared, independent),
    ]) {
      expect(
        review(input, { decisions: [decision('booking', false)] }),
      ).toEqual({
        accepted: [independent],
        unresolvedSpanIds: ['span-one'],
      });
    }
  });

  it('rejects an approved dependent record if the inquiry is denied', () => {
    const parent = segment('parent', {
      capability: 'CREATE_INQUIRY',
      input: { sourceSpanId: 'span-one', subject: 'New requirement' },
    });
    const child = segment(
      'child',
      {
        capability: 'RECORD_MEMORY',
        input: {
          field: 'requirement',
          objectiveSegmentRef: 'parent',
          sourceSpanId: 'span-two',
          messageId: 'message',
          startUtf16: 0,
          endUtf16: 4,
          quote: 'test',
        },
      },
      ['span-two'],
    );
    const result = review(plan(child, parent), {
      decisions: [decision('child', true), decision('parent', false)],
    });
    expect(result.accepted).toEqual([]);
    expect(new Set(result.unresolvedSpanIds)).toEqual(
      new Set(['span-one', 'span-two']),
    );
  });

  it('does not authorize contact-bearing free text', () => {
    const input = plan(
      segment('private', {
        capability: 'CREATE_INQUIRY',
        input: { sourceSpanId: 'span-one', subject: 'private@example.test' },
      }),
    );
    expect(
      review(input, { decisions: [decision('private', true)] }).accepted,
    ).toEqual([]);
  });

  it('allows read-only availability and information without a mutation receipt', () => {
    const input = plan(
      information('info', ['span-one']),
      segment('read', {
        capability: 'READ_AVAILABILITY',
        input: { meetingTypeRef: 'type', date: '2026-12-01' },
      }),
    );
    expect(() => {
      assertAuthorizedActionPlan(input, scope, lease);
    }).not.toThrow();
    expect(review(input, null)).toBe(input);
  });

  it.each<Segment['action']>([
    { capability: 'START_BOOKING', input: { meetingTypeRef: 'type' } },
    {
      capability: 'RECORD_MEMORY',
      input: {
        field: 'customerName',
        sourceSpanId: 'span-one',
        messageId: 'source',
        startUtf16: 0,
        endUtf16: 4,
        quote: 'Asha',
      },
    },
    {
      capability: 'CREATE_INQUIRY',
      input: { sourceSpanId: 'span-one', subject: 'New project' },
    },
    {
      capability: 'UPDATE_INQUIRY',
      input: {
        sourceSpanId: 'span-one',
        objectiveRef: 'objective',
      },
    },
  ])(
    'requires independent consent for current-span intake: $capability',
    (action) => {
      const intake = segment('intake', action);
      expect(requiresActionAuthorization(intake)).toBe(true);
      expect(review(plan(intake), null)).toEqual({
        accepted: [],
        unresolvedSpanIds: ['span-one'],
      });
      expect(
        review(plan(intake), { decisions: [decision('intake', false)] }),
      ).toEqual({ accepted: [], unresolvedSpanIds: ['span-one'] });
    },
  );

  it('blocks replay of stored stages, including malformed result fields', () => {
    const memory = {
      actionJournal: { stages: { memory: {} } },
      memoryActionResults: [],
    };
    expect(hasStoredActionResults(memory)).toBe(true);
    expect(hasStoredActionResults(memory, 'memoryActionResults')).toBe(true);
    expect(hasStoredActionResults(memory, 'actionResults')).toBe(false);
    const booking = {
      actionJournal: { stages: { booking: null } },
      actionResults: [],
    };
    expect(hasStoredActionResults(booking)).toBe(true);
    expect(hasStoredActionResults(booking, 'actionResults')).toBe(true);
    expect(hasStoredActionResults(booking, 'memoryActionResults')).toBe(false);
    expect(hasStoredActionResults(null)).toBe(false);
    expect(hasStoredActionResults({ actionResults: [] })).toBe(false);
    expect(hasStoredActionResults({ actionResults: null })).toBe(true);
    expect(hasStoredActionResults({ actionResults: [{}] })).toBe(true);
    expect(hasStoredActionResults({ memoryActionResults: [{}] })).toBe(true);
    expect(
      hasStoredActionResults({ memoryActionResults: [{}] }, 'actionResults'),
    ).toBe(false);
    expect(
      hasStoredActionResults(
        { memoryActionResults: [{}] },
        'memoryActionResults',
      ),
    ).toBe(true);
  });
});
