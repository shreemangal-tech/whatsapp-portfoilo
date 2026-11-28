import { describe, expect, it } from 'vitest';
import type { Analysis } from './analysis-contract.js';
import {
  classifyTurnFailure,
  clarificationSpans,
  mayRetryTurn,
} from './turn-recovery-policy.js';

describe('V2 bounded recovery policy', () => {
  it('only retries transient initial analysis failures', () => {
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
      'rate_limited',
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
    ).toBe(false);
    expect(
      classifyTurnFailure(
        'portfolio_turn_composition',
        'transport_error',
        true,
        false,
      ).retryable,
    ).toBe(false);
    expect(
      classifyTurnFailure(
        'portfolio_turn_verification',
        'invalid_response',
        true,
        false,
      ).reason,
    ).toBe('verification_unusable');
  });
  it('does not requeue after an earlier retry, persisted actions or staged delivery', () => {
    expect(mayRetryTurn(0, null, 0)).toBe(true);
    expect(mayRetryTurn(1, null, 0)).toBe(false);
    expect(mayRetryTurn(0, { actionResults: [{}] }, 0)).toBe(false);
    expect(mayRetryTurn(0, { memoryActionResults: [{}] }, 0)).toBe(false);
    expect(mayRetryTurn(0, { actionResults: null }, 0)).toBe(false);
    expect(mayRetryTurn(0, null, 1)).toBe(false);
  });
  it('leaves only verified clarification-only spans unresolved', () => {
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
      clarificationSpans(
        [clarification, question],
        [{ spanIds: ['one', 'two'] }],
      ),
    ).toEqual(['one']);
    expect(clarificationSpans([clarification], [])).toEqual([]);
    expect(
      clarificationSpans(
        [clarification, { ...question, spanIds: ['one'] }],
        [{ spanIds: ['one'] }],
      ),
    ).toEqual([]);
    expect(
      clarificationSpans(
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
