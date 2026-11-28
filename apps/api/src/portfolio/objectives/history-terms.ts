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

/** Optional retrieval must not reject a valid customer turn for exceeding the
 * strict search API budget. Choose distinctive Unicode terms without a
 * business vocabulary; retain all original input in the primary context.
 */
export function boundedHistoryTerms(query: string): string[] {
  const terms = [
    ...new Set(
      query
        .normalize('NFKC')
        .toLowerCase()
        .match(/[\p{L}\p{M}\p{N}]+/gu) ?? [],
    ),
  ].filter((term) => term.length <= 128 && /[\p{L}\p{N}]/u.test(term));
  if (terms.length <= 32) return terms;
  return terms.sort((a, b) => b.length - a.length).slice(0, 32);
}
