import { DateTime } from 'luxon';
import type { BookingPreference } from '@clinic/contracts';

const weekdays = [
  'monday',
  'tuesday',
  'wednesday',
  'thursday',
  'friday',
  'saturday',
  'sunday',
];

export {
  bookingPreferenceSchema,
  type BookingPreference,
} from '@clinic/contracts';

// Action intent is independent of date extraction and tenant names. Asking
// about an existing booking, prices or cancellation must not start a new one.
export function isNaturalBookingRequest(text: string): boolean {
  if (text.length > 600) return false;
  const input = text
    .normalize('NFKC')
    .toLowerCase()
    .trim()
    .replace(/\s+/gu, ' ')
    .replace(/[.!?,]+$/gu, '');
  const request = input.replace(
    /^(?:yes|yeah|sure|okay|ok)[, ]+(?=(?:please )?(?:request|book|schedule|arrange|reserve)\b)/u,
    '',
  );
  if (
    /\b(?:not|never|don['’]t|dont|cancel(?:lation|l?ed|l?ing)?|change|move|reschedul(?:e[ds]?|ing)|and|or|but|nahi|nahin|aur|already|status|refund|confirmation|price|cost)\b/u.test(
      request,
    ) ||
    /नहीं|मत|और/u.test(input)
  )
    return false;
  // Narrow, explicit meeting-request recovery when AI is unavailable.
  // This is not a general intent router: the action and object must both
  // appear. Negative/cancel/reschedule phrases are rejected above.
  if (
    /^(?:yes[, ]+)?(?:i|we) (?:want|need|would like)(?: to (?:request|book|schedule|arrange|have))? (?:a |an )?(?:meeting|appointment|consultation|call)\b/u.test(
      request,
    ) ||
    /^(?:please )?request (?:a |an )?(?:meeting|appointment|consultation|call)\b/u.test(
      request,
    )
  )
    return true;
  return (
    /^(?:(?:hi|hello|hey)[, ]+)?(?:please )?(?:(?:i|we) (?:really )?(?:need|want|would like)(?: to (?:book|schedule|arrange|reserve|make|get|have))? |(?:(?:can|could|would|will) (?:i|we|you) )?(?:please )?(?:book|schedule|arrange|reserve|make|get|have)(?: me| us)? )(?:a |an |some )?(?:booking|appointment|meeting|consultation|reservation|slot|call)\b(?:[,\s]+.*)?$/u.test(
      request,
    ) ||
    /(?:meeting|appointment|booking|call|consultation|मीटिंग|अपॉइंटमेंट)\s+(?:chahiye|karni hai|book karni hai|lena hai|karwa\s*(?:do|de|dijiye|dejiye|dena)|fix\s*(?:karni hai|kar\s*(?:do|dijiye|dejiye|dena))|schedule\s*(?:karni hai|kar\s*(?:do|dijiye|dejiye|dena))|arrange\s*(?:karni hai|kar\s*(?:do|dijiye|dejiye|dena))|rakhni hai|चाहिए|करनी है|करवा\s*(?:ओ|दें|दीजिए))(?:\s+(?:please|plz|pls|ji|sir))?(?:[.!?]|$)/iu.test(
      input,
    ) ||
    /^(?:can|could|may) (?:i|we) meet(?:\s+.*)?$/u.test(input) ||
    /^(?:please )?(?:book|schedule|arrange) (?:a |an )?(?:meeting|consultation|discovery call|call)(?:\s+.*)?$/u.test(
      input,
    )
  );
}

/** Interpret a limited date vocabulary. Only a later numbered reply selects a slot. */
export function parseBookingPreference(
  text: string,
  now: Date,
  timezone: string,
): BookingPreference | 'AMBIGUOUS' | null {
  const input = text
    .normalize('NFKC')
    .toLowerCase()
    .trim()
    .replace(/[०-९]/gu, (digit) => String(digit.charCodeAt(0) - 0x966));
  const today = DateTime.fromJSDate(now, { zone: timezone }).startOf('day');
  if (!today.isValid) return null;
  const explicitDates = Array.from(
    input.matchAll(/(?:^|\s)(\d{4}-\d{2}-\d{2})(?=\s|$)/gu),
  );
  if (
    explicitDates.length > 1 ||
    /\b(?:or|ya)\b|(?:^|\s)या(?=\s|$)/u.test(input)
  ) {
    return 'AMBIGUOUS';
  }
  const isoDate = explicitDates[0]?.[1];
  const weekday =
    /\b(next )?(monday|tuesday|wednesday|thursday|friday|saturday|sunday)\b/u.exec(
      input,
    );
  let day: DateTime = today;
  if (isoDate) day = DateTime.fromISO(isoDate, { zone: timezone });
  else if (/\btomorrow\b/u.test(input)) day = today.plus({ days: 1 });
  else if (weekday?.[2]) {
    const delta = (weekdays.indexOf(weekday[2]) + 1 - today.weekday + 7) % 7;
    if (weekday[1])
      day = today.plus({
        days: 8 - today.weekday + weekdays.indexOf(weekday[2]),
      });
    else day = today.plus({ days: delta });
  } else if (/(?:^|\s)(?:kal|कल)(?=\s|$)/u.test(input)) {
    return 'AMBIGUOUS';
  } else if (!/(?:^|\s)(?:today|aaj|आज)(?=\s|$)/u.test(input)) return null;

  const date = day.toISODate();
  if (!date || !day.isValid || day < today) return null;
  const clock =
    /(?:^|\s)(\d{1,2})(?::(\d{2}))?\s*(am|pm|baje|बजे)(?=\s|[,.!?]|$)/u.exec(
      input,
    );
  if (clock?.[1]) {
    const hour = Number(clock[1]);
    const minute = Number(clock[2] ?? '0');
    if (minute > 59 || hour < 1 || hour > 12) return null;
    const meridiem = clock[3];
    const evening = /(?:^|\s)(?:evening|shaam|sham|शाम)(?=\s|[,.!?]|$)/u.test(
      input,
    );
    const morning = /(?:^|\s)(?:morning|subah|सुबह)(?=\s|[,.!?]|$)/u.test(
      input,
    );
    const afternoon =
      /(?:^|\s)(?:afternoon|dopahar|दोपहर)(?=\s|[,.!?]|$)/u.test(input);
    // A contradictory clock phrase is not a confirmed 13:00 preference.
    if (
      (morning && meridiem === 'pm') ||
      ((evening || afternoon) && meridiem === 'am') ||
      (morning && (evening || afternoon))
    ) {
      return 'AMBIGUOUS';
    }
    if (meridiem !== 'am' && meridiem !== 'pm' && evening === morning) {
      return 'AMBIGUOUS';
    }
    const from =
      ((hour % 12) +
        (meridiem === 'pm' || (meridiem !== 'am' && evening) ? 12 : 0)) *
        60 +
      minute;
    return { date, from, until: from + 1 };
  }
  const clock24 = /(?:^|\s)([01]\d|2[0-3]):([0-5]\d)(?=\s|[,.!?]|$)/u.exec(
    input,
  );
  if (clock24) {
    const from = Number(clock24[1]) * 60 + Number(clock24[2]);
    return { date, from, until: from + 1 };
  }
  if (/\bafternoon\b/u.test(input)) return { date, from: 720, until: 1020 };
  if (/(?:^|\s)(?:evening|shaam|sham|शाम)(?=\s|$)/u.test(input)) {
    return { date, from: 1020, until: 1440 };
  }
  if (/(?:^|\s)(?:morning|subah|सुबह)(?=\s|$)/u.test(input)) {
    return { date, from: 0, until: 720 };
  }
  return { date };
}

/** Preserve a requested time window instead of inventing one exact time. */
export function formatBookingPreference(preference: BookingPreference): string {
  const clock = (minute: number) =>
    `${String(Math.floor(minute / 60)).padStart(2, '0')}:${String(minute % 60).padStart(2, '0')}`;
  if (preference.from === undefined || preference.until === undefined)
    return preference.date;
  return `${preference.date} ${clock(preference.from)}${preference.until - preference.from > 1 ? `–${clock(preference.until)}` : ''}`;
}

export function isFutureBookingPreference(
  preference: BookingPreference,
  now: Date,
  timezone: string,
): boolean {
  if (preference.from === undefined || preference.until === undefined)
    return false;
  const minute =
    preference.until - preference.from > 1 ? preference.until : preference.from;
  const day = DateTime.fromISO(preference.date, { zone: timezone });
  const local =
    minute === 1440
      ? day.plus({ days: 1 }).startOf('day')
      : day.set({ hour: Math.floor(minute / 60), minute: minute % 60 });
  return local.isValid && local.toMillis() > now.getTime();
}

export function filterPreferredSlots(
  slots: string[],
  timezone: string,
  preference?: BookingPreference,
): string[] {
  if (preference?.from === undefined || preference.until === undefined)
    return slots;
  const { from, until } = preference;
  return slots.filter((slot) => {
    const local = DateTime.fromISO(slot, { zone: timezone });
    const minute = local.hour * 60 + local.minute;
    return minute >= from && minute < until;
  });
}
