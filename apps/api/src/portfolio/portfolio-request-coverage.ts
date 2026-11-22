/**
 * Language-neutral customer-message coverage boundaries.
 *
 * These are *grammar* separators, not business-intent keywords. No word
 * here authorizes booking, pricing, a policy, or any customer-facing reply.
 * The original customer text is never rewritten for source attribution.
 */
const REQUEST_SEPARATOR =
  /(?:\r?\n+|;\s*|(?<=[.!?।])\s+|,\s+|\s+(?:as well as|and|aur|और|also|plus|तथा|एवं)\s+)/giu;

const REQUEST_LIMIT = 24;
const MAX_COVERAGE_EXCERPT = 200;

function boundedExcerpts(text: string): string[] {
  if (text.length <= MAX_COVERAGE_EXCERPT) return [text];
  const excerpts: string[] = [];
  let rest = text;
  while (rest.length > MAX_COVERAGE_EXCERPT) {
    const section = rest.slice(0, MAX_COVERAGE_EXCERPT + 1);
    const lastSpace = Math.max(section.lastIndexOf(' '), section.lastIndexOf('\t'));
    const cut = lastSpace >= 100 ? lastSpace : MAX_COVERAGE_EXCERPT;
    const first = rest.slice(0, cut).trim();
    if (first) excerpts.push(first);
    rest = rest.slice(cut).trimStart();
  }
  if (rest.trim()) excerpts.push(rest.trim());
  return excerpts;
}

function comparable(text: string): string {
  return text.normalize('NFKC').toLowerCase().replace(/\s+/gu, ' ').trim();
}

/**
 * Preserve original substring excerpts so an AI cannot fabricate an intent
 * or silently merge two independently requested items in a single coverage
 * entry. Commas inside amounts (e.g. ₹20,000) are not considered separators.
 */
export function customerRequestSegments(message: string): string[] {
  return message.split(REQUEST_SEPARATOR)
    .map((segment) => segment.trim())
    .filter(Boolean)
    .flatMap(boundedExcerpts);
}

export function hasCompoundCustomerRequest(message: string): boolean {
  return customerRequestSegments(message).length > 1;
}

/**
 * Exactly one model coverage entry per known segment for compound messages.
 * A broad "all topics" citation, a duplicate, or a paraphrased span does not
 * prove the customer asked that particular question and cannot pass.
 *
 * Requests not deterministically segmented still go to the model verifier;
 * syntax coverage alone must not be presented as proof of semantic recall.
 */
export function missingCustomerRequestCoverage(
  message: string,
  coverage: readonly { excerpt: string }[],
): string[] {
  const required = customerRequestSegments(message);
  if (required.length > REQUEST_LIMIT) return required.slice(REQUEST_LIMIT);
  if (required.length <= 1 && coverage.length === 0) return [];
  const expected = new Map<string, number>();
  for (const segment of required) {
    const key = comparable(segment);
    expected.set(key, (expected.get(key) ?? 0) + 1);
  }
  const observed = new Map<string, number>();
  for (const { excerpt } of coverage) {
    const key = comparable(excerpt);
    observed.set(key, (observed.get(key) ?? 0) + 1);
  }
  return required.filter((segment) => {
    const key = comparable(segment);
    const remaining = observed.get(key) ?? 0;
    if (remaining === 0) return true;
    observed.set(key, remaining - 1);
    return false;
  });
}

export function isExhaustiveCustomerCoverage(
  message: string,
  coverage: readonly { excerpt: string }[],
): boolean {
  const required = customerRequestSegments(message);
  if (required.length > REQUEST_LIMIT) return false;
  if (required.length === 0) return false;
  if (required.length === 1 && coverage.length === 0) return true;
  return coverage.length === required.length &&
    missingCustomerRequestCoverage(message, coverage).length === 0;
}
