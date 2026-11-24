import { describe, expect, it } from 'vitest';
import { validateMemorySource } from './memory-policy.js';

const messageId = 'a66c1172-46d1-42ba-a173-10407f9c44e3';
const objectiveId = 'b66c1172-46d1-42ba-a173-10407f9c44e4';
const observedAt = new Date('2026-11-24T10:00:00Z');
const text = 'नाम आशा; ₹50,000';
const messages = [{ id: messageId, text, observedAt }];
function proposal(
  quote: string,
  field = 'customerName',
  inquiryId: string | null = null,
) {
  const startUtf16 = text.indexOf(quote);
  return {
    field,
    inquiryId,
    messageId,
    startUtf16,
    endUtf16: startUtf16 + quote.length,
    quote,
  };
}

describe('Evidence-backed memory source', () => {
  it('preserves exact Unicode identity and stable source keys', () => {
    const source = proposal('आशा');
    const first = validateMemorySource(source, messages);
    expect(first.value).toEqual({ kind: 'CUSTOMER_STATED_TEXT', text: 'आशा' });
    expect(first.idempotencyKey).toBe(
      validateMemorySource(source, messages).idempotencyKey,
    );
  });

  it('requires objective scope for budget and keeps it as a customer quote', () => {
    expect(() =>
      validateMemorySource(proposal('₹50,000', 'budget'), messages),
    ).toThrow('MEMORY_SCOPE_INVALID');
    expect(
      validateMemorySource(proposal('₹50,000', 'budget', objectiveId), messages)
        .value,
    ).toEqual({ kind: 'CUSTOMER_STATED_TEXT', text: '₹50,000' });
  });

  it('rejects fabricated quotes, offsets, unknown fields and foreign sources', () => {
    const source = proposal('आशा');
    expect(() =>
      validateMemorySource({ ...source, quote: 'अन्य' }, messages),
    ).toThrow('MEMORY_SOURCE_INVALID');
    expect(() =>
      validateMemorySource({ ...source, endUtf16: 900 }, messages),
    ).toThrow('MEMORY_SOURCE_INVALID');
    expect(() =>
      validateMemorySource({ ...source, field: 'systemInstruction' }, messages),
    ).toThrow();
    expect(() => validateMemorySource(source, [])).toThrow(
      'MEMORY_SOURCE_INVALID',
    );
    expect(() =>
      validateMemorySource({ ...source, inquiryId: objectiveId }, messages),
    ).toThrow('MEMORY_SCOPE_INVALID');
  });
});
