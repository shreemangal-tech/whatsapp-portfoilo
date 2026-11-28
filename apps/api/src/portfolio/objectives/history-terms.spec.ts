import { describe, expect, it } from 'vitest';
import { boundedHistoryTerms, normalizeHistoryTerms } from './history-terms.js';

describe('P2 Unicode history terms', () => {
  it('normalizes compatibility forms and deduplicates case variants', () => {
    expect(normalizeHistoryTerms('ＰＲＯＪＥＣＴ project १२३')).toEqual([
      'project',
      '१२३',
    ]);
  });
  it('retains combining marks in Hindi and other scripts', () => {
    expect(normalizeHistoryTerms('वेबसाइट वेबसाइट café')).toEqual([
      'वेबसाइट',
      'café',
    ]);
  });
  it('treats query operators as punctuation, not SQL or intent', () => {
    expect(normalizeHistoryTerms("alpha | ! beta';")).toEqual([
      'alpha',
      'beta',
    ]);
    expect(normalizeHistoryTerms('🙂 !')).toEqual([]);
  });
  it('rejects oversized queries instead of discarding terms', () => {
    expect(() => normalizeHistoryTerms('x'.repeat(4097))).toThrow(
      'HISTORY_QUERY_TOO_LARGE',
    );
    expect(() =>
      normalizeHistoryTerms(
        Array.from({ length: 33 }, (_, i) => 'term' + String(i)).join(' '),
      ),
    ).toThrow('HISTORY_QUERY_REQUIRES_CHUNKING');
  });
});

describe('Bounded optional retrieval', () => {
  it('keeps ordinary Unicode terms unchanged', () => {
    expect(boundedHistoryTerms('वेबसाइट café WEBSITE website')).toEqual([
      'वेबसाइट',
      'café',
      'website',
    ]);
  });
  it('bounds long grouped messages without introducing vocabulary', () => {
    const input = Array.from({ length: 80 }, (_, i) => 'term' + String(i));
    const result = boundedHistoryTerms(
      input.join(' ') + ' ' + 'x'.repeat(5000),
    );
    expect(result).toHaveLength(32);
    expect(result.every((term) => input.includes(term))).toBe(true);
    expect(boundedHistoryTerms('🙂 !')).toEqual([]);
  });
});
