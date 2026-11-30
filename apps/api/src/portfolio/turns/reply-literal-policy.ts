/** Strict lexical guard, not a substitute for semantic or numeric-role verification. */
function literalTokens(value: string): string[] {
  return (
    value
      .normalize('NFKC')
      .replace(/^\s*\d+[.)][ \t]+/gmu, '')
      .match(
        /https?:\/\/[^\s<>]+|(?:GMT|UTC)[+-]\d{2}:\d{2}|\b[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}\b|\b[0-9a-f]{32,64}\b|[+-]?[\p{Sc}]?\p{Nd}+(?:[.,:/-]\p{Nd}+)*(?:[ \t]*(?:am|pm)\b)?/giu,
      ) ?? []
  );
}

function clockMinutes(token: string): number | null {
  const match = /^(\d{1,2})(?::(\d{2}))?\s*(am|pm)?$/iu.exec(token);
  if (!match) return null;
  const hour = Number(match[1]);
  const minute = Number(match[2] ?? '0');
  const meridiem = match[3]?.toLowerCase();
  if (minute > 59 || (!match[2] && !meridiem)) return null;
  if (meridiem) {
    if (hour < 1 || hour > 12) return null;
    return ((hour % 12) + (meridiem === 'pm' ? 12 : 0)) * 60 + minute;
  }
  return hour <= 23 ? hour * 60 + minute : null;
}

function normalizedNumber(token: string): string | null {
  const number = token.replace(/^\p{Sc}/u, '');
  // Only normalize valid Western or Indian grouping, not arbitrary punctuation.
  if (
    !/^\d+(?:\.\d+)?$|^\d{1,3}(?:,\d{3})+(?:\.\d+)?$|^\d{1,2}(?:,\d{2})*,\d{3}(?:\.\d+)?$/u.test(
      number,
    )
  )
    return null;
  return number.replaceAll(',', '');
}

function clockLabel(minutes: number): string {
  return `${String(Math.floor(minutes / 60) % 12 || 12)}:${String(minutes % 60).padStart(2, '0')}`;
}

/** Report the actual unsupported literals, without broadening date/URL matching.
 * Bare 12-hour labels are ambiguous; the independent verifier must check AM/PM,
 * the date, timezone, numeric role and currency against the cited evidence.
 */
export function unsupportedLiteralTokens(
  text: string,
  evidence: readonly string[],
  customerEcho: readonly string[] = [],
): string[] {
  // Echo sources support requested times/dates and ordinary numbers, never new contact details or links.
  const echo = customerEcho
    .flatMap(literalTokens)
    .filter(
      (token) =>
        clockMinutes(token) !== null ||
        /^\d{4}-\d{2}-\d{2}$/u.test(token) ||
        /^\d{1,6}$/u.test(token),
    );
  const known = new Set([...evidence.flatMap(literalTokens), ...echo]);
  const numbers = new Set<string>();
  const times = new Set<number>();
  const clockLabels = new Set<string>();
  const wholeHours = new Set<string>();
  for (const token of known) {
    if (/^[0-9a-f]{32,64}$/iu.test(token)) continue;
    const number = normalizedNumber(token);
    if (number !== null) numbers.add(number);
    const minutes = clockMinutes(token);
    if (minutes === null) continue;
    times.add(minutes);
    clockLabels.add(clockLabel(minutes));
    if (minutes % 60 === 0) {
      wholeHours.add(String(Math.floor(minutes / 60)));
      wholeHours.add(String(Math.floor(minutes / 60) % 12 || 12));
    }
  }
  return [
    ...new Set(
      literalTokens(text).filter((token) => {
        if (known.has(token)) return false;
        const minutes = clockMinutes(token);
        if (minutes !== null) {
          if (times.has(minutes)) return false;
          // A bare twelve-hour label can be rendered from a 24-hour source;
          // explicit AM/PM must match the actual clock instant.
          return (
            /(?:am|pm)$/iu.test(token) ||
            Number(token.split(':')[0]) > 12 ||
            !clockLabels.has(clockLabel(minutes))
          );
        }
        const number = normalizedNumber(token);
        return (
          number === null ||
          (!numbers.has(number) &&
            !(/^\d{1,2}$/u.test(token) && wholeHours.has(token)))
        );
      }),
    ),
  ];
}

export function supportedLiteralTokens(
  text: string,
  evidence: readonly string[],
  customerEcho: readonly string[] = [],
): boolean {
  return unsupportedLiteralTokens(text, evidence, customerEcho).length === 0;
}
