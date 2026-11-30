/** Internal references are transport metadata, never customer-visible prose. */
const internalReference =
  /\b(?:slot|action|availability|fact|memory|memact|objective|customer-memory):[a-z0-9_-]{8,}(?::[a-z0-9_-]+)?\b|\b[a-f0-9]{32,64}\b|\bref_\d+\b/giu;

export function sanitizeReplyText(text: string): string {
  return text
    .split('\n')
    .map((line) => {
      const cleaned = line.replace(internalReference, '');
      if (cleaned === line) return line;
      return cleaned
        .replace(/\(\s*\)/gu, '')
        .replace(/(?:[–—:-]\s*)+$/gu, '')
        .replace(/^\s*[–—:-]\s*/gu, '')
        .replace(/[ \t]{2,}/gu, ' ')
        .replace(/\s+([,.!?])/gu, '$1')
        .trim();
    })
    .join('\n')
    .trim();
}

export function containsInternalReplyReference(text: string): boolean {
  return text.search(internalReference) !== -1;
}
