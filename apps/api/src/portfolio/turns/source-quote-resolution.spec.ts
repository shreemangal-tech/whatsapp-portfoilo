import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  validateAnalysis,
  type AnalysisReferences,
} from './analysis-contract.js';
import { contactFields, objectiveFields } from './memory-policy.js';
import {
  applyActionAuthorization,
  assertAuthorizedActionPlan,
} from './turn-action-authorization.js';

interface CapturedFixture {
  synthetic: boolean;
  analysis: { segments: unknown[] };
  sources: [
    string,
    {
      messageId: string;
      startUtf16: number;
      endUtf16: number;
      rawText: string;
    },
  ][];
  evidenceIds: string[];
}
const captured = JSON.parse(
  readFileSync(
    new URL('./fixtures/captured-memory-offset-analysis.json', import.meta.url),
    'utf8',
  ),
) as CapturedFixture;

function references(text: string, start = 0): AnalysisReferences {
  return {
    spans: new Set(['source']),
    currentSpans: new Set(['source']),
    messages: new Set(['message']),
    evidence: new Set(['assistant-identity']),
    meetingTypes: new Set(),
    meetings: new Set(),
    slots: new Set(),
    objectives: new Set(['objective']),
    memoryFacts: new Set(['fact']),
    currentSourceRanges: new Map([
      [
        'source',
        {
          messageId: 'message',
          startUtf16: start,
          endUtf16: start + text.length,
          rawText: text,
        },
      ],
    ]),
  };
}
function proposal(quote: string, field = 'customerName') {
  return {
    id: 'memory',
    spanIds: ['source'],
    topic: 'Customer supplied information',
    kind: 'ACTION',
    evidenceRefs: [] as string[],
    action: {
      capability: 'RECORD_MEMORY',
      input: {
        field,
        sourceSpanId: 'source',
        messageId: 'message',
        startUtf16: 0,
        endUtf16: 1,
        quote,
      },
    },
  };
}
function capturedPlan() {
  const first = captured.sources[0];
  if (!first) throw new Error('Captured source missing');
  const refs = references(first[1].rawText);
  refs.spans = new Set(captured.sources.map(([id]) => id));
  refs.currentSpans = new Set(refs.spans);
  refs.messages = new Set(
    captured.sources.map(([, source]) => source.messageId),
  );
  refs.evidence = new Set(captured.evidenceIds);
  refs.currentSourceRanges = new Map(captured.sources);
  return validateAnalysis(captured.analysis, refs);
}

