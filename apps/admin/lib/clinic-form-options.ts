export const INDIA_TIMEZONE = 'Asia/Kolkata';
export const INDIA_CURRENCY = 'INR';

export const clinicCurrencyOptions = [
  { label: 'Indian Rupee (INR)', value: 'INR' },
  { label: 'US Dollar (USD)', value: 'USD' },
  { label: 'Euro (EUR)', value: 'EUR' },
  { label: 'British Pound (GBP)', value: 'GBP' },
  { label: 'UAE Dirham (AED)', value: 'AED' },
  { label: 'Canadian Dollar (CAD)', value: 'CAD' },
  { label: 'Singapore Dollar (SGD)', value: 'SGD' },
] as const;

export const clinicTimezoneOptions = [
  { label: 'India (IST) — Asia/Kolkata', value: INDIA_TIMEZONE },
  { label: 'UTC — Coordinated Universal Time', value: 'UTC' },
  { label: 'United Arab Emirates — Asia/Dubai', value: 'Asia/Dubai' },
  { label: 'Singapore — Asia/Singapore', value: 'Asia/Singapore' },
  { label: 'United Kingdom — Europe/London', value: 'Europe/London' },
  { label: 'US Eastern — America/New_York', value: 'America/New_York' },
  { label: 'US Central — America/Chicago', value: 'America/Chicago' },
  { label: 'US Mountain — America/Denver', value: 'America/Denver' },
  { label: 'US Pacific — America/Los_Angeles', value: 'America/Los_Angeles' },
] as const;

export function clinicSlug(value: string): string {
  return value
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 80)
    .replace(/-+$/g, '');
}
