import {
  formatBusinessMeetingNotice,
  type BookingPreference,
  type BookingPreview,
  type BusinessAssistantPreviewResponse,
  type BusinessBookingPolicy,
} from '@clinic/contracts';
import {
  ambiguousBookingDatePrompt,
  ambiguousBookingSlotPrompt,
  bookingDatePrompt,
  bookingIntakeUnavailable,
  bookingSlotUnavailable,
  invalidMeetingEmail,
  invalidMeetingName,
  invalidMeetingPurpose,
  meetingEmailSchema,
  meetingNameSchema,
  meetingPurposeSchema,
  onlineBookingUnavailable,
  portfolioSlotList,
  requestMeetingEmail,
  requestMeetingPurpose,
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
  bookingMode,
  preference,
  bookingMenu,
  slots,
}: {
  booking: BookingPreview;
  question: string;
  now: Date;
  timezone: string;
  meetingTypes: readonly PortfolioMenuMeetingType[];
  bookingMode: BusinessBookingPolicy['mode'] | undefined;
  preference: BookingPreference | 'AMBIGUOUS' | null;
  bookingMenu: string;
  slots: (meetingTypeId: string, date: string) => Promise<string[]>;
}): Promise<
  Pick<
    BusinessAssistantPreviewResponse,
    'reply' | 'booking' | 'bookingCompleted'
  >
> {
  const choice = /^([0-9]+)[.)]?$/.exec(question)?.[1];
  const normalized = question.toLowerCase();
  const bookable =
    bookingMode === 'INSTANT' || bookingMode === 'OWNER_APPROVAL';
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
  const meetingType = meetingTypes.find(
    ({ id }) => id === booking.meetingTypeId,
  );
  if (!bookable || !meetingType) {
    return {
      reply:
        booking.stage === 'DATE'
          ? onlineBookingUnavailable
          : 'slot' in booking
            ? bookingIntakeUnavailable
            : 'Availability changed. Reply 1 to start a new meeting request.',
    };
  }
  if ('slot' in booking) {
    if (booking.stage === 'NAME') {
      return meetingNameSchema.safeParse(question).success
        ? {
            reply: requestMeetingEmail,
            booking: { ...booking, stage: 'MEETING_EMAIL' },
          }
        : { reply: invalidMeetingName, booking };
    }
    if (booking.stage === 'MEETING_EMAIL') {
      return meetingEmailSchema.safeParse(question).success
        ? {
            reply: requestMeetingPurpose,
            booking: { ...booking, stage: 'MEETING_PURPOSE' },
          }
        : { reply: invalidMeetingEmail, booking };
    }
    if (!meetingPurposeSchema.safeParse(question).success)
      return { reply: invalidMeetingPurpose, booking };
    const available = await slots(booking.meetingTypeId, booking.date);
    if (!available.includes(booking.slot)) {
      return {
        reply: bookingSlotUnavailable,
        booking: { stage: 'DATE', meetingTypeId: booking.meetingTypeId },
      };
    }
    return {
      reply: formatBusinessMeetingNotice(
        {
          startsAt: booking.slot,
          endsAt: new Date(
            Date.parse(booking.slot) + meetingType.durationMinutes * 60_000,
          ).toISOString(),
          status: bookingMode === 'INSTANT' ? 'CONFIRMED' : 'PENDING',
        },
        timezone,
      ),
      bookingCompleted: true,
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
        booking: {
          stage: 'NAME',
          meetingTypeId: booking.meetingTypeId,
          date: booking.preference.date,
          slot: selected,
        },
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
