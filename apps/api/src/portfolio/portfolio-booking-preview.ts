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
  bookingActionPrompt,
  bookingChangeDatePrompt,
  bookingChangeHelp,
  bookingChangeUnavailable,
  bookingConfirmPrompt,
  bookingDatePrompt,
  bookingIntakeUnavailable,
  bookingSlotUnavailable,
  bookingManageUnavailable,
  bookingNumberPrompt,
  closestBookingSlotsReply,
  invalidMeetingEmail,
  invalidMeetingName,
  invalidMeetingPurpose,
  matchBookingTypeChoice,
  meetingEmailSchema,
  meetingNameSchema,
  meetingPurposeSchema,
  bookingAvailabilityForDate,
  onlineBookingUnavailable,
  portfolioSlotList,
  portfolioCancelBookingPrompt,
  portfolioManageBookingPrompt,
  portfolioMoveBookingPrompt,
  requestMeetingEmail,
  requestMeetingPurpose,
  selectedMeetingSlotPrompt,
  bookingTypeSelected,
} from './portfolio-booking-conversation.js';
import {
  closestPreferredSlots,
  filterPreferredSlots,
  isAffirmativeBookingReply,
  parseBookingPreference,
} from './portfolio-booking-preference.js';
import { conflictingMeridiemPrompt } from './portfolio-turn-repair.js';
import type { PortfolioMenuMeetingType } from './portfolio-whatsapp-menu.js';

export async function previewBookingTurn({
  booking,
  question,
  now,
  timezone,
  meetingTypes,
  bookingMode,
  bookable: bookableOverride,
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
  bookable?: boolean;
  preference: BookingPreference | 'AMBIGUOUS' | null;
  bookingMenu: string;
  slots: (meetingTypeId: string, date: string) => Promise<string[]>;
}): Promise<
  Pick<
    BusinessAssistantPreviewResponse,
    'reply' | 'booking' | 'bookingCompleted' | 'handoff'
  >
