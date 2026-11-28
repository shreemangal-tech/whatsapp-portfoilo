import type {
  BookingIntakeStage,
  BookingPreference,
  BusinessAssistantIntent,
} from '@clinic/contracts';
import { z } from 'zod';
import {
  closestPreferredSlots,
  filterPreferredSlots,
} from './portfolio-booking-preference.js';
import {
  isWorkflowHelpQuestion,
  looksLikeQuestion,
} from './portfolio-inquiry-flow.js';
import { noUpcomingPortfolioMeetingsReply } from './portfolio-whatsapp-menu.js';

export const bookingNumberPrompt =
  'Reply with a meeting number from the list, or MENU to go back.';
export const bookingActionPrompt = 'Reply CANCEL, CHANGE, or MENU.';
export const bookingConfirmPrompt = 'Reply YES to confirm, or MENU to exit.';
export const bookingChangeHelp =
  'The owner will help you change this meeting. Your current booking is unchanged. Please share your preferred date and time.';
export const bookingChangeDatePrompt =
  'Which new day would you like? Try "tomorrow", "Monday", or "Dec 5". Your current booking stays saved until you confirm the change.';
export const bookingChangeUnavailable =
  'That change is no longer available. Reply MY BOOKINGS to refresh, or OWNER for help.';
export const bookingManageUnavailable =
  'That meeting is no longer available to manage. Reply MY BOOKINGS to refresh.';

export function portfolioBookingsList(
  bookings: readonly { startsAt: Date; status: string }[],
  timezone: string,
): string {
  if (bookings.length === 0) return noUpcomingPortfolioMeetingsReply;
  const lines = bookings.map(
    (booking, index) =>
      `${String(index + 1)}. ${portfolioBookingTime(booking.startsAt, timezone)} · ${booking.status === 'CONFIRMED' ? 'Confirmed' : 'Awaiting approval'}`,
  );
  return `Your upcoming meetings:\n${lines.join('\n')}\nReply with a number to manage a meeting, or MENU to go back.`;
}

export function portfolioManageBookingPrompt(
  startsAt: Date,
  timezone: string,
): string {
  return `Meeting on ${portfolioBookingTime(startsAt, timezone)}. Reply CANCEL to cancel, CHANGE to choose another time, or MENU.`;
}

export function portfolioCancelBookingPrompt(
  startsAt: Date,
  timezone: string,
): string {
  return `Cancel your meeting on ${portfolioBookingTime(startsAt, timezone)}? Reply YES to cancel or MENU to keep it.`;
}

export function portfolioMoveBookingPrompt(
  startsAt: Date,
  timezone: string,
): string {
  return `Move your meeting to ${portfolioBookingTime(startsAt, timezone)}? Reply YES to confirm or MENU to keep the original time.`;
}

const bookingIntakePrompts = {
  NAME: 'Please reply with your name, for example Priya Sharma, or reply MENU.',
  MEETING_EMAIL:
    'Please reply with your email, for example name@example.com, or reply MENU.',
  MEETING_PURPOSE: 'Please reply with a short meeting reason, or reply MENU.',
} satisfies Record<BookingIntakeStage, string>;

export function isBookingIntakeStage(
  stage: string,
): stage is BookingIntakeStage {
  return Object.hasOwn(bookingIntakePrompts, stage);
}

export function bookingIntakeInterruption(
  stage: BookingIntakeStage,
  input: string,
  intent: BusinessAssistantIntent,
): string | undefined {
  const reminder = bookingIntakePrompts[stage];
  if (isWorkflowHelpQuestion(input)) return reminder;
  const question = looksLikeQuestion(input);
  if (question) {
    return (
      "I don't have a published answer to that question. Reply OWNER to ask the business.\n\n" +
      reminder
    );
  }
  if (
    [
      'help',
      'skip',
      'back',
      'yes',
      'no',
      'inquiry',
      'book',
      'change',
      'my bookings',
    ].includes(input.toLowerCase()) ||
    intent !== 'UNKNOWN' ||
    /^portfolio:/i.test(input)
  )
    return reminder;
}

