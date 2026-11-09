export type AppLocale = 'en-IN' | 'hi-IN';
export const DEFAULT_APP_LOCALE: AppLocale = 'en-IN';

export function formatClinicDateTime(
  value: string | Date,
  timezone: string,
  locale: AppLocale = DEFAULT_APP_LOCALE,
): string {
  return new Intl.DateTimeFormat(locale, {
    dateStyle: 'medium',
    timeStyle: 'short',
    timeZone: timezone,
  }).format(asDate(value));
}

export function formatClinicTime(
  value: string | Date,
  timezone: string,
  locale: AppLocale = DEFAULT_APP_LOCALE,
): string {
  return new Intl.DateTimeFormat(locale, {
    hour: 'numeric',
    minute: '2-digit',
    timeZone: timezone,
  }).format(asDate(value));
}

export function formatClinicMoney(
  minor: number,
  currency: string,
  locale: AppLocale = DEFAULT_APP_LOCALE,
): string {
  return new Intl.NumberFormat(locale, {
    currency,
    currencyDisplay: 'narrowSymbol',
    maximumFractionDigits: minor % 100 === 0 ? 0 : 2,
    minimumFractionDigits: minor % 100 === 0 ? 0 : 2,
    style: 'currency',
  }).format(minor / 100);
}

export function formatClinicWeekday(
  value: string | Date,
  timezone: string,
  locale: AppLocale = DEFAULT_APP_LOCALE,
): string {
  return new Intl.DateTimeFormat(locale, {
    timeZone: timezone,
    weekday: 'short',
  }).format(asDate(value));
}

function asDate(value: string | Date): Date {
  return typeof value === 'string' ? new Date(value) : value;
}
