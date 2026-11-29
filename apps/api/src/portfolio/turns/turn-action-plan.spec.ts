import { describe, expect, it } from 'vitest';
import type { Analysis } from './analysis-contract.js';
import { orderDependencyGraph, planTurnActions } from './turn-action-plan.js';

type Action = Analysis['segments'][number]['action'];
const node = (id: string, action: Action): Analysis['segments'][number] => ({
  id,
  action,
  spanIds: [
    'sourceSpanId' in action.input ? action.input.sourceSpanId : 'source',
  ],
  topic: 'Operation',
  kind: 'ACTION',
  evidenceRefs: [],
});
const record = (
  id: string,
  field: 'businessName' | 'customerName' | 'requirement' | 'budget',
  quote: string,
  inquiryRef?: string,
) =>
  node(id, {
    capability: 'RECORD_MEMORY',
    input: {
      field,
      quote,
      sourceSpanId: 'source',
      messageId: 'message',
      startUtf16: 0,
      endUtf16: quote.length,
      ...(inquiryRef ? { inquiryRef } : {}),
    },
  });
const confirm = (id: string, slotRef: string) =>
  node(id, {
    capability: 'CONFIRM_BOOKING',
    input: { slotRef, confirmationSpanId: 'source' },
  });

describe('typed action dependency and resource planning', () => {
  it('orders a diamond deterministically without losing independent nodes', () => {
    expect(
      orderDependencyGraph([
        { id: 'end', dependsOn: ['a', 'b'] },
        { id: 'b', dependsOn: ['root'] },
        { id: 'free', dependsOn: [] },
        { id: 'root', dependsOn: [] },
        { id: 'a', dependsOn: ['root'] },
      ]),
    ).toEqual({
      ordered: ['free', 'root', 'a', 'b', 'end'],
      rejected: new Set(),
    });
  });
  it.each([
    [
      { id: 'a', dependsOn: ['b'] },
      { id: 'b', dependsOn: ['a'] },
    ],
    [
      { id: 'a', dependsOn: ['missing'] },
      { id: 'b', dependsOn: ['a'] },
    ],
    [{ id: 'a', dependsOn: ['a'] }],
    [
      { id: 'a', dependsOn: [] },
      { id: 'a', dependsOn: [] },
    ],
  ])('rejects invalid dependencies and their descendants (%j)', (...nodes) => {
    const result = orderDependencyGraph(nodes);
    expect(result.ordered).toEqual([]);
    expect(result.rejected.size).toBeGreaterThan(0);
  });
  it('allows independent singleton fields and additive objective requirements', () => {
    const plan = planTurnActions([
      record('name', 'customerName', 'Asha'),
      record('company', 'businessName', 'Orchid'),
      record('one', 'requirement', 'First', 'objective'),
      record('two', 'requirement', 'Second', 'objective'),
    ]);
    expect(plan.rejected.size).toBe(0);
    expect(plan.ordered).toHaveLength(4);
  });
  it('rejects competing singleton writes while preserving unrelated operations', () => {
    const plan = planTurnActions([
      record('a', 'businessName', 'Orchid'),
      record('b', 'businessName', 'Lotus'),
      record('name', 'customerName', 'Asha'),
    ]);
    expect(plan.rejected).toEqual(new Set(['a', 'b']));
    expect(plan.ordered.map(({ id }) => id)).toEqual(['name']);
  });
  it('keeps singleton values in distinct objectives isolated', () => {
    expect(
      planTurnActions([
        record('a', 'budget', '400', 'objective-a'),
        record('b', 'budget', '900', 'objective-b'),
      ]).ordered,
    ).toHaveLength(2);
  });
  it('rejects conflicting corrections/erasure for the same fact', () => {
    const plan = planTurnActions([
      node('correct', {
        capability: 'CORRECT_MEMORY',
        input: {
          factRef: 'fact',
          sourceSpanId: 'source',
          messageId: 'message',
          startUtf16: 0,
          endUtf16: 4,
          quote: 'Name',
        },
      }),
      node('erase', {
        capability: 'ERASE_MEMORY',
        input: { factRef: 'fact', confirmationSpanId: 'source' },
      }),
    ]);
    expect(plan.rejected).toEqual(new Set(['correct', 'erase']));
  });
  it('requires clarification for erase-all plus new memory/objective writes', () => {
    expect(
      planTurnActions([
        node('erase', {
          capability: 'ERASE_CONTACT_MEMORY',
          input: { confirmationSpanId: 'source' },
        }),
        record('record', 'businessName', 'Orchid'),
      ]).ordered,
    ).toEqual([]);
  });
  it('orders inquiry creation before its typed dependent record', () => {
    const child = node('child', {
      capability: 'RECORD_MEMORY',
      input: {
        field: 'requirement',
        objectiveSegmentRef: 'parent',
        sourceSpanId: 'source',
        messageId: 'message',
        startUtf16: 0,
        endUtf16: 4,
        quote: 'Need',
      },
    });
    expect(
      planTurnActions([
        child,
        node('parent', {
          capability: 'CREATE_INQUIRY',
          input: { sourceSpanId: 'source', subject: 'New objective' },
        }),
      ]).ordered.map(({ id }) => id),
    ).toEqual(['parent', 'child']);
    expect(planTurnActions([child]).rejected.has('child')).toBe(true);
  });
  it('does not assign the same source to two objectives', () => {
    const first = node('first', {
      capability: 'CREATE_INQUIRY',
      input: { sourceSpanId: 'source', subject: 'One project' },
    });
    const second = node('second', {
      capability: 'CREATE_INQUIRY',
      input: { sourceSpanId: 'source', subject: 'Another project' },
    });
    expect(planTurnActions([first, second]).ordered).toEqual([]);
    expect(
      planTurnActions([
        first,
        node('update', {
          capability: 'UPDATE_INQUIRY',
          input: { sourceSpanId: 'source', objectiveRef: 'existing' },
        }),
      ]).ordered,
    ).toEqual([]);
  });
  it('allows separate source appends to the same objective without guessing from titles', () => {
    expect(
      planTurnActions([
        node('a', {
          capability: 'UPDATE_INQUIRY',
          input: { sourceSpanId: 'a', objectiveRef: 'existing' },
        }),
        node('b', {
          capability: 'UPDATE_INQUIRY',
          input: { sourceSpanId: 'b', objectiveRef: 'existing' },
        }),
      ]).ordered,
    ).toHaveLength(2);
    expect(
      planTurnActions([
        node('a', {
          capability: 'CREATE_INQUIRY',
          input: { sourceSpanId: 'a', subject: 'Same title' },
        }),
        node('b', {
          capability: 'CREATE_INQUIRY',
          input: { sourceSpanId: 'b', subject: 'Same title' },
        }),
      ]).ordered,
    ).toHaveLength(2);
  });
  it.each([
    undefined,
    new Map([
      ['a', { startsAt: 0, endsAt: 20 }],
      ['b', { startsAt: 10, endsAt: 30 }],
    ]),
  ])('rejects uncertain or overlapping allocations', (slotIntervals) => {
    expect(
      planTurnActions(
        [confirm('a', 'a'), confirm('b', 'b')],
        slotIntervals ? { slotIntervals } : {},
      ).ordered,
    ).toEqual([]);
  });
  it('accepts non-overlapping known owner allocations and reads after writes', () => {
    const read = node('read', {
      capability: 'READ_AVAILABILITY',
      input: { meetingTypeRef: 'type', date: '2026-12-01' },
    });
    const plan = planTurnActions([read, confirm('a', 'a'), confirm('b', 'b')], {
      slotIntervals: new Map([
        ['a', { startsAt: 0, endsAt: 10 }],
        ['b', { startsAt: 10, endsAt: 20 }],
      ]),
    });
    expect(plan.ordered.map(({ id }) => id)).toEqual(['a', 'b', 'read']);
  });
  it('never permits cancellation and rescheduling of the same meeting', () => {
    const plan = planTurnActions([
      node('cancel', {
        capability: 'CANCEL_BOOKING',
        input: { meetingRef: 'meeting', confirmationSpanId: 'source' },
      }),
      node('move', {
        capability: 'RESCHEDULE_BOOKING',
        input: {
          meetingRef: 'meeting',
          slotRef: 'slot',
          confirmationSpanId: 'source',
        },
      }),
    ]);
    expect(plan.ordered).toEqual([]);
  });
});
