import { describe, expect, it } from 'vitest';
import {
  validateAnalysis,
  unitCoversIntentSegments,
  withUnresolvedClarifications,
  type AnalysisReferences,
} from './analysis-contract.js';

const known: AnalysisReferences = {
  spans: new Set(['s1', 's2']),
  evidence: new Set(['e1']),
  meetingTypes: new Set(['type']),
  meetings: new Set(['meeting']),
  slots: new Set(['slot']),
  objectives: new Set(['objective']),
  memoryFacts: new Set(['memory']),
};
const segment = {
  id: 'one',
  spanIds: ['s1'],
  topic: 'Dynamic topic',
  kind: 'ACTION',
  evidenceRefs: ['e1'],
  action: {
    capability: 'CONFIRM_BOOKING',
    input: { slotRef: 'slot', confirmationSpanId: 's1' },
  },
};

describe('Generic analyzer proposal boundary', () => {
  it('renders unresolved source as non-executable clarification without changing the authorized plan', () => {
    const original = validateAnalysis(
      { segments: [{ ...segment, id: 'server-clarification-0' }] },
      known,
    );
    const rendered = withUnresolvedClarifications(original, new Set(['s2']));
    expect(original).toEqual({
      accepted: [{ ...segment, id: 'server-clarification-0' }],
      unresolvedSpanIds: ['s2'],
    });
    expect(rendered.accepted).toHaveLength(2);
    expect(rendered.accepted[0]).toBe(original.accepted[0]);
    expect(rendered.accepted[1]).toMatchObject({
      id: 'server-clarification-1',
      spanIds: ['s2'],
      kind: 'CLARIFICATION',
      action: { capability: 'NO_ACTION' },
    });
    expect(rendered.accepted[1]?.action).not.toHaveProperty('input');
    expect(rendered.unresolvedSpanIds).toEqual(['s2']);
    expect(withUnresolvedClarifications(original, new Set(['s1']))).toBe(
      original,
    );
    expect(
      unitCoversIntentSegments(
        rendered.accepted,
        { spanIds: ['s2'], evidenceIds: ['assistant-identity'] },
        [],
      ),
    ).toBe(true);
    expect(
      unitCoversIntentSegments(
        rendered.accepted,
        { spanIds: ['s1', 's2'], evidenceIds: ['assistant-identity'] },
        [],
      ),
    ).toBe(false);
  });

  it('accepts known references only and retains all uncovered spans', () => {
    expect(validateAnalysis({ segments: [segment] }, known)).toEqual({
      accepted: [segment],
      unresolvedSpanIds: ['s2'],
    });
  });
  it('rejects an unrecognized slot, cross-segment confirmation and duplicate spans', () => {
    for (const input of [
      { slotRef: 'foreign', confirmationSpanId: 's1' },
      { slotRef: 'slot', confirmationSpanId: 's2' },
    ]) {
      expect(
        validateAnalysis(
          { segments: [{ ...segment, action: { ...segment.action, input } }] },
          known,
        ).unresolvedSpanIds,
      ).toEqual(['s1', 's2']);
    }
    expect(
      validateAnalysis(
        { segments: [segment, { ...segment, id: 'two' }] },
        known,
      ).accepted,
    ).toEqual([]);
  });
  it('accepts a dynamic informational intent with one action on the same span', () => {
    const info = {
      ...segment,
      id: 'information',
      topic: 'Arbitrary tenant-specific question',
      kind: 'QUESTION',
      action: { capability: 'NO_ACTION', input: {} },
    };
    const analysis = validateAnalysis({ segments: [info, segment] }, known);
    expect(analysis.accepted).toEqual([info, segment]);
    expect(analysis.unresolvedSpanIds).toEqual(['s2']);
    expect(
      unitCoversIntentSegments(
        analysis.accepted,
        { spanIds: ['s1'], evidenceIds: ['e1'] },
        [],
      ),
    ).toBe(false);
    expect(
      unitCoversIntentSegments(
        analysis.accepted,
        { spanIds: ['s1'], evidenceIds: ['e1', 'result'] },
        [{ segmentId: segment.id, evidenceId: 'result' }],
      ),
    ).toBe(true);
  });

  it('rejects partially invalid shared groups and overlapping non-identical groups', () => {
    const info = {
      ...segment,
      id: 'information',
      action: { capability: 'NO_ACTION', input: {} },
    };
    for (const other of [
      { ...info, evidenceRefs: ['foreign'] },
      { ...info, spanIds: ['s1', 's2'] },
    ]) {
      expect(
        validateAnalysis({ segments: [other, segment] }, known).accepted,
      ).toEqual([]);
    }
  });

  it('does not replay mutation proposals from old obligations', () => {
    const old = { ...known, currentSpans: new Set(['s2']) };
    expect(validateAnalysis({ segments: [segment] }, old).accepted).toEqual([]);
    const info = {
      ...segment,
      action: { capability: 'NO_ACTION', input: {} },
    };
    expect(validateAnalysis({ segments: [info] }, old).accepted).toEqual([
      info,
    ]);
  });

  it('accepts distinct calendar reads but requires every result in the unit', () => {
    const reads = ['2026-12-01', '2026-12-02'].map((date, index) => ({
      ...segment,
      id: `read-${String(index)}`,
      action: {
        capability: 'READ_AVAILABILITY',
        input: { meetingTypeRef: 'type', date },
      },
    }));
    const analysis = validateAnalysis({ segments: reads }, known);
    expect(analysis.accepted).toHaveLength(2);
    const evidence = [
      { segmentId: 'read-0', evidenceId: 'first' },
      { segmentId: 'read-1', evidenceId: 'second' },
    ];
    expect(
      unitCoversIntentSegments(
        analysis.accepted,
        { spanIds: ['s1'], evidenceIds: ['first'] },
        evidence,
      ),
    ).toBe(false);
    expect(
      unitCoversIntentSegments(
        analysis.accepted,
        { spanIds: ['s1'], evidenceIds: ['first', 'second'] },
        evidence,
      ),
    ).toBe(true);
    const compound = validateAnalysis({ segments: [...reads, segment] }, known);
    expect(compound.accepted).toHaveLength(3);
    expect(
      unitCoversIntentSegments(
        compound.accepted,
        { spanIds: ['s1'], evidenceIds: ['first', 'second'] },
        evidence,
      ),
    ).toBe(false);
    expect(
      unitCoversIntentSegments(
        compound.accepted,
        { spanIds: ['s1'], evidenceIds: ['first', 'second', 'booking'] },
        [...evidence, { segmentId: segment.id, evidenceId: 'booking' }],
      ),
    ).toBe(true);
  });

  it('rejects a dependent memory action if its inquiry proposal is invalid', () => {
    const create = {
      ...segment,
      id: 'create',
      evidenceRefs: ['foreign'],
      action: {
        capability: 'CREATE_INQUIRY',
        input: { sourceSpanId: 's1', subject: 'New requirement' },
      },
    };
    const memory = {
      ...segment,
      id: 'memory-action',
      spanIds: ['s2'],
      action: {
        capability: 'RECORD_MEMORY',
        input: {
          field: 'requirement',
          objectiveSegmentRef: 'create',
          sourceSpanId: 's2',
          messageId: 'message',
          startUtf16: 0,
          endUtf16: 4,
          quote: 'test',
        },
      },
    };
    expect(
      validateAnalysis({ segments: [create, memory] }, known).accepted,
    ).toEqual([]);
    expect(
      validateAnalysis(
        { segments: [memory, { ...create, evidenceRefs: ['e1'] }] },
        known,
      ).accepted.map((item) => item.id),
    ).toEqual(['create', 'memory-action']);
  });

  it('binds memory quotes to the exact current source, not another message', () => {
    const scoped: AnalysisReferences = {
      ...known,
      currentSpans: new Set(['s1', 's2']),
      currentSourceRanges: new Map([
        [
          's1',
          {
            messageId: 'message1',
            startUtf16: 10,
            endUtf16: 14,
            rawText: 'Asha',
          },
        ],
        [
          's2',
          {
            messageId: 'message2',
            startUtf16: 0,
            endUtf16: 4,
            rawText: 'Ravi',
          },
        ],
      ]),
    };
    const memory = {
      ...segment,
      action: {
        capability: 'RECORD_MEMORY',
        input: {
          field: 'customerName',
          sourceSpanId: 's1',
          messageId: 'message1',
          startUtf16: 10,
          endUtf16: 14,
          quote: 'Asha',
        },
      },
    };
    expect(validateAnalysis({ segments: [memory] }, scoped).accepted).toEqual([
      memory,
    ]);
    for (const input of [
      { ...memory.action.input, messageId: 'message2' },
      { ...memory.action.input, quote: 'Ravi' },
    ]) {
      expect(
        validateAnalysis(
          { segments: [{ ...memory, action: { ...memory.action, input } }] },
          scoped,
        ).accepted,
      ).toEqual([]);
    }
    expect(
      validateAnalysis(
        {
          segments: [
            {
              ...memory,
              action: {
                ...memory.action,
                input: { ...memory.action.input, startUtf16: 9 },
              },
            },
          ],
        },
        scoped,
      ).accepted,
    ).toEqual([memory]);
  });

  it('requires all shared group spans in one reply unit', () => {
    const action = { ...segment, spanIds: ['s1', 's2'] };
    const info = {
      ...action,
      id: 'information',
      action: { capability: 'NO_ACTION', input: {} },
    };
    const analysis = validateAnalysis({ segments: [action, info] }, known);
    const result = [{ segmentId: action.id, evidenceId: 'result' }];
    expect(
      unitCoversIntentSegments(
        analysis.accepted,
        { spanIds: ['s1'], evidenceIds: ['result'] },
        result,
      ),
    ).toBe(false);
    expect(
      unitCoversIntentSegments(
        analysis.accepted,
        { spanIds: ['s1', 's2'], evidenceIds: ['result'] },
        result,
      ),
    ).toBe(true);
  });

  it('requires an exact current value for a memory correction, never a whole-sentence fallback', () => {
    const scoped: AnalysisReferences = {
      ...known,
      currentSpans: new Set(['s1']),
      messages: new Set(['message']),
      currentSourceRanges: new Map([
        [
          's1',
          {
            messageId: 'message',
            startUtf16: 0,
            endUtf16: 'My name is Rohan.'.length,
            rawText: 'My name is Rohan.',
          },
        ],
      ]),
    };
    const correction = {
      ...segment,
      kind: 'CORRECTION',
      action: {
        capability: 'CORRECT_MEMORY',
        input: {
          factRef: 'memory',
          sourceSpanId: 's1',
          messageId: 'message',
          startUtf16: 11,
          endUtf16: 16,
          quote: 'Rohan',
        },
      },
    };
    expect(
      validateAnalysis({ segments: [correction] }, scoped).accepted,
    ).toEqual([correction]);
    for (const input of [
      { factRef: 'memory', sourceSpanId: 's1' },
      { ...correction.action.input, quote: 'Rahul' },
      { ...correction.action.input, messageId: 'another-message' },
    ]) {
      expect(
        validateAnalysis(
          {
            segments: [
              { ...correction, action: { ...correction.action, input } },
            ],
          },
          scoped,
        ).accepted,
      ).toEqual([]);
    }
  });

  it('does not accept model-selected tenant or arbitrary action input', () => {
    expect(
      validateAnalysis(
        { segments: [{ ...segment, clinicId: 'foreign' }] },
        known,
      ).accepted,
    ).toEqual([]);
    expect(
      validateAnalysis(
        {
          segments: [
            {
              ...segment,
              action: { capability: 'NO_ACTION', input: { sql: 'SELECT 1' } },
            },
          ],
        },
        known,
      ).accepted,
    ).toEqual([]);
  });
});
