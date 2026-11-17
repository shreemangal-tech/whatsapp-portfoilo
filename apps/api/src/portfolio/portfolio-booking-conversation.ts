import type { BookingPreference } from '@clinic/contracts';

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
