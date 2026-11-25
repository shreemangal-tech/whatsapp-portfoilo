/** Strict lexical guard, not a substitute for semantic or numeric-role verification. */
export function supportedLiteralTokens(
  text: string,
  evidence: readonly string[],
): boolean {
  const tokens = (value: string) =>
    value
      .normalize('NFKC')
      .match(/https?:\/\/[^\s<>]+|[\p{Sc}]?\p{Nd}+(?:[.,:/-]\p{Nd}+)*/giu) ??
    [];
  const known = new Set(evidence.flatMap(tokens));
  return tokens(text).every((token) => known.has(token));
}
