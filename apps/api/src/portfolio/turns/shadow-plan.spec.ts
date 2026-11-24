import { describe, expect, it, vi } from 'vitest';

import { buildTurnSpans } from './turn-foundation.js';
import {
  evaluateShadowPlan,
  supportedLiteralTokens,
  type ShadowInput,
} from './shadow-plan.js';

function fixture(): ShadowInput {
  return {
    turnId: 'turn',
    revisions: {
      automationRevision: 1,
      memoryEpoch: 0,
      memoryRevision: 0,
      knowledgeHash: 'knowledge',
      configRevision: 'config',
      workflowRevision: 'workflow',
      entityRevisions: {},
      leaseFence: '1',
    },
    locale: 'en-IN',
    spans: buildTurnSpans([{ id: 'message', text: 'Price? Delivery?' }]),
    evidence: [{ id: 'fact', scope: 'PUBLISHED_BUSINESS', text: '₹500' }],
  };
}

describe('P1 read-only plan evaluation', () => {
  it('preserves a verified answer and defers every uncovered source', async () => {
    const input = fixture();
    const first = input.spans[0];
    if (!first) throw new Error('Fixture source span missing');
    const verify = vi.fn().mockResolvedValue({
      units: [{ id: 'one', grounded: true, complete: true }],
    });
    const plan = await evaluateShadowPlan(
      input,
      {
        analyze: () =>
          Promise.resolve({
            units: [
              {
                id: 'one',
                spanIds: [first.id],
                evidenceIds: ['fact'],
                text: '₹500',
              },
            ],
          }),
        verify,
      },
      new AbortController().signal,
    );
    expect(plan.deliveryAuthorized).toBe(false);
    expect(plan.units.map(({ disposition }) => disposition)).toEqual([
      'ANSWER',
      'DEFER',
    ]);
    expect(verify).toHaveBeenCalledOnce();
    expect(plan.units.flatMap(({ spanIds }) => spanIds)).toEqual(
      input.spans.map(({ id }) => id),
    );
  });

  it('rejects fabricated numeric and URL claims before verifier use', async () => {
    expect(supportedLiteralTokens('₹500', ['₹500'])).toBe(true);
    expect(supportedLiteralTokens('₹600', ['₹500'])).toBe(false);
    expect(
      supportedLiteralTokens('https://fake.example', ['https://real.example']),
    ).toBe(false);
    const input = fixture();
    const verify = vi.fn();
    const plan = await evaluateShadowPlan(
      input,
      {
        analyze: () =>
          Promise.resolve({
            units: [
              {
                id: 'one',
                spanIds: input.spans.map(({ id }) => id),
                evidenceIds: ['fact'],
                text: '₹600',
              },
            ],
          }),
        verify,
      },
      new AbortController().signal,
    );
    expect(verify).not.toHaveBeenCalled();
    expect(plan.units.every(({ disposition }) => disposition === 'DEFER')).toBe(
      true,
    );
  });

  it('defers on verifier failure, duplicate IDs and provider outage', async () => {
    const input = fixture();
    const analyze = () =>
      Promise.resolve({
        units: [
          {
            id: 'one',
            spanIds: input.spans.map(({ id }) => id),
            evidenceIds: ['fact'],
            text: '₹500',
          },
        ],
      });
    const plan = await evaluateShadowPlan(
      input,
      {
        analyze,
        verify: () =>
          Promise.resolve({
            units: [
              { id: 'one', grounded: true, complete: true },
              { id: 'one', grounded: true, complete: true },
            ],
          }),
      },
      new AbortController().signal,
    );
    expect(plan.units.every(({ disposition }) => disposition === 'DEFER')).toBe(
      true,
    );
    const outage = await evaluateShadowPlan(
      input,
      {
        analyze: () => Promise.reject(new Error('provider unavailable')),
        verify: () => Promise.reject(new Error('unexpected verification')),
      },
      new AbortController().signal,
    );
    expect(outage.units).toEqual(plan.units);
    expect(outage.digest).toBe(plan.digest);
  });
});
