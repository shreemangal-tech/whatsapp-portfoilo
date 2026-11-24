import { describe, expect, it } from 'vitest';

import {
  hasUnsendablePlanMarker,
  sealRehearsal,
  verifyRehearsalSeal,
  type RehearsalDecision,
} from './rehearsal-seal.js';

function fixture(): RehearsalDecision {
  return {
    turnId: 'turn',
    revisions: {
      automationRevision: 1,
      memoryEpoch: 0,
      memoryRevision: 0,
      knowledgeHash: 'knowledge',
      configRevision: 'config',
      workflowRevision: 'workflow',
      entityRevisions: { b: '2', a: '1' },
      leaseFence: '1',
    },
    sourceSpanIds: ['a', 'b'],
    candidates: [{ spanIds: ['a'], evidenceIds: ['fact'], text: '₹500' }],
    deadlineAt: '2026-11-24T18:00:00Z',
  };
}
describe('Rehearsal seal is not a send capability', () => {
  it.each([null, undefined, [], {}, 'plan', { deliveryAuthorized: true }])(
    'rejects malformed persisted data without throwing: %j',
    (value) => {
      expect(verifyRehearsalSeal(value)).toBe(false);
    },
  );
  it('seals exact content and rejects tampering or promotion', () => {
    const plan = sealRehearsal(fixture());
    expect(verifyRehearsalSeal(plan)).toBe(true);
    expect(plan.deliveryAuthorized).toBe(false);
    expect(hasUnsendablePlanMarker(plan)).toBe(true);
    expect(
      verifyRehearsalSeal({
        ...plan,
        candidates: [{ spanIds: ['a'], evidenceIds: ['fact'], text: '₹600' }],
      }),
    ).toBe(false);
    expect(verifyRehearsalSeal({ ...plan, deliveryAuthorized: true })).toBe(
      false,
    );
  });
  it('has deterministic digest after object key reordering', () => {
    const input = fixture();
    expect(sealRehearsal(input).digest).toBe(
      sealRehearsal({
        ...input,
        revisions: { ...input.revisions, entityRevisions: { a: '1', b: '2' } },
      }).digest,
    );
  });
  it('rejects unknown or duplicate source spans and evidence-free candidates', () => {
    const input = fixture();
    expect(() =>
      sealRehearsal({ ...input, sourceSpanIds: ['a', 'a'] }),
    ).toThrow();
    expect(() =>
      sealRehearsal({
        ...input,
        candidates: [
          { spanIds: ['foreign'], evidenceIds: ['fact'], text: 'fixture' },
        ],
      }),
    ).toThrow();
    expect(() =>
      sealRehearsal({
        ...input,
        candidates: [{ spanIds: ['a'], evidenceIds: [], text: 'fixture' }],
      }),
    ).toThrow();
  });
  it('does not block ordinary legacy payloads', () => {
    expect(hasUnsendablePlanMarker({ type: 'TEXT', text: 'fixture' })).toBe(
      false,
    );
    expect(
      hasUnsendablePlanMarker({ type: 'TEXT', portfolioRehearsalPlan: null }),
    ).toBe(true);
    expect(hasUnsendablePlanMarker({ deliveryAuthorized: false })).toBe(true);
  });
});