> {
  const choice = /^([0-9]+)[.)]?$/.exec(question)?.[1];
  const normalized = question.toLowerCase();
  const bookable =
    bookableOverride ??
    (bookingMode === 'INSTANT' || bookingMode === 'OWNER_APPROVAL');
  if (booking.stage === 'TYPE') {
    const selected = bookable
      ? matchBookingTypeChoice(question, meetingTypes, booking.typeChoices)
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
    const entry = await bookingTypeSelected(
      selected,
      timezone,
      preference ?? booking.preference ?? null,
      slots,
    );
    return { reply: entry.reply, booking: entry.state };
  }
  if (!('meetingTypeId' in booking)) {
    const { sampleMeeting } = booking;
    const startsAt = new Date(sampleMeeting.startsAt);
    if (startsAt <= now) return { reply: bookingManageUnavailable };
    if (booking.stage === 'BOOKINGS') {
      return Number(choice) === 1
        ? {
            reply: portfolioManageBookingPrompt(startsAt, timezone),
            booking: { ...booking, stage: 'BOOKING_ACTION' },
          }
        : { reply: bookingNumberPrompt, booking };
    }
    if (booking.stage === 'BOOKING_ACTION') {
      if (normalized === 'cancel') {
        return {
          reply: portfolioCancelBookingPrompt(startsAt, timezone),
          booking: { ...booking, stage: 'CANCEL_CONFIRM' },
        };
      }
      if (normalized !== 'change')
        return { reply: bookingActionPrompt, booking };
      if (
        bookingMode !== 'INSTANT' ||
        !meetingTypes.some(({ id }) => id === sampleMeeting.meetingTypeId)
      )
        return { reply: bookingChangeHelp, handoff: true };
      return {
        reply: bookingChangeDatePrompt,
        booking: {
          stage: 'DATE',
          meetingTypeId: sampleMeeting.meetingTypeId,
          sampleMeeting,
        },
      };
    }
    if (normalized !== 'yes') return { reply: bookingConfirmPrompt, booking };
    let outcome = {
      startsAt: sampleMeeting.startsAt,
      endsAt: sampleMeeting.endsAt,
      status: 'CANCELLED' as 'CANCELLED' | 'CONFIRMED',
    };
    if ('slot' in booking) {
      const type = meetingTypes.find(
        ({ id }) => id === sampleMeeting.meetingTypeId,
      );
      if (
        bookingMode !== 'INSTANT' ||
        !type ||
        !(await slots(type.id, booking.date)).includes(booking.slot)
      )
        return { reply: bookingChangeUnavailable };
      outcome = {
        startsAt: booking.slot,
        endsAt: new Date(
          Date.parse(booking.slot) + type.durationMinutes * 60_000,
        ).toISOString(),
        status: 'CONFIRMED',
      };
    }
    return {
      reply: formatBusinessMeetingNotice(outcome, timezone),
      bookingCompleted: true,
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
    const date = isAffirmativeBookingReply(question)
      ? booking.preference
      : preference;
    if (date === 'AMBIGUOUS')
      return {
        reply:
          conflictingMeridiemPrompt(question) ?? ambiguousBookingDatePrompt,
        booking,
      };
    if (!date) return { reply: bookingDatePrompt, booking };
    requested = date;
  } else {
    const selected = booking.slotChoices[Number(choice) - 1];
    if (selected) {
      if (booking.sampleMeeting) {
        return {
          reply: portfolioMoveBookingPrompt(new Date(selected), timezone),
          booking: {
            stage: 'CHANGE_CONFIRM',
            sampleMeeting: booking.sampleMeeting,
            slot: selected,
            date: booking.preference.date,
          },
        };
      }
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
    if (preference === 'AMBIGUOUS') {
      return {
        reply:
          conflictingMeridiemPrompt(question) ?? ambiguousBookingDatePrompt,
        booking,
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
      return {
        reply:
          conflictingMeridiemPrompt(question) ?? ambiguousBookingSlotPrompt,
        booking,
      };
    requested =
      slotRequest && (slotRequest.from !== undefined || preference !== null)
        ? slotRequest
        : booking.preference;
    if (requested.date === booking.preference.date) {
      page =
        booking.page +
        (['more', 'next'].includes(normalized)
          ? 1
          : ['previous', 'back'].includes(normalized)
            ? -1
            : 0);
    }
  }
  const daySlots = await slots(booking.meetingTypeId, requested.date);
  const matching = filterPreferredSlots(daySlots, timezone, requested);
  const usedClosest =
    matching.length === 0 &&
    daySlots.length > 0 &&
    requested.from !== undefined;
  const candidateSlots = usedClosest
    ? closestPreferredSlots(daySlots, timezone, requested)
    : matching;
  if (candidateSlots.length === 0) {
    const entry = await bookingAvailabilityForDate(
      booking.meetingTypeId,
      timezone,
      requested,
      slots,
      daySlots,
    );
    if (entry.state.stage === 'DATE') {
      return {
        reply: entry.reply,
        booking: {
          stage: 'DATE',
          meetingTypeId: booking.meetingTypeId,
          ...(booking.sampleMeeting
            ? { sampleMeeting: booking.sampleMeeting }
            : {}),
        },
      };
    }
    return {
      reply: entry.reply,
      booking: {
        stage: 'SLOT',
        meetingTypeId: entry.state.meetingTypeId,
        preference: entry.state.preference,
        slotChoices: entry.state.slotChoices,
        page: entry.state.page,
        ...(booking.sampleMeeting
          ? { sampleMeeting: booking.sampleMeeting }
          : {}),
      },
    };
  }
  const listing = portfolioSlotList(
    candidateSlots,
    timezone,
    usedClosest ? 0 : page,
    requested.date,
  );
  return {
    reply: usedClosest
      ? closestBookingSlotsReply(requested.date, listing.text)
      : listing.text,
    booking: listing.choices.length
      ? {
          stage: 'SLOT',
          meetingTypeId: booking.meetingTypeId,
          preference: requested,
          slotChoices: listing.choices,
          page: listing.page,
          ...(booking.sampleMeeting
            ? { sampleMeeting: booking.sampleMeeting }
            : {}),
        }
      : {
          stage: 'DATE',
          meetingTypeId: booking.meetingTypeId,
          ...(booking.sampleMeeting
            ? { sampleMeeting: booking.sampleMeeting }
            : {}),
        },
  };
}
