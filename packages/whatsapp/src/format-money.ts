const currencyLocales: Readonly<Record<string, string>> = {
  GBP: 'en-GB',
  INR: 'en-IN',
  USD: 'en-US',
};

export function formatMoney(minorUnits: number, currency: string): string {
  return new Intl.NumberFormat(currencyLocales[currency] ?? 'en', {
    currency,
    style: 'currency',
  }).format(minorUnits / 100);
}
