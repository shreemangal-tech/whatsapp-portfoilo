import {
  currencySchema,
  type ClinicProfile,
  type UpdateClinicProfile,
  type WhatsappConnection,
} from '@clinic/contracts';

import { clinicRoleLabel } from '../../lib/clinic-role';

export type SettingsSection =
  | 'setup'
  | 'business'
  | 'assistant'
  | 'clinic'
  | 'hours'
  | 'booking'
  | 'whatsapp'
  | 'staff';

export interface ClinicProfileDraft {
  addressLine1: string;
  addressLine2: string;
  city: string;
  country: string;
  currency: string;
  email: string;
  name: string;
  phone: string;
  postalCode: string;
  state: string;
  timezone: string;
}

export interface OpeningHourDraft {
  endLocalTime: string;
  startLocalTime: string;
  weekday: number;
}

export interface OpeningHourIssue {
  message: string;
  weekday: number | null;
}

export const settingsWeekdays = [
  { label: 'Monday', weekday: 1 },
  { label: 'Tuesday', weekday: 2 },
  { label: 'Wednesday', weekday: 3 },
  { label: 'Thursday', weekday: 4 },
  { label: 'Friday', weekday: 5 },
  { label: 'Saturday', weekday: 6 },
  { label: 'Sunday', weekday: 0 },
] as const;

export const bookingHorizonPresets = [7, 14, 30, 60, 90, 180, 365] as const;

export const leadTimePresets = [
  { label: 'No minimum notice', value: 0 },
  { label: '30 minutes', value: 30 },
  { label: '1 hour', value: 60 },
  { label: '2 hours', value: 120 },
  { label: '4 hours', value: 240 },
  { label: '12 hours', value: 720 },
  { label: '1 day', value: 1_440 },
  { label: '2 days', value: 2_880 },
  { label: '7 days', value: 10_080 },
] as const;

const countryCodes = [
  'AD',
  'AE',
  'AF',
  'AG',
  'AI',
  'AL',
  'AM',
  'AO',
  'AQ',
  'AR',
  'AS',
  'AT',
  'AU',
  'AW',
  'AX',
  'AZ',
  'BA',
  'BB',
  'BD',
  'BE',
  'BF',
  'BG',
  'BH',
  'BI',
  'BJ',
  'BL',
  'BM',
  'BN',
  'BO',
  'BQ',
  'BR',
  'BS',
  'BT',
  'BV',
  'BW',
  'BY',
  'BZ',
  'CA',
  'CC',
  'CD',
  'CF',
  'CG',
  'CH',
  'CI',
  'CK',
  'CL',
  'CM',
  'CN',
  'CO',
  'CR',
  'CU',
  'CV',
  'CW',
  'CX',
  'CY',
  'CZ',
  'DE',
  'DJ',
  'DK',
  'DM',
  'DO',
  'DZ',
  'EC',
  'EE',
  'EG',
  'EH',
  'ER',
  'ES',
  'ET',
  'FI',
  'FJ',
  'FK',
  'FM',
  'FO',
  'FR',
  'GA',
  'GB',
  'GD',
  'GE',
  'GF',
  'GG',
  'GH',
  'GI',
  'GL',
  'GM',
  'GN',
  'GP',
  'GQ',
  'GR',
  'GS',
  'GT',
  'GU',
  'GW',
  'GY',
  'HK',
  'HM',
  'HN',
  'HR',
  'HT',
  'HU',
  'ID',
  'IE',
  'IL',
  'IM',
  'IN',
  'IO',
  'IQ',
  'IR',
  'IS',
  'IT',
  'JE',
  'JM',
  'JO',
  'JP',
  'KE',
  'KG',
  'KH',
  'KI',
  'KM',
  'KN',
  'KP',
  'KR',
  'KW',
  'KY',
  'KZ',
  'LA',
  'LB',
  'LC',
  'LI',
  'LK',
  'LR',
  'LS',
  'LT',
  'LU',
  'LV',
  'LY',
  'MA',
  'MC',
  'MD',
  'ME',
  'MF',
  'MG',
  'MH',
  'MK',
  'ML',
  'MM',
  'MN',
  'MO',
  'MP',
  'MQ',
  'MR',
  'MS',
  'MT',
  'MU',
  'MV',
  'MW',
  'MX',
  'MY',
  'MZ',
  'NA',
  'NC',
  'NE',
  'NF',
  'NG',
  'NI',
  'NL',
  'NO',
  'NP',
  'NR',
  'NU',
  'NZ',
  'OM',
  'PA',
  'PE',
  'PF',
  'PG',
  'PH',
  'PK',
  'PL',
  'PM',
  'PN',
  'PR',
  'PS',
  'PT',
  'PW',
  'PY',
  'QA',
  'RE',
  'RO',
  'RS',
  'RU',
  'RW',
  'SA',
  'SB',
  'SC',
  'SD',
  'SE',
  'SG',
  'SH',
  'SI',
  'SJ',
  'SK',
  'SL',
  'SM',
  'SN',
  'SO',
  'SR',
  'SS',
  'ST',
  'SV',
  'SX',
  'SY',
  'SZ',
  'TC',
  'TD',
  'TF',
  'TG',
  'TH',
  'TJ',
  'TK',
  'TL',
  'TM',
  'TN',
  'TO',
  'TR',
  'TT',
  'TV',
  'TW',
  'TZ',
  'UA',
  'UG',
  'UM',
  'US',
  'UY',
  'UZ',
  'VA',
  'VC',
  'VE',
  'VG',
  'VI',
  'VN',
  'VU',
  'WF',
  'WS',
  'YE',
  'YT',
  'ZA',
  'ZM',
  'ZW',
] as const;

