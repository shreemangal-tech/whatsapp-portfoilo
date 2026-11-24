/** Lexical retrieval, not language/intent classification. No business vocabulary. */
export function normalizeHistoryTerms(query: string): string[] {
  const normalized = query.normalize('NFKC').toLowerCase();
  if (normalized.length > 4096) throw new Error('HISTORY_QUERY_TOO_LARGE');
  const terms = [
    ...new Set(normalized.match(/[\p{L}\p{M}\p{N}]+/gu) ?? []),
  ].filter((term) => /[\p{L}\p{N}]/u.test(term));
  if (terms.length > 32) throw new Error('HISTORY_QUERY_REQUIRES_CHUNKING');
  return terms;
}
