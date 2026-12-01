export interface AuthorizedQuoteSpan {
  messageId: string;
  startUtf16: number;
  endUtf16: number;
  rawText: string;
}

/** Accept exact scoped offsets; recover only unique quotes when offsets are wrong. */
export function resolveSourceQuote(
  quote: string,
  messageId: string,
  source: AuthorizedQuoteSpan,
  offsets?: { startUtf16: number; endUtf16: number },
): { startUtf16: number; endUtf16: number } | null {
  if (
    !quote.length ||
    messageId !== source.messageId ||
    !Number.isSafeInteger(source.startUtf16) ||
    !Number.isSafeInteger(source.endUtf16) ||
    source.startUtf16 < 0 ||
    source.endUtf16 - source.startUtf16 !== source.rawText.length
  )
    return null;
  const splitsSurrogate = (offset: number) => {
    const previous = source.rawText.charCodeAt(offset - 1);
    const next = source.rawText.charCodeAt(offset);
    return (
      previous >= 0xd800 &&
      previous <= 0xdbff &&
      next >= 0xdc00 &&
      next <= 0xdfff
    );
  };
  if (
    offsets &&
    Number.isSafeInteger(offsets.startUtf16) &&
    Number.isSafeInteger(offsets.endUtf16)
  ) {
    const start = offsets.startUtf16 - source.startUtf16;
    const end = offsets.endUtf16 - source.startUtf16;
    if (
      start >= 0 &&
      end <= source.rawText.length &&
      end > start &&
      source.rawText.slice(start, end) === quote &&
      !splitsSurrogate(start) &&
      !splitsSurrogate(end)
    )
      return offsets;
  }
  const start = source.rawText.indexOf(quote);
  if (start < 0 || source.rawText.includes(quote, start + 1)) return null;
  const end = start + quote.length;
  if (splitsSurrogate(start) || splitsSurrogate(end)) return null;
  return {
    startUtf16: source.startUtf16 + start,
    endUtf16: source.startUtf16 + end,
  };
}
