import type {
  BookingIntakeStage,
  BookingPreference,
  BusinessAssistantIntent,
} from '@clinic/contracts';
import { z } from 'zod';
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
  'Send your preferred date in YYYY-MM-DD format. Your current time stays booked until you confirm a new time.';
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
export const requestMeetingPurpose =
  'Which business or company are you representing, and what would you like to discuss? If this is personal, say Individual. Reply MENU to exit.';
export const bookingSlotUnavailable =
  'That slot is no longer available. Please choose another date (YYYY-MM-DD).';
export const bookingIntakeUnavailable =
  'Availability changed. Reply 1 to start again.';

export const bookingDatePrompt =
  'Send a date in YYYY-MM-DD format or try “tomorrow evening”. Reply MENU to exit.';
export const ambiguousBookingDatePrompt =
  'Please send the exact date in YYYY-MM-DD format and include AM or PM if you want a specific time.';
export const onlineBookingUnavailable =
  'Online booking is unavailable. Reply 4 to talk to the owner.';
export const ambiguousBookingSlotPrompt =
  'Please specify AM or PM, or choose a number from the list.';
export const bookingSideQuestionFallback =
  'I could not answer that from the published business information. Reply OWNER to ask the business, or continue with your selection.';

export function selectedMeetingTypePrompt(
  name: string,
  timezone: string,
  preference?: BookingPreference,
): string {
  return preference
    ? `You selected ${name}. Reply YES to check ${preference.date} in ${timezone}, or send another date.`
    : `You selected ${name}. Send a date in YYYY-MM-DD format, or try “tomorrow evening”. Use a date and AM or PM when “kal” or the time is ambiguous.`;
}

export function selectedMeetingSlotPrompt(
  slot: string,
  timezone: string,
): string {
  return `Selected ${meetingLocalTime(slot, timezone)}. Please reply with your name to request this meeting.`;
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
) {
  const lastPage = Math.max(0, Math.ceil(slots.length / MAX_PAGE_SIZE) - 1);
  const page = Math.min(lastPage, Math.max(0, requestedPage));
  const offset = page * MAX_PAGE_SIZE;
  const choices = slots.slice(offset, offset + MAX_PAGE_SIZE);
  if (choices.length === 0) {
    return {
      page,
      choices,
      text: 'No available times. Send another date in YYYY-MM-DD format.',
    };
  }
  const lines = choices.map(
    (slot, index) =>
      `${String(index + 1)}. ${meetingLocalTime(slot, timezone)}`,
  );
  const text =
    `Available times (${timezone}):\n${lines.join('\n')}\nReply with a number.` +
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