export function clinicCountryOptions(locale = 'en'): {
  label: string;
  value: string;
}[] {
  const displayNames = new Intl.DisplayNames([locale], { type: 'region' });
  return countryCodes
    .map((value) => ({ label: displayNames.of(value) ?? value, value }))
    .toSorted((left, right) => left.label.localeCompare(right.label));
}

export function profileDraft(profile: ClinicProfile): ClinicProfileDraft {
  return {
    addressLine1: profile.addressLine1 ?? '',
    addressLine2: profile.addressLine2 ?? '',
    city: profile.city ?? '',
    country: profile.country ?? '',
    currency: profile.currency,
    email: profile.email ?? '',
    name: profile.name,
    phone: profile.phone ?? '',
    postalCode: profile.postalCode ?? '',
    state: profile.state ?? '',
    timezone: profile.timezone,
  };
}

export function buildClinicProfilePatch(
  profile: ClinicProfile,
  draft: ClinicProfileDraft,
): UpdateClinicProfile {
  const patch: UpdateClinicProfile = {};
  const nextName = draft.name.trim();
  const nextTimezone = draft.timezone.trim();
  const nextCurrency = currencySchema.parse(draft.currency);
  const nextPhone = nullable(draft.phone);
  const nextEmail = nullable(draft.email)?.toLowerCase() ?? null;
  const nextAddress1 = nullable(draft.addressLine1);
  const nextAddress2 = nullable(draft.addressLine2);
  const nextCity = nullable(draft.city);
  const nextState = nullable(draft.state);
  const nextPostalCode = nullable(draft.postalCode);
  const nextCountry = nullable(draft.country)?.toUpperCase() ?? null;

  if (nextName !== profile.name) patch.name = nextName;
  if (nextTimezone !== profile.timezone) patch.timezone = nextTimezone;
  if (nextCurrency !== profile.currency) patch.currency = nextCurrency;
  if (nextPhone !== profile.phone) patch.phone = nextPhone;
  if (nextEmail !== profile.email) patch.email = nextEmail;
  if (nextAddress1 !== profile.addressLine1) patch.addressLine1 = nextAddress1;
  if (nextAddress2 !== profile.addressLine2) patch.addressLine2 = nextAddress2;
  if (nextCity !== profile.city) patch.city = nextCity;
  if (nextState !== profile.state) patch.state = nextState;
  if (nextPostalCode !== profile.postalCode) patch.postalCode = nextPostalCode;
  if (nextCountry !== profile.country) patch.country = nextCountry;
  return patch;
}

export function clinicProfileDraftError(
  draft: ClinicProfileDraft,
): string | null {
  if (draft.name.trim() === '') return 'Enter the clinic name.';
  if (draft.timezone.trim() === '') return 'Choose the clinic timezone.';
  if (!currencySchema.safeParse(draft.currency).success)
    return 'Choose the clinic currency.';
  if (draft.email.trim() !== '' && !/^\S+@\S+\.\S+$/.test(draft.email.trim())) {
    return 'Enter a valid clinic email address.';
  }
  if (draft.country !== '' && !/^[A-Z]{2}$/.test(draft.country.toUpperCase())) {
    return 'Choose a valid country.';
  }
  return null;
}

export function openingHoursFromProfile(
  profile: ClinicProfile,
): OpeningHourDraft[] {
  return normalizeOpeningHours(
    profile.openingHours.map(({ id: _id, ...range }) => range),
  );
}

export function normalizeOpeningHours(
  hours: readonly OpeningHourDraft[],
): OpeningHourDraft[] {
  return [...hours]
    .map((range) => ({ ...range }))
    .toSorted(
      (left, right) =>
        left.weekday - right.weekday ||
        left.startLocalTime.localeCompare(right.startLocalTime) ||
        left.endLocalTime.localeCompare(right.endLocalTime),
    );
}

export function openingHoursEqual(
  left: readonly OpeningHourDraft[],
  right: readonly OpeningHourDraft[],
): boolean {
  return (
    JSON.stringify(normalizeOpeningHours(left)) ===
    JSON.stringify(normalizeOpeningHours(right))
  );
}