export function bookingIntakeReminder(stage: BookingIntakeStage): string {
  return bookingIntakePrompts[stage];
}

export const meetingNameSchema = z.string().max(120).regex(/\p{L}/u);
export const meetingEmailSchema = z.email().max(254);
export const meetingPurposeSchema = z.string().min(3).max(500);
export const invalidMeetingName =
  'Please reply with your name (up to 120 characters), or reply MENU.';
export const invalidMeetingEmail =
  'Please enter a valid email address, or reply MENU to exit.';
export const invalidMeetingPurpose =
  'Enter a short meeting reason (3–500 characters), or reply MENU.';
export const requestMeetingEmail =
  'What email address should the owner use for this meeting? Reply MENU to exit.';
export const requestMeetingPurposeWithCompany =
  'What would you like to discuss? Reply MENU to go back.';
export const requestMeetingPurpose =
  'What would you like to discuss? If this is for a company, please include its name. Reply MENU to go back.';
export const bookingSlotUnavailable =
  'That time is no longer available. Please send another date (like "tomorrow" or "Dec 5").';
export const bookingIntakeUnavailable =
  'Availability changed. Reply 1 to start again.';

export function formatFriendlyIsoDate(isoDate: string): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(isoDate);
  if (!match) return isoDate;
  const date = new Date(
    Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3])),
  );
  if (Number.isNaN(date.getTime())) return isoDate;
  return new Intl.DateTimeFormat('en-US', {
    timeZone: 'UTC',
    weekday: 'short',
    month: 'short',
    day: 'numeric',
  }).format(date);
}

export const bookingDatePrompt =
  'What date works best for you? Try "tomorrow", "Monday", or "Dec 5" (and add morning, afternoon, or a time like 3 PM). Reply MENU to go back.';
export const ambiguousBookingDatePrompt =
  'Please send one clear day (like "tomorrow" or "Dec 5") and add AM or PM if you want an exact time.';
export const onlineBookingUnavailable =
  'Self-booking is turned off right now. Reply 4 to message the owner directly.';
export const ambiguousBookingSlotPrompt =
  'Please add AM or PM (for example, 3 PM), or reply with a number from the list above.';
export const bookingSideQuestionFallback =
  'I could not answer that from the published business information. Reply OWNER to ask the business, or continue with your selection.';

export function noMatchingBookingSlotsReply(isoDate: string): string {
  return `No open times match ${formatFriendlyIsoDate(isoDate)}. Please send a different date.`;
}

export function closestBookingSlotsReply(
  isoDate: string,
  listingText: string,
): string {
  return `Your exact requested time is not available on ${formatFriendlyIsoDate(isoDate)}. Closest open times:\n${listingText}`;
}

export function matchBookingTypeChoice<T extends { id: string; name: string }>(
  input: string,
  types: readonly T[],
  typeChoices?: readonly string[],
): T | undefined {
  const trimmed = input.trim();
  const numberReply = /^(\d+)[.)]?$/.exec(trimmed)?.[1];
  if (numberReply) {
    const choiceId = typeChoices?.[Number(numberReply) - 1];
    return choiceId ? types.find((type) => type.id === choiceId) : undefined;
  }
  const available = typeChoices?.length
    ? types.filter((type) => typeChoices.includes(type.id))
    : types;
  if (available.some((type) => type.id === trimmed)) {
    return available.find((type) => type.id === trimmed);
  }
  const normalized = trimmed
    .normalize('NFKC')
    .toLowerCase()
    .replace(/^\d+[.)]\s*/u, '')
    .replace(/\s*\(\d+\s*min(?:utes?)?\)$/iu, '')
    .replace(/\s+/gu, ' ')
    .trim();
  if (normalized.length < 3 || looksLikeQuestion(trimmed)) return undefined;
  const exact = available.find(
    (type) =>
      type.name.normalize('NFKC').toLowerCase().replace(/\s+/gu, ' ').trim() ===
      normalized,
  );
  if (exact) return exact;
  if (normalized.length < 4) return undefined;
  const partial = available.filter((type) => {
    const typeName = type.name
      .normalize('NFKC')
      .toLowerCase()
      .replace(/\s+/gu, ' ')
      .trim();
    return typeName.includes(normalized) || normalized.includes(typeName);
  });
  return partial.length === 1 ? partial[0] : undefined;
}

