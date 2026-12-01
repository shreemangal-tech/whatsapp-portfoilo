/** Only high-risk literals are lexically gated. Independent semantic review
 * remains mandatory for dates, times, numeric roles and all factual claims.
 */
function clean(value: string): string {
  return value
    .normalize('NFKC')
    .replace(/\b[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}\b/giu, ' ')
    .replace(/\b[0-9a-f]{32,64}\b/giu, ' ');
}

const urls = /https?:\/\/[^\s<>"]+/giu;
const currencies =
  /(?:[₹$€£]\s*|\b(?:rs\.?|inr|usd|eur|gbp)\s+)\d+(?:[,.]\d+)*|\b\d+(?:[,.]\d+)*\s*(?:rs\.?|inr|usd|eur|gbp)\b/giu;
const phones = /(?<![\p{L}\p{N}])\+?\d(?:[\d(). \t-]*\d)?(?![\p{L}\p{N}])/gu;

function normalizedAmount(value: string): string {
  return value.replace(/[^\d.]/gu, '').replace(/^\./u, '');
}

function currency(value: string): string | null {
  const unit = value
    .match(/[₹$€£]|\b(?:rs|inr|usd|eur|gbp)\b/iu)?.[0]
    ?.toLowerCase();
  if (unit === '₹' || unit === 'rs' || unit === 'inr') return 'INR';
  if (unit === '$' || unit === 'usd') return 'USD';
  if (unit === '€' || unit === 'eur') return 'EUR';
  if (unit === '£' || unit === 'gbp') return 'GBP';
  return null;
}

function phoneTokens(value: string): string[] {
  return (
    clean(value)
      .replace(urls, ' ')
      .replace(currencies, ' ')
      .replace(
        /\b\d{4}-\d{1,2}-\d{1,2}\b|\b\d{1,2}[-/]\d{1,2}[-/]\d{2,4}\b/gu,
        ' ',
      )
      .match(phones) ?? []
  ).filter((token) => token.replace(/\D/gu, '').length >= 7);
}

export function unsupportedLiteralTokens(
  text: string,
  evidence: readonly string[],
  customerEcho: readonly string[] = [],
): string[] {
  const sources = [...evidence, ...customerEcho].map(clean);
  const allowedUrls = new Set(
    evidence.flatMap((value) => value.match(urls) ?? []),
  );
  const allowedPhones = new Set(
    sources.flatMap(phoneTokens).map((token) => token.replace(/\D/gu, '')),
  );
  const explicitAmounts = sources.flatMap(
    (value) => value.match(currencies) ?? [],
  );
  const bareAmounts = new Set(
    sources
      .flatMap(
        (value) =>
          value
            .replace(urls, ' ')
            .replace(currencies, ' ')
            .replace(/\b\d{4}-\d{1,2}-\d{1,2}\b|\b\d{1,2}:\d{2}\b/gu, ' ')
            .replace(phones, (token) =>
              token.replace(/\D/gu, '').length >= 7 ? ' ' : token,
            )
            .match(/(?<![\p{L}\p{N}])\d+(?:[,.]\d+)*(?![\p{L}\p{N}])/gu) ?? [],
      )
      .map(normalizedAmount),
  );
  return [
    ...new Set([
      ...(text.match(urls) ?? []).filter((token) => !allowedUrls.has(token)),
      ...phoneTokens(text).filter(
        (token) => !allowedPhones.has(token.replace(/\D/gu, '')),
      ),
      ...(clean(text).replace(urls, ' ').match(currencies) ?? []).filter(
        (token) => {
          const amount = normalizedAmount(token);
          return (
            !bareAmounts.has(amount) &&
            !explicitAmounts.some(
              (known) =>
                normalizedAmount(known) === amount &&
                currency(known) === currency(token),
            )
          );
        },
      ),
    ]),
  ];
}

export function supportedLiteralTokens(
  text: string,
  evidence: readonly string[],
  customerEcho: readonly string[] = [],
): boolean {
  return unsupportedLiteralTokens(text, evidence, customerEcho).length === 0;
}
