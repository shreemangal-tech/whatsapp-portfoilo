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

const monthIndexByToken: Record<string, number> = {
  jan: 1,
  january: 1,
  feb: 2,
  february: 2,
  mar: 3,
  march: 3,
  apr: 4,
  april: 4,
  may: 5,
  jun: 6,
  june: 6,
  jul: 7,
  july: 7,
  aug: 8,
  august: 8,
  sep: 9,
  sept: 9,
  september: 9,
  oct: 10,
  october: 10,
  nov: 11,
  november: 11,
  dec: 12,
  december: 12,
};

// Accept unambiguous month prefixes in chat, including partially typed names.
const monthPrefixes = new Map<string, number>();
for (const [name, month] of Object.entries(monthIndexByToken)) {
  for (let length = 3; length <= name.length; length++) {
    monthPrefixes.set(name.slice(0, length), month);
  }
}
const monthTokenPattern = Array.from(monthPrefixes.keys()).join('|');
const dayToken = String.raw`(\d{1,2})(?:st|nd|rd|th)?`;
const namedDatePattern = String.raw`(?:^|\s)(?:${dayToken}\s+(${monthTokenPattern})|(${monthTokenPattern})\s+${dayToken})(?:,?\s+(\d{4}))?(?=\s|[,.!?]|$)`;

function parseCalendarDate(
  dayNumber: number,
  month: number,
  explicitYear: number | undefined,
  today: DateTime,
  timezone: string,
): DateTime | null {
  if (!month || month < 1 || month > 12 || dayNumber < 1 || dayNumber > 31)
    return null;
  const year = explicitYear ?? today.year;
  const candidate = DateTime.fromObject(
    { year, month, day: dayNumber },
    { zone: timezone },
  ).startOf('day');
  if (
    !candidate.isValid ||
    candidate.month !== month ||
    candidate.day !== dayNumber
  ) {
    return null;
  }
  if (candidate < today && explicitYear === undefined) {
    // Only roll forward Dec -> Jan style dates (>180 days ago), never last week.
    if (today.diff(candidate, 'days').days > 180) {
      const nextYear = DateTime.fromObject(
        { year: today.year + 1, month, day: dayNumber },
        { zone: timezone },
      ).startOf('day');
      if (
        nextYear.isValid &&
        nextYear.month === month &&
        nextYear.day === dayNumber &&
        nextYear >= today
      ) {
        return nextYear;
      }
    }
    return null;
  }
  return candidate;
}

