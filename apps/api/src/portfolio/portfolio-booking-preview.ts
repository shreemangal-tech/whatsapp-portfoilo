import type {
  BookingPreference,
  BookingPreview,
  BusinessAssistantPreviewResponse,
} from '@clinic/contracts';
import {
  ambiguousBookingDatePrompt,
  ambiguousBookingSlotPrompt,
  bookingDatePrompt,
  onlineBookingUnavailable,
  portfolioSlotList,
  selectedMeetingSlotPrompt,
  selectedMeetingTypePrompt,
} from './portfolio-booking-conversation.js';
import {
  filterPreferredSlots,
  parseBookingPreference,
} from './portfolio-booking-preference.js';
import type { PortfolioMenuMeetingType } from './portfolio-whatsapp-menu.js';

export async function previewBookingTurn({
  booking,
  question,
  now,
  timezone,
  meetingTypes,
  bookable,
  preference,
  bookingMenu,
  slots,
}: {
  booking: BookingPreview;
  question: string;
  now: Date;
  timezone: string;
  meetingTypes: readonly PortfolioMenuMeetingType[];
  bookable: boolean;
  preference: BookingPreference | 'AMBIGUOUS' | null;
  bookingMenu: string;
  slots: (meetingTypeId: string, date: string) => Promise<string[]>;
}): Promise<
  Pick<
    BusinessAssistantPreviewResponse,
    'reply' | 'booking' | 'bookingSlotSelected'
  >
> {
  const choice = /^([0-9]+)[.)]?$/.exec(question)?.[1];
  const normalized = question.toLowerCase();
  if (booking.stage === 'TYPE') {
    const selected = bookable
      ? meetingTypes.find(
          (type) => type.id === booking.typeChoices[Number(choice) - 1],
        )
      : undefined;
    if (!selected) {
      return {
        reply: bookingMenu,
        ...(bookable
          ? {
              booking: {
                ...booking,
                typeChoices: meetingTypes.slice(0, 20).map(({ id }) => id),
              },
            }
          : {}),
      };
    }
    return {
      reply: selectedMeetingTypePrompt(
        selected.name,
        timezone,
        booking.preference,
      ),
      booking: {
        stage: 'DATE',
        meetingTypeId: selected.id,
        ...(booking.preference ? { preference: booking.preference } : {}),
      },
    };
  }
  if (
    !bookable ||
    !meetingTypes.some(({ id }) => id === booking.meetingTypeId)
  ) {
    return {
      reply:
        booking.stage === 'DATE'
          ? onlineBookingUnavailable
          : 'Availability changed. Reply 1 to start a new meeting request.',
    };
  }
  let requested: BookingPreference;
  let page = 0;
  if (booking.stage === 'DATE') {
    const date = normalized === 'yes' ? booking.preference : preference;
    if (date === 'AMBIGUOUS')
      return { reply: ambiguousBookingDatePrompt, booking };
    if (!date) return { reply: bookingDatePrompt, booking };
    requested = date;
  } else {
    const selected = booking.slotChoices[Number(choice) - 1];
    if (selected) {
      return {
        reply: selectedMeetingSlotPrompt(selected, timezone),
        bookingSlotSelected: true,
      };
    }
    const slotRequest =
      preference ??
      (choice === undefined
        ? parseBookingPreference(
            booking.preference.date + ' ' + question,
            now,
            timezone,
          )
        : null);
    if (slotRequest === 'AMBIGUOUS')
      return { reply: ambiguousBookingSlotPrompt, booking };
    requested =
      slotRequest && (slotRequest.from !== undefined || preference !== null)
        ? slotRequest
        : booking.preference;
    page =
      booking.page +
      (['more', 'next'].includes(normalized)
        ? 1
        : ['previous', 'back'].includes(normalized)
          ? -1
          : 0);
  }
  const matching = filterPreferredSlots(
    await slots(booking.meetingTypeId, requested.date),
    timezone,
    requested,
  );
  if (booking.stage === 'DATE' && matching.length === 0) {
    return {
      reply: `No available times match ${requested.date} in ${timezone}. Send another date or time.`,
      booking,
    };
  }
  const listing = portfolioSlotList(matching, timezone, page);
  return {
    reply: `${requested.date} · ${timezone}\n${listing.text}`,
    booking: listing.choices.length
      ? {
          stage: 'SLOT',
          meetingTypeId: booking.meetingTypeId,
          preference: requested,
          slotChoices: listing.choices,
          page: listing.page,
        }
      : {
          stage: 'DATE',
          meetingTypeId: booking.meetingTypeId,
          preference: booking.preference,
        },
  };
}