export function validateOpeningHours(
  hours: readonly OpeningHourDraft[],
): OpeningHourIssue[] {
  const issues: OpeningHourIssue[] = [];
  if (hours.length > 28) {
    issues.push({
      message: 'A clinic can have at most 28 opening periods in a week.',
      weekday: null,
    });
  }

  for (const { weekday } of settingsWeekdays) {
    const ranges = hours
      .filter((range) => range.weekday === weekday)
      .toSorted((left, right) =>
        left.startLocalTime.localeCompare(right.startLocalTime),
      );
    for (let index = 0; index < ranges.length; index += 1) {
      const range = ranges[index];
      if (range === undefined) continue;
      if (range.startLocalTime >= range.endLocalTime) {
        issues.push({
          message: 'Opening time must be before closing time.',
          weekday,
        });
      }
      const previous = ranges[index - 1];
      if (
        previous !== undefined &&
        range.startLocalTime < previous.endLocalTime
      ) {
        issues.push({ message: 'Opening periods cannot overlap.', weekday });
      }
    }
  }
  return dedupeIssues(issues);
}

export function oneHourAfter(value: string): string {
  const [rawHour = '0', minute = '00'] = value.split(':');
  const hour = Number(rawHour);
  if (!Number.isFinite(hour) || hour >= 23) return '23:59';
  return `${String(hour + 1).padStart(2, '0')}:${minute}`;
}

export function useStandardClinicHours(
  days: readonly number[],
): OpeningHourDraft[] {
  return days.map((weekday) => ({
    endLocalTime: '17:00',
    startLocalTime: '09:00',
    weekday,
  }));
}

export function copyMondayHours(
  current: readonly OpeningHourDraft[],
  targetDays: readonly number[],
): OpeningHourDraft[] {
  const monday = current.filter((range) => range.weekday === 1);
  if (monday.length === 0) return [...current];
  const retained = current.filter(
    (range) => !targetDays.includes(range.weekday),
  );
  return normalizeOpeningHours([
    ...retained,
    ...targetDays.flatMap((weekday) =>
      monday.map((range) => ({ ...range, weekday })),
    ),
  ]);
}

export function formatLeadTime(minutes: number): string {
  const preset = leadTimePresets.find(({ value }) => value === minutes);
  if (preset !== undefined) return preset.label;
  if (minutes < 60) return `${String(minutes)} minutes`;
  if (minutes % 1_440 === 0) {
    const days = minutes / 1_440;
    return `${String(days)} ${days === 1 ? 'day' : 'days'}`;
  }
  if (minutes % 60 === 0) {
    const hours = minutes / 60;
    return `${String(hours)} ${hours === 1 ? 'hour' : 'hours'}`;
  }
  return `${String(minutes)} minutes`;
}

export function whatsappOwnerState(
  connection: WhatsappConnection | null,
  portfolio = false,
): {
  description: string;
  key: 'connected' | 'needs_attention' | 'not_connected' | 'setting_up';
  title: string;
} {
  if (connection?.ready === true) {
    return {
      description: portfolio
        ? 'Your business can receive and send WhatsApp messages.'
        : 'The clinic can receive and send WhatsApp messages.',
      key: 'connected',
      title: 'Connected',
    };
  }
  if (connection?.configured !== true) {
    return {
      description: portfolio
        ? 'Your WhatsApp Business number has not been connected yet.'
        : 'The clinic WhatsApp number has not been connected yet.',
      key: 'not_connected',
      title: 'Not connected',
    };
  }
  if (
    connection.connectionStatus === 'ERROR' ||
    connection.lastErrorCode !== null
  ) {
    return {
      description:
        'The connection needs to be checked before staff rely on WhatsApp.',
      key: 'needs_attention',
      title: 'Needs attention',
    };
  }
  return {
    description: 'WhatsApp setup has started but is not ready yet.',
    key: 'setting_up',
    title: 'Setup in progress',
  };
}

export const teamRoleLabel = clinicRoleLabel;

export function generateTemporaryPassword(length = 18): string {
  const alphabet =
    'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789!@#$%';
  const size = Math.max(14, Math.min(length, 40));
  const bytes = new Uint32Array(size);
  globalThis.crypto.getRandomValues(bytes);
  return Array.from(bytes, (value) => alphabet[value % alphabet.length]).join(
    '',
  );
}

export function formatSettingsTimestamp(value: string | null): string {
  if (value === null) return 'Not yet';
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) return 'Not yet';
  return new Intl.DateTimeFormat(undefined, {
    dateStyle: 'medium',
    timeStyle: 'short',
  }).format(date);
}

function nullable(value: string): string | null {
  const trimmed = value.trim();
  return trimmed === '' ? null : trimmed;
}

function dedupeIssues(issues: OpeningHourIssue[]): OpeningHourIssue[] {
  const seen = new Set<string>();
  return issues.filter((issue) => {
    const key = `${String(issue.weekday)}:${issue.message}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}
