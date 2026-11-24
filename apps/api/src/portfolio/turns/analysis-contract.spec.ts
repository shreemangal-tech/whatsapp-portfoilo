import { describe, expect, it } from 'vitest';
import {
  validateAnalysis,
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