describe('Deterministic authorized source quotation resolution', () => {
  it('replays the captured failure and retains both independently reviewable memory facts', () => {
    const before = JSON.stringify(captured);
    const plan = capturedPlan();
    expect(plan.accepted).toHaveLength(3);
    expect(plan.unresolvedSpanIds).toEqual([]);
    expect(
      plan.accepted.filter((s) => s.action.capability === 'RECORD_MEMORY'),
    ).toMatchObject([
      {
        action: {
          input: {
            field: 'customerName',
            quote: 'Rahul',
            startUtf16: 11,
            endUtf16: 16,
          },
        },
      },
      {
        action: {
          input: {
            field: 'businessName',
            quote: 'ABC Fashion',
            startUtf16: 40,
            endUtf16: 51,
          },
        },
      },
    ]);
    expect(JSON.stringify(captured)).toBe(before);
  });

  it.each([
    ['My name is Alice.', 'Alice'],
    ['मेरा नाम राहुल है।', 'राहुल'],
    ['Meri company Nayi Disha hai.', 'Nayi Disha'],
    ['😊 Company 🧵 Café 👩🏽‍💻 is ready.', '🧵 Café 👩🏽‍💻'],
  ])(
    'resolves exact UTF-16 positions without language assumptions: %s',
    (text, quote) => {
      const start = 7;
      const plan = validateAnalysis(
        { segments: [proposal(quote)] },
        references(text, start),
      );
      expect(plan.accepted).toHaveLength(1);
      expect(plan.accepted[0]?.action.input).toMatchObject({
        quote,
        startUtf16: start + text.indexOf(quote),
        endUtf16: start + text.indexOf(quote) + quote.length,
      });
    },
  );

  it.each([...contactFields, ...objectiveFields])(
    'supports the existing memory field %s',
    (field) => {
      const segment = proposal('exact value', field);
      const scoped = (objectiveFields as readonly string[]).includes(field)
        ? {
            ...segment,
            action: {
              ...segment.action,
              input: { ...segment.action.input, inquiryRef: 'objective' },
            },
          }
        : segment;
      const plan = validateAnalysis(
        { segments: [scoped] },
        references('Customer states exact value.'),
      );
      expect(plan.accepted[0]?.action.input).toMatchObject({
        field,
        quote: 'exact value',
        startUtf16: 16,
        endUtf16: 27,
      });
    },
  );

  it.each([
    ['Alice and Alice', 'Alice'],
    ['aaa', 'aa'],
    ['Only Alice', 'Bob'],
    ['Cafe\u0301', 'Café'],
    ['🙂', '\ude42'],
  ])(
    'rejects repeated, fabricated, normalized or split-surrogate evidence: %s',
    (text, quote) => {
      expect(
        validateAnalysis({ segments: [proposal(quote)] }, references(text))
          .accepted,
      ).toEqual([]);
    },
  );

  it('accepts exact verified offsets for a repeated quotation', () => {
    const segment = proposal('Alice');
    segment.action.input.endUtf16 = 5;
    expect(
      validateAnalysis({ segments: [segment] }, references('Alice and Alice'))
        .accepted[0]?.action.input,
    ).toMatchObject({ startUtf16: 0, endUtf16: 5, quote: 'Alice' });
  });

  it.each([
    'foreign-message',
    'foreign-span',
    'historical-span',
    'missing-source',
    'missing-message',
    'unknown-evidence',
    'wrong-objective',
  ])('rejects unauthorized source or scope: %s', (mode) => {
    const segment = proposal('Alice');
    const refs = references('Alice supplied this.');
    if (mode === 'foreign-message') segment.action.input.messageId = 'foreign';
    if (mode === 'foreign-span') segment.action.input.sourceSpanId = 'foreign';
    if (mode === 'historical-span') refs.currentSpans = new Set();
    if (mode === 'missing-source') refs.currentSourceRanges = new Map();
    if (mode === 'missing-message') refs.messages = new Set();
    if (mode === 'unknown-evidence') segment.evidenceRefs.push('foreign');
    const input =
      mode === 'wrong-objective'
        ? { ...segment.action.input, inquiryRef: 'objective' }
        : segment.action.input;
    expect(
      validateAnalysis(
        { segments: [{ ...segment, action: { ...segment.action, input } }] },
        refs,
      ).accepted,
    ).toEqual([]);
  });

  it('keeps conflicting writes and invalid shared-source siblings rejected', () => {
    const first = proposal('Alice');
    const second = { ...proposal('Other', 'customerName'), id: 'other' };
    expect(
      validateAnalysis(
        { segments: [first, second] },
        references('Alice and Other'),
      ).accepted,
    ).toEqual([]);
    const fabricated = {
      ...proposal('invented', 'businessName'),
      id: 'company',
    };
    expect(
      validateAnalysis(
        { segments: [first, fabricated] },
        references('Alice and Other'),
      ).accepted,
    ).toEqual([]);
  });

  it('resolves correction evidence but does not invent correction authority or fact IDs', () => {
    const input = proposal('Alice').action.input;
    const correction = {
      ...proposal('Alice'),
      action: {
        capability: 'CORRECT_MEMORY',
        input: {
          factRef: 'fact',
          sourceSpanId: input.sourceSpanId,
          messageId: input.messageId,
          startUtf16: input.startUtf16,
          endUtf16: input.endUtf16,
          quote: input.quote,
        },
      },
    };
    expect(
      validateAnalysis(
        { segments: [correction] },
        references('Use Alice instead.'),
      ).accepted[0]?.action.input,
    ).toMatchObject({ startUtf16: 4, endUtf16: 9 });
    correction.action.input.factRef = 'foreign';
    expect(
      validateAnalysis(
        { segments: [correction] },
        references('Use Alice instead.'),
      ).accepted,
    ).toEqual([]);
  });

  it('requires fresh independent approval of the normalized plan and preserves shared-source denial', () => {
    const plan = capturedPlan();
    const scope = {
      clinicId: 'clinic',
      contactId: 'contact',
      conversationId: 'conversation',
    };
    const lease = {
      turnId: 'turn',
      workerId: 'worker',
      fence: 1n,
      expiresAt: new Date('2099-01-01'),
    };
    expect(() => {
      assertAuthorizedActionPlan(plan, scope, lease);
    }).toThrow('TURN_ACTION_AUTHORIZATION_REQUIRED');
    const decisions = plan.accepted
      .filter((s) => s.action.capability === 'RECORD_MEMORY')
      .map((s) => ({ segmentId: s.id, authorized: true }));
    expect(decisions).toHaveLength(2);
    const allowed = applyActionAuthorization(plan, { decisions }, scope, lease);
    expect(() => {
      assertAuthorizedActionPlan(allowed, scope, lease);
    }).not.toThrow();
    expect(() => {
      assertAuthorizedActionPlan(allowed, scope, { ...lease, fence: 2n });
    }).toThrow();
    const denied = applyActionAuthorization(
      plan,
      { decisions: decisions.map((d, i) => ({ ...d, authorized: i === 0 })) },
      scope,
      lease,
    );
    expect(denied.accepted).toEqual([]);
    expect(denied.unresolvedSpanIds).toHaveLength(1);
  });
});