export async function bookingEntry(
  types: readonly { id: string; name: string }[],
  naturalBooking: boolean,
  menuText: string,
  timezone: string,
  preference: BookingPreference | 'AMBIGUOUS' | null,
  slots: (meetingTypeId: string, date: string) => Promise<string[]>,
) {
  const preferred =
    naturalBooking && preference !== 'AMBIGUOUS' ? preference : null;
  const preferences = preferred ? { preference: preferred } : {};
  const onlyType = types.length === 1 ? types[0] : undefined;
  if (naturalBooking && onlyType) {
    return bookingTypeSelected(onlyType, timezone, preference, slots);
  }
  return {
    state: {
      stage: 'TYPE' as const,
      typeChoices: types.slice(0, 20).map(({ id }) => id),
      ...preferences,
    },
    reply: menuText,
  };
}

export async function bookingTypeSelected(
  type: { id: string; name: string },
  timezone: string,
  preference: BookingPreference | 'AMBIGUOUS' | null,
  slots: (meetingTypeId: string, date: string) => Promise<string[]>,
) {
  if (preference && preference !== 'AMBIGUOUS') {
    const entry = await bookingAvailabilityForDate(
      type.id,
      timezone,
      preference,
      slots,
    );
    return { ...entry, reply: `${type.name}\n${entry.reply}` };
  }
  return {
    state: { stage: 'DATE' as const, meetingTypeId: type.id },
    reply:
      preference === 'AMBIGUOUS'
        ? ambiguousBookingDatePrompt
        : selectedMeetingTypePrompt(type.name, timezone),
  };
}

export async function bookingAvailabilityForDate(
  meetingTypeId: string,
  timezone: string,
  preference: BookingPreference,
  slots: (meetingTypeId: string, date: string) => Promise<string[]>,
  requestedDaySlots?: string[],
) {
  const daySlots =
    requestedDaySlots ?? (await slots(meetingTypeId, preference.date));
  const requested = bookingDateOptions(
    meetingTypeId,
    daySlots,
    timezone,
    preference,
  );
  // A broad time preference can miss even when the date has openings.
  const date = new Date(`${preference.date}T00:00:00Z`);
  if (requested.state.stage === 'SLOT' || !Number.isFinite(date.getTime()))
    return requested;
  if (daySlots.length) {
    const otherTimes = bookingDateOptions(meetingTypeId, daySlots, timezone, {
      date: preference.date,
    });
    return {
      ...otherTimes,
      reply: `No open times match your preferred time on ${formatFriendlyIsoDate(preference.date)}. Other openings that day:
${otherTimes.reply}`,
    };
  }
  // Search a bounded number of calendar dates. The existing slot query
  // applies local hours, closures, booking limits and occupied time.
  for (let offset = 0; offset < 7; offset += 1) {
    date.setUTCDate(date.getUTCDate() + 1);
    const nextDate = date.toISOString().slice(0, 10);
    const openings = await slots(meetingTypeId, nextDate);
    if (!openings.length) continue;
    const alternative = bookingDateOptions(meetingTypeId, openings, timezone, {
      ...preference,
      date: nextDate,
    });
    const available =
      alternative.state.stage === 'SLOT'
        ? alternative
        : bookingDateOptions(meetingTypeId, openings, timezone, {
            date: nextDate,
          });
    return {
      ...available,
      reply: `No openings on ${formatFriendlyIsoDate(preference.date)}. Here are the next available options:
${available.reply}`,
    };
  }
  return requested;
}

