/** Internal references are transport metadata, never customer-visible prose. */
const internalReference =
  /\b(?:slot|action|availability|fact|memory|memact|objective|customer-memory|meeting-status):[a-z0-9_-]{8,}(?::[a-z0-9_-]+)?\b|\b[a-f0-9]{32,64}\b|\bref_\d+\b/giu;

export function sanitizeReplyText(
  text: string,
  slotAliases: readonly string[] = [],
): string {
  const aliasPattern = slotAliases
    .filter((alias) => /^S\d+$/u.test(alias))
    .join('|');
  const shortReferences = aliasPattern
    ? new RegExp('\\b(?:slot:)?(?:' + aliasPattern + ')\\b', 'gu')
    : null;
  return text
    .split('\n')
    .map((line) => {
      const rawRemoved = line.replace(internalReference, '');
      const cleaned = shortReferences
        ? rawRemoved.replace(shortReferences, '')
        : rawRemoved;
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