function extractNamedMonthDates(
  input: string,
  today: DateTime,
  timezone: string,
): DateTime[] {
  const dates: DateTime[] = [];
  for (const match of input.matchAll(new RegExp(namedDatePattern, 'gu'))) {
    const month = monthPrefixes.get(match[2] ?? match[3] ?? '');
    if (!month) continue;
    const date = parseCalendarDate(
      Number(match[1] ?? match[4]),
      month,
      match[5] ? Number(match[5]) : undefined,
      today,
      timezone,
    );
    if (date) dates.push(date);
  }
  return dates;
}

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
    /^(?:yes|yeah|sure|okay|ok)[, ]+(?=(?:please )?(?:(?:i|we) (?:really )?(?:want|need|would like)\b|request\b|book\b|schedule\b|arrange\b|reserve\b))/u,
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
    /^(?:(?:hi|hello|hey)[, ]+)?(?:please )?(?:(?:i|we) (?:really )?(?:need|want|would like)(?: to (?:book|schedule|arrange|reserve|make|get|have))? |(?:(?:can|could|would|will) (?:i|we|you) )?(?:please )?(?:book|schedule|arrange|reserve|make|get|have)(?: me| us)? )(?:a |an |the |some )?(?:booking|appointment|meeting|consultation|reservation|slot|call)\b(?:[,\s]+.*)?$/u.test(
      request,
    ) ||
    /(?:^|[,.!?]\s+)(?:please\s+)?(?:(?:i|we)\s+(?:really\s+)?(?:need|want|would\s+like)\s+(?:to\s+)?(?:book|schedule|arrange|request)\s+|(?:book|schedule|arrange|request)\s+)(?:a\s+|an\s+)?(?:meeting|appointment|consultation|call)\b/u.test(
      request,
    ) ||
    /(?:meeting|appointment|booking|call|consultation|मीटिंग|अपॉइंटमेंट)\s+(?:(?:(?:milne|baat\s+karne|karne|lene)\s+(?:ka|ki|ke(?:\s+liye)?)|(?:ka|ki|ke(?:\s+liye)?))\s+)?(?:chahiye|book\s+karn[ai]\s+hai|karwan[ai]\s+hai|karn[ai]\s+hai|lena\s+hai|book\s+kar\s*(?:do|de|dijiye|dejiye|dena|kijiye|kijye)|book\s+kardo|book\s+kr\s*(?:do|de|dijiye)|karwa\s*(?:do|de|dijiye|dejiye|dena)|fix\s*(?:karn[ai]\s+hai|kar\s*(?:do|de|dijiye|dejiye|dena))|schedule\s*(?:karn[ai]\s+hai|kar\s*(?:do|de|dijiye|dejiye|dena))|arrange\s*(?:karn[ai]\s+hai|kar\s*(?:do|de|dijiye|dejiye|dena))|rakhn[ai]\s+hai|चाहिए|करनी है|करवा\s*(?:ओ|दें|दीजिए)|बुक\s+कर\s*(?:दो|दें|दीजिए))(?=\s|[,.!?]|$)/iu.test(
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
    // Repair common spellings only for date parsing. Keep the customer's
    // original text for source attribution and AI request coverage.
    .replace(/\b(?:tommorow|tommorrow|tomorow|tomorroww)\b/gu, 'tomorrow')
    .replace(/[०-९]/gu, (digit) => String(digit.charCodeAt(0) - 0x966));
  const today = DateTime.fromJSDate(now, { zone: timezone }).startOf('day');
  if (!today.isValid) return null;
  const explicitDates = Array.from(
    input.matchAll(/(?:^|\s)(\d{4}-\d{2}-\d{2})(?=\s|[,.!?]|$)/gu),
  );
  const namedMonthDates = extractNamedMonthDates(input, today, timezone);
  const slashDashDates: DateTime[] = [];
  let hasAmbiguousNumericDate = false;
  for (const match of input.matchAll(
    /(?:^|\s)(\d{1,2})[/-](\d{1,2})(?:[/-](\d{4}))?(?=\s|[,.!?]|$)/gu,
  )) {
    const first = Number(match[1]);
    const second = Number(match[2]);
    const explicitYear = match[3] ? Number(match[3]) : undefined;
    if (
      first < 1 ||
      second < 1 ||
      first > 31 ||
      second > 31 ||
      (first > 12 && second > 12)
    ) {
      continue;
    }
    let dayNum: number;
    let monthNum: number;
    if (first > 12 && second <= 12) {
      dayNum = first;
      monthNum = second;
    } else if (second > 12 && first <= 12) {
      monthNum = first;
      dayNum = second;
    } else if (first === second && first <= 12) {
      dayNum = first;
      monthNum = second;
    } else {
      hasAmbiguousNumericDate = true;
      continue;
    }
    const parsed = parseCalendarDate(
      dayNum,
      monthNum,
      explicitYear,
      today,
      timezone,
    );
    if (parsed) slashDashDates.push(parsed);
  }
  if (hasAmbiguousNumericDate) return 'AMBIGUOUS';
  const weekdaysMentioned = Array.from(
    input.matchAll(
      /\b(next )?(monday|tuesday|wednesday|thursday|friday|saturday|sunday)\b/gu,
    ),
  );
  const relativeDaysMentioned = Array.from(
    input.matchAll(
      /(?:^|\s)(?:day\s+after\s+tomorrow|tomorrow|today|aaj|आज|kal|कल|parso|parson|परसों)(?=\s|[,.!?]|$)/gu,
    ),
  );
  const isoDate = explicitDates[0]?.[1];
  const calendarDay = isoDate
    ? DateTime.fromISO(isoDate, { zone: timezone })
    : (namedMonthDates[0] ?? slashDashDates[0]);
  const weekday = weekdaysMentioned[0];
  // A matching weekday beside a calendar date describes the same day.
  const redundantWeekday =
    weekdaysMentioned.length === 1 &&
    !weekday?.[1] &&
    weekdays[Number(calendarDay?.weekday) - 1] === weekday?.[2] &&
    calendarDay?.isValid === true;
  if (
    explicitDates.length +
      namedMonthDates.length +
      slashDashDates.length +
      (redundantWeekday ? 0 : weekdaysMentioned.length) +
      relativeDaysMentioned.length >
      1 ||
    /\b(?:or|ya)\b|(?:^|\s)या(?=\s|$)/u.test(input)
  ) {
    return 'AMBIGUOUS';
  }
  let day: DateTime = today;
  if (calendarDay) day = calendarDay;
  else if (/\bday\s+after\s+tomorrow\b/u.test(input))
    day = today.plus({ days: 2 });
  else if (/\btomorrow\b/u.test(input)) day = today.plus({ days: 1 });
  else if (weekday?.[2]) {
    const delta = (weekdays.indexOf(weekday[2]) + 1 - today.weekday + 7) % 7;
    if (weekday[1])
      day = today.plus({
        days: 8 - today.weekday + weekdays.indexOf(weekday[2]),
      });
    else day = today.plus({ days: delta });
  } else if (/(?:^|\s)(?:kal|कल)(?=\s|[,.!?]|$)/u.test(input)) {
    // This parser is for future booking preferences, not general history.
    if (/\b(?:yesterday|ago|was|were|tha|thi|the)\b/u.test(input))
      return 'AMBIGUOUS';
    day = today.plus({ days: 1 });
  } else if (/(?:^|\s)(?:parso|parson|परसों)(?=\s|[,.!?]|$)/u.test(input)) {
    if (/\b(?:yesterday|ago|was|were|tha|thi|the)\b/u.test(input))
      return 'AMBIGUOUS';
    day = today.plus({ days: 2 });
  } else if (!/(?:^|\s)(?:today|aaj|आज)(?=\s|[,.!?]|$)/u.test(input))
    return null;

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
    if (
      meridiem !== 'am' &&
      meridiem !== 'pm' &&
      (evening || afternoon) === morning
    ) {
      return 'AMBIGUOUS';
    }
    const from =
      ((hour % 12) +
        (meridiem === 'pm' || (meridiem !== 'am' && (evening || afternoon))
          ? 12
          : 0)) *
        60 +
      minute;
    const before = /\bbefore\s+\d/u.test(input);
    const after = /\bafter\s+\d/u.test(input);
    if (before && after) return 'AMBIGUOUS';
    if (after) return { date, from, until: 1440 };
    if (before) return from > 0 ? { date, from: 0, until: from } : null;
    return { date, from, until: from + 1 };
  }
  const clock24 = /(?:^|\s)([01]\d|2[0-3]):([0-5]\d)(?=\s|[,.!?]|$)/u.exec(
    input,
  );
  if (clock24) {
    const from = Number(clock24[1]) * 60 + Number(clock24[2]);
    return { date, from, until: from + 1 };
  }
  if (/(?:^|\s)(?:afternoon|dopahar|दोपहर)(?=\s|[,.!?]|$)/u.test(input)) {
    return { date, from: 720, until: 1020 };
  }
  if (/(?:^|\s)(?:evening|shaam|sham|शाम)(?=\s|[,.!?]|$)/u.test(input)) {
    return { date, from: 1020, until: 1440 };
  }
  if (/(?:^|\s)(?:morning|subah|सुबह)(?=\s|[,.!?]|$)/u.test(input)) {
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

export function closestPreferredSlots(
  slots: string[],
  timezone: string,
  preference: BookingPreference,
  limit = 10,
): string[] {
  if (
    slots.length === 0 ||
    preference.from === undefined ||
    preference.until === undefined
  ) {
    return slots.slice(0, limit);
  }
  const target =
    preference.until - preference.from > 1
      ? Math.round((preference.from + preference.until) / 2)
      : preference.from;
  return slots
    .map((slot, index) => {
      const local = DateTime.fromISO(slot, { zone: timezone });
      const minute = local.hour * 60 + local.minute;
      return { slot, index, distance: Math.abs(minute - target) };
    })
    .sort(
      (left, right) =>
        left.distance - right.distance || left.index - right.index,
    )
    .slice(0, limit)
    .sort((left, right) => left.index - right.index)
    .map((entry) => entry.slot);
}

export function isAffirmativeBookingReply(text: string): boolean {
  const normalized = text
    .normalize('NFKC')
    .toLowerCase()
    .trim()
    .replace(/[.!?]+$/gu, '')
    .replace(/\s+/gu, ' ');
  return /^(?:yes|yeah|yep|sure|ok|okay|please|go ahead|haan|han|ha|haan ji|hanji|ji|bilkul|हाँ|हां|जी|बिल्कुल)(?:[, ]+(?:please|thanks|thank you|check|karo|dikhao))?$/u.test(
    normalized,
  );
}