export function bookingDateOptions(
  meetingTypeId: string,
  slots: string[],
  timezone: string,
  preference: BookingPreference,
) {
  const matching = filterPreferredSlots(slots, timezone, preference);
  const useClosest =
    matching.length === 0 && slots.length > 0 && preference.from !== undefined;
  const listing = portfolioSlotList(
    useClosest ? closestPreferredSlots(slots, timezone, preference) : matching,
    timezone,
    0,
    preference.date,
  );
  if (listing.choices.length === 0) {
    return {
      state: { stage: 'DATE' as const, meetingTypeId },
      reply: noMatchingBookingSlotsReply(preference.date),
    };
  }
  return {
    state: {
      stage: 'SLOT' as const,
      meetingTypeId,
      preference,
      date: preference.date,
      slotChoices: listing.choices,
      page: listing.page,
    },
    reply: useClosest
      ? closestBookingSlotsReply(preference.date, listing.text)
      : listing.text,
  };
}

export function selectedMeetingTypePrompt(
  name: string,
  _timezone: string,
  preference?: BookingPreference,
): string {
  return preference
    ? `Got it — ${name}. Check open times for ${formatFriendlyIsoDate(preference.date)}? Reply YES, or send another day (like "tomorrow" or "Dec 5").`
    : `Let’s find a time for ${name}. Which day would you like to meet? You can say “tomorrow”, “Monday afternoon”, or “Dec 5 at 3 PM”.`;
}

export function selectedMeetingSlotPrompt(
  slot: string,
  timezone: string,
  knownName?: string,
): string {
  const detail = knownName ? requestMeetingEmail : 'What is your name?';
  return `You’ve selected ${portfolioBookingTime(new Date(slot), timezone)}. ${detail}`;
}

export function meetingClockOnly(instant: string, timezone: string): string {
  return new Intl.DateTimeFormat('en', {
    timeZone: timezone,
    hour: 'numeric',
    minute: '2-digit',
  }).format(new Date(instant));
}

export function meetingLocalTime(instant: string, timezone: string): string {
  return new Intl.DateTimeFormat('en', {
    timeZone: timezone,
    hour: 'numeric',
    minute: '2-digit',
    timeZoneName: 'shortOffset',
  }).format(new Date(instant));
}

const MAX_PAGE_SIZE = 10;

export function portfolioSlotList(
  slots: string[],
  timezone: string,
  requestedPage: number,
  isoDate?: string,
) {
  const lastPage = Math.max(0, Math.ceil(slots.length / MAX_PAGE_SIZE) - 1);
  const page = Math.min(lastPage, Math.max(0, requestedPage));
  const offset = page * MAX_PAGE_SIZE;
  const choices = slots.slice(offset, offset + MAX_PAGE_SIZE);
  if (choices.length === 0) {
    return {
      page,
      choices,
      text: 'No open times available on that day. Send another date (like "tomorrow" or "Dec 5").',
    };
  }
  const times = slots.map((slot) => meetingClockOnly(slot, timezone));
  const repeatedTimes = new Set(
    times.filter((time, index) => times.indexOf(time) !== index),
  );
  const lines = choices.map((slot, index) => {
    const time = meetingClockOnly(slot, timezone);
    const label = repeatedTimes.has(time)
      ? meetingLocalTime(slot, timezone)
      : time;
    return `${String(index + 1)}. ${label}`;
  });
  const header = isoDate
    ? `Available times for ${formatFriendlyIsoDate(isoDate)} (${timezone} time):`
    : `Available times (${timezone} time):`;
  const text =
    `${header}\n${lines.join('\n')}\nReply with a number to pick a time.` +
    (page < lastPage ? '\nReply MORE for later times.' : '') +
    (page > 0 ? '\nReply BACK for earlier times.' : '');
  return { page, choices, text };
}

export function portfolioBookingTime(startsAt: Date, timezone: string): string {
  const day = new Intl.DateTimeFormat('en', {
    timeZone: timezone,
    weekday: 'short',
    year: 'numeric',
    month: 'short',
    day: 'numeric',
  }).format(startsAt);
  return `${day}, ${meetingLocalTime(startsAt.toISOString(), timezone)}`;
}
