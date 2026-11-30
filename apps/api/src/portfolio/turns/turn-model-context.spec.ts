import { describe, expect, it } from 'vitest';
import { fitTurnModelContext } from './turn-model-context.js';

describe('progressive V2 context fitting', () => {
  it('preserves mandatory inputs, customer facts and tool results while trimming oversized optional context', () => {
    const input = {
      currentInputs: [{ id: 'message', text: 'Please check website pricing' }],
      inbound: [{ id: 'span', text: 'Please check website pricing' }],
      customerFacts: [{ field: 'budget', value: '35000' }],
      bookingConfiguration: { meetingTypes: [{ id: 'meeting' }] },
      obligations: [{ sourceSpanId: 'span' }],
      readResults: [{ evidenceId: 'read', slots: ['13:00'] }],
      actionResults: [{ evidenceId: 'action', status: 'READY' }],
      historicalEvidence: {
        status: 'READY',
        matches: [{ text: 'h'.repeat(150_000) }],
      },
      recentDialogue: Array.from({ length: 12 }, (_, index) => ({
        id: String(index),
        direction: 'INBOUND',
        text: 'd'.repeat(10_000),
      })),
      publishedFacts: Array.from({ length: 100 }, (_, index) => ({
        id: String(index),
        question: index === 0 ? 'website pricing' : 'another question',
        answer: 'f'.repeat(1500),
      })),
    };
    const original = JSON.stringify(input);
    const fitted = fitTurnModelContext(
      input as unknown as Parameters<typeof fitTurnModelContext>[0] &
        typeof input,
    );
    expect(fitted).not.toBeNull();
    expect(fitted?.currentInputs).toEqual(input.currentInputs);
    expect(fitted?.inbound).toEqual(input.inbound);
    expect(fitted?.customerFacts).toEqual(input.customerFacts);
    expect(fitted?.readResults).toEqual(input.readResults);
    expect(fitted?.actionResults).toEqual(input.actionResults);
    expect(fitted?.recentDialogue.length).toBeGreaterThanOrEqual(8);
    expect(fitted?.publishedFacts).toContainEqual(input.publishedFacts[0]);
    expect(Buffer.byteLength(JSON.stringify(fitted))).toBeLessThanOrEqual(
      128_000,
    );
    expect(JSON.stringify(input)).toBe(original);
  });
});
