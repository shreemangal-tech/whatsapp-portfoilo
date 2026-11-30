import { describe, expect, it } from 'vitest';
import {
  containsInternalReplyReference,
  sanitizeReplyText,
} from './reply-text-sanitizer.js';

describe('customer-visible internal reference guard', () => {
  it.each([
    'slot:a6546fd86399bf6db4dc3168efc09451',
    'action:deadbeef12345678',
    'availability:abcdef1234567890',
  ])('removes internal metadata and orphaned punctuation: %s', (ref) => {
    const text = `Your options – (${ref})`;
    expect(containsInternalReplyReference(text)).toBe(true);
    expect(sanitizeReplyText(text)).toBe('Your options');
    expect(containsInternalReplyReference(sanitizeReplyText(text))).toBe(false);
  });

  it('preserves ordinary customer-facing content exactly', () => {
    expect(sanitizeReplyText('Tomorrow — 1:00 PM\n₹35,000')).toBe(
      'Tomorrow — 1:00 PM\n₹35,000',
    );
  });
});
