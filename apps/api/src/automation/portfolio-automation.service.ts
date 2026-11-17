import { createHash } from 'node:crypto';
import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  businessAssistantConfigSchema,
  defaultBusinessAssistantText,
  formatBusinessMeetingNotice,
} from '@clinic/contracts';
import type { Prisma } from '@clinic/database';
import { z } from 'zod';

import { AuditService } from '../audit/audit.service.js';
import { isOpenRouterConfigured } from '../portfolio/portfolio-openrouter.service.js';
import { currentRequestId } from '../common/request-context.js';
import {
  bookingPreferenceSchema,
  filterPreferredSlots,
  parseBookingPreference,
} from '../portfolio/portfolio-booking-preference.js';
import { PortfolioInquiryService } from '../portfolio/portfolio-inquiry.service.js';
import { PortfolioMeetingsService } from '../portfolio/portfolio-meetings.service.js';
import {
  buildPortfolioMenuReply,
  noUpcomingPortfolioMeetingsReply,
  portfolioAiFallback,
  portfolioHandoffDueAt,
  publicBusinessView,
  routePortfolioInput,
  ownerReplyExpectation,
} from '../portfolio/portfolio-whatsapp-menu.js';
import type { ProviderInboundContent } from '../whatsapp/provider/messaging-provider.js';
import type { OutboundMessageContent } from '../whatsapp/outbound/outbound-message.types.js';

const stateSchema = z.strictObject({
  flow: z.literal('BUSINESS_WHATSAPP_V1'),
  stage: z.enum([
    'MENU',
    'TYPE',
    'DATE',
    'SLOT',
    'NAME',
    'MEETING_EMAIL',
    'MEETING_PURPOSE',
    'BOOKINGS',
    'BOOKING_ACTION',
    'CANCEL_CONFIRM',
    'CHANGE_CONFIRM',
    'INQUIRY_NAME',
    'INQUIRY_TOPIC',
    'INQUIRY_DETAILS',
  ]),
  bookingChoices: z.array(z.uuid()).max(10).optional(),
  bookingId: z.uuid().optional(),
  inquiryName: z.string().trim().min(1).max(120).optional(),
  inquirySubject: z.string().trim().min(1).max(200).optional(),
  meetingTypeId: z.uuid().optional(),
  meetingCustomerName: z.string().min(1).max(120).optional(),
  meetingCustomerEmail: z.email().max(254).optional(),
  date: z.iso.date().optional(),
  preference: bookingPreferenceSchema.optional(),
  page: z.number().int().min(0).max(100).optional(),
  typeChoices: z.array(z.uuid()).max(20).optional(),
  slotChoices: z.array(z.iso.datetime()).max(10).optional(),
  slot: z.iso.datetime().optional(),
  updatedAt: z.iso.datetime(),
});
type State = z.infer<typeof stateSchema>;
interface Conversation {
  botContextJson: Prisma.JsonValue;
  botState: string;
  clinicId: string;
  id: string;
  mode: 'BOT' | 'HUMAN';
  patientId: string;
}

const intakePrompts: Partial<Record<State['stage'], string>> = {
  NAME: 'Please reply with your name, for example Priya Sharma, or reply MENU.',
  MEETING_EMAIL:
    'Please reply with your email, for example name@example.com, or reply MENU.',
  MEETING_PURPOSE: 'Please reply with a short meeting reason, or reply MENU.',
  INQUIRY_NAME: 'Please reply with your name, or reply MENU.',
  INQUIRY_TOPIC: 'Please reply with an inquiry topic, or reply MENU.',
  INQUIRY_DETAILS: 'Please send your inquiry details, or reply MENU.',
};

function looksLikeQuestion(input: string): boolean {
  return (
    /[?？]/u.test(input) ||
    /^(?:what|where|when|why|how|who|which|can (?:i|we|you)|could (?:i|we|you)|do you|is (?:it|there)|kya|kaise|kab|kahan|kitn[aei])\s/iu.test(
      input,
    ) ||
    /(?:^|\s)(?:क्या|कब|कहाँ|कहां|कैसे|कितना|कितने|कितनी)(?=\s|$)/u.test(
      input,
    ) ||
    /\b(?:kya|kitna|kitne|kitni|kahan|kaise|kab)\b/iu.test(input)
  );
}

const MAX_PAGE_SIZE = 10;
const SESSION_MS = 30 * 60_000;

function inputText(content: ProviderInboundContent): string {
  if (content.type === 'TEXT') return content.text.trim();
  if (content.type === 'BUTTON_REPLY' || content.type === 'LIST_REPLY') {
    return content.id.trim();
  }
  return '';
}

function meetingLocalTime(instant: string, timezone: string): string {
  return new Intl.DateTimeFormat('en', {
    timeZone: timezone,
    hour: 'numeric',
    minute: '2-digit',
    timeZoneName: 'shortOffset',
  }).format(new Date(instant));
}

/**
 * Business conversation branch. Called from the existing
 * verified webhook transaction, which already locks the conversation and
 * stages replies through the normal Meta/outbound queue.
 */
@Injectable()
export class PortfolioAutomationService {
  constructor(
    private readonly meetings: PortfolioMeetingsService,
    private readonly audit: AuditService,
    private readonly inquiries: PortfolioInquiryService,
  ) {}

  async process(
    tx: Prisma.TransactionClient,
    conversation: Conversation,
    content: ProviderInboundContent,
    occurredAt: Date,
    sourceMessageId?: string,
  ): Promise<{
    response: OutboundMessageContent;
    status: 'PROCESSED';
    portfolioAiSource?: string;
    portfolioAiSideQuestion?: boolean;
  } | null> {
    const clinic = await tx.clinic.findUniqueOrThrow({
      where: { id: conversation.clinicId },
      select: {
        name: true,
        email: true,
        phone: true,
        timezone: true,
        portfolioActivatedAt: true,
      },
    });
    if (!clinic.portfolioActivatedAt) return null;
    if (conversation.mode === 'HUMAN') return null;

    const [profile, calendar, assistantRow] = await Promise.all([
      tx.portfolioProfile.findUnique({
        where: { clinicId: conversation.clinicId },
      }),
      tx.portfolioCalendar.findUnique({
        where: { clinicId: conversation.clinicId },
      }),
      tx.portfolioAssistant.findUnique({
        where: { clinicId: conversation.clinicId },
      }),
    ]);
    const {
      profile: publicProfile,
      meetingTypes: types,
      policy,
      timezone,
    } = publicBusinessView({
      ...clinic,
      portfolioProfile: profile,
      portfolioCalendar: calendar,
    });

    // Corrupt saved configuration cannot block the verified inbound queue.
    const parsedAssistant = businessAssistantConfigSchema.safeParse({
      businessId: conversation.clinicId,
      welcomeText:
        assistantRow?.welcomeText ?? defaultBusinessAssistantText.welcomeText,
      fallbackText:
        assistantRow?.fallbackText ?? defaultBusinessAssistantText.fallbackText,
      responseTargetMinutes: assistantRow?.responseTargetMinutes ?? null,
      items: assistantRow?.itemsJson ?? [],
      updatedAt: (assistantRow?.updatedAt ?? occurredAt).toISOString(),
    });
    const assistant = parsedAssistant.success
      ? parsedAssistant.data
      : {
          ...defaultBusinessAssistantText,
          items: [],
        };

    const incoming = inputText(content);
    const preference =
      content.type === 'TEXT'
        ? parseBookingPreference(incoming, occurredAt, timezone)
        : null;
    const normalized = incoming.toLowerCase();
    const numberReply = /^(\d+)[.)]?$/.exec(incoming)?.[1];
    const previous = stateSchema.safeParse(conversation.botContextJson);
    const activeState =
      previous.success &&
      occurredAt.getTime() - Date.parse(previous.data.updatedAt) < SESSION_MS &&
      occurredAt.getTime() >= Date.parse(previous.data.updatedAt)
        ? previous.data
        : null;
    const initial: State = {
      flow: 'BUSINESS_WHATSAPP_V1',
      stage: 'MENU',
      updatedAt: occurredAt.toISOString(),
    };
    let next = activeState ?? initial;
    let reply: string;
    let handoff = false;
    let handoffReason:
      | 'OWNER_REQUESTED'
      | 'INQUIRY_SUBMITTED'
      | 'BOOKING_CHANGE_HELP'
      | undefined;
    let portfolioAiSource: string | undefined;
    let portfolioAiSideQuestion = false;
    const aiForQuestion =
      content.type === 'TEXT' &&
      !!sourceMessageId &&
      parsedAssistant.success &&
      assistantRow?.aiEnabled === true &&
      isOpenRouterConfigured();
    const isMenu = next.stage === 'MENU';
    const menu = routePortfolioInput(
      incoming,
      publicProfile,
      types,
      assistant,
      {
        inMenu: isMenu,
        aiEnabled: aiForQuestion,
        exactFaqOnly: Boolean(intakePrompts[next.stage]),
        preference,
      },
    );
    const { intent, naturalBooking } = menu;
    const intakePrompt = intakePrompts[next.stage];
    const customerPhone = async () =>
      (
        await tx.patient.findFirstOrThrow({
          where: {
            clinicId: conversation.clinicId,
            id: conversation.patientId,
            deletedAt: null,
          },
          select: { whatsappE164: true },
        })
      ).whatsappE164;

    if (intent === 'TALK_TO_OWNER' || intent === 'WELCOME') {
      next = initial;
      reply = menu.text;
      handoff = menu.handoff;
      if (handoff) handoffReason = 'OWNER_REQUESTED';
    } else if (
      intent === 'BOOK' &&
      (isMenu || ['book', 'portfolio:book'].includes(normalized))
    ) {
      next =
        !policy || policy.mode === 'REQUEST_ONLY' || types.length === 0
          ? initial
          : {
              ...initial,
              stage: 'TYPE',
              typeChoices: types.slice(0, 20).map((type) => type.id),
              ...(naturalBooking &&
              preference !== null &&
              preference !== 'AMBIGUOUS'
                ? { preference }
                : {}),
            };
      reply = menu.text;
    } else if (intent === 'MY_BOOKINGS') {
      const bookings = await this.meetings.customerBookings(
        tx,
        conversation.clinicId,
        await customerPhone(),
      );
      next = bookings.length
        ? {
            ...initial,
            stage: 'BOOKINGS',
            bookingChoices: bookings.map(({ id }) => id),
          }
        : initial;
      const lines = bookings.map(
        (booking, index) =>
          `${String(index + 1)}. ${this.bookingTime(booking.startsAt, timezone)} · ${booking.status === 'CONFIRMED' ? 'Confirmed' : 'Awaiting approval'}`,
      );
      reply = lines.length
        ? `Your upcoming meetings:\n${lines.join('\n')}\nReply with a number to manage a meeting, or MENU to go back.`
        : noUpcomingPortfolioMeetingsReply;
    } else if (intent === 'INQUIRY' && !next.stage.startsWith('INQUIRY_')) {
      next = { ...initial, stage: 'INQUIRY_NAME' };
      reply = menu.text;
    } else if (
      normalized === 'cancel' &&
      !['MENU', 'BOOKING_ACTION', 'CANCEL_CONFIRM'].includes(next.stage)
    ) {
      next = initial;
      reply = 'The current form has been closed. Reply MENU to start again.';
    } else if (
      intent === 'SERVICES' ||
      intent === 'BUSINESS_INFO' ||
      intent === 'CUSTOM'
    ) {
      reply = intakePrompt ? menu.text + '\n\n' + intakePrompt : menu.text;
    } else if (
      intakePrompt &&
      ((next.stage !== 'INQUIRY_DETAILS' && looksLikeQuestion(incoming)) ||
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
        ].includes(normalized) ||
        intent !== 'UNKNOWN' ||
        /^portfolio:/i.test(incoming))
    ) {
      reply = looksLikeQuestion(incoming)
        ? "I don't have a published answer to that question. Reply OWNER to ask the business.\n\n" +
          intakePrompt
        : intakePrompt;
    } else if (next.stage === 'INQUIRY_NAME') {
      if (
        content.type !== 'TEXT' ||
        !/\p{L}/u.test(incoming) ||
        incoming.length > 120
      ) {
        reply = 'Please enter your name (up to 120 characters), or reply MENU.';
      } else {
        next = { ...initial, stage: 'INQUIRY_TOPIC', inquiryName: incoming };
        reply = 'What is your inquiry about? Include your company if it helps.';
      }
    } else if (next.stage === 'INQUIRY_TOPIC') {
      if (content.type !== 'TEXT' || !incoming || incoming.length > 200) {
        reply =
          'Please enter a topic in 200 characters or fewer, or reply MENU.';
      } else {
        next = { ...next, stage: 'INQUIRY_DETAILS', inquirySubject: incoming };
        reply =
          'Send the details in up to 500 characters. The owner can reply here. If you prefer another contact method, include it only if you want to share it.';
      }
    } else if (next.stage === 'INQUIRY_DETAILS') {
      if (content.type !== 'TEXT' || !incoming || incoming.length > 500) {
        reply =
          'Please send your inquiry in up to 500 characters, or reply MENU.';
      } else if (!next.inquiryName || !next.inquirySubject) {
        next = initial;
        reply = 'Reply INQUIRY to start again.';
      } else {
        if (!sourceMessageId)
          throw new Error(
            'Guided inquiries require a verified provider message ID.',
          );
        const inquiryId = await this.inquiries.completeGuidedInquiry(
          tx,
          conversation.clinicId,
          {
            sourceMessageId,
            customerPhone: await customerPhone(),
            customerName: next.inquiryName,
            subject: next.inquirySubject,
            details: incoming,
            receivedAt: occurredAt.toISOString(),
          },
        );
        await this.audit.record(tx, {
          action: 'BUSINESS_GUIDED_INQUIRY_COMPLETED',
          actorType: 'PATIENT',
          clinicId: conversation.clinicId,
          entityId: inquiryId,
          entityType: 'BusinessInquiry',
          before: {},
          after: { completed: true },
          requestId: currentRequestId(),
        });
        next = initial;
        handoff = true;
        handoffReason = 'INQUIRY_SUBMITTED';
        reply =
          'Your inquiry is in the business inbox. ' + ownerReplyExpectation;
      }
    } else if (next.stage === 'BOOKINGS') {
      const bookingId = next.bookingChoices?.[Number(numberReply) - 1];
      if (!bookingId) {
        reply =
          'Reply with a meeting number from the list, or MENU to go back.';
      } else {
        const booking = await this.meetings.customerBooking(
          tx,
          conversation.clinicId,
          await customerPhone(),
          bookingId,
        );
        if (
          !booking ||
          booking.startsAt <= new Date() ||
          !['PENDING', 'CONFIRMED'].includes(booking.status)
        ) {
          next = initial;
          reply =
            'That meeting is no longer available to manage. Reply MY BOOKINGS to refresh.';
        } else {
          next = { ...initial, stage: 'BOOKING_ACTION', bookingId };
          reply = `Meeting on ${this.bookingTime(booking.startsAt, timezone)}. Reply CANCEL to cancel, CHANGE to choose another time, or MENU.`;
        }
      }
    } else if (next.stage === 'BOOKING_ACTION') {
      const booking = next.bookingId
        ? await this.meetings.customerBooking(
            tx,
            conversation.clinicId,
            await customerPhone(),
            next.bookingId,
          )
        : null;
      if (
        !booking ||
        booking.startsAt <= new Date() ||
        !['PENDING', 'CONFIRMED'].includes(booking.status)
      ) {
        next = initial;
        reply =
          'That meeting is no longer available to manage. Reply MY BOOKINGS to refresh.';
      } else if (normalized === 'cancel') {
        next = { ...next, stage: 'CANCEL_CONFIRM' };
        reply = `Cancel your meeting on ${this.bookingTime(booking.startsAt, timezone)}? Reply YES to cancel or MENU to keep it.`;
      } else if (normalized === 'change') {
        if (
          policy?.mode !== 'INSTANT' ||
          !types.some(({ id }) => id === booking.meetingTypeId)
        ) {
          next = initial;
          handoff = true;
          handoffReason = 'BOOKING_CHANGE_HELP';
          reply =
            'The owner will help you change this meeting. Your current booking is unchanged. Please share your preferred date and time.';
        } else {
          next = {
            ...initial,
            stage: 'DATE',
            bookingId: booking.id,
            meetingTypeId: booking.meetingTypeId,
          };
          reply =
            'Send your preferred date in YYYY-MM-DD format. Your current time stays booked until you confirm a new time.';
        }
      } else {
        reply = 'Reply CANCEL, CHANGE, or MENU.';
      }
    } else if (
      next.stage === 'CANCEL_CONFIRM' ||
      next.stage === 'CHANGE_CONFIRM'
    ) {
      if (normalized !== 'yes' || content.type !== 'TEXT') {
        reply = 'Reply YES to confirm, or MENU to exit.';
      } else {
        if (!sourceMessageId)
          throw new Error(
            'Portfolio booking changes require a verified provider message ID.',
          );
        const result = await this.confirmCustomerChange(
          tx,
          conversation,
          next,
          await customerPhone(),
          sourceMessageId,
          timezone,
        );
        next = initial;
        reply = result.text;
      }
    } else if (
      ['NAME', 'MEETING_EMAIL', 'MEETING_PURPOSE'].includes(next.stage)
    ) {
      const email = z.email().max(254).safeParse(incoming);
      const purpose = z.string().min(3).max(500).safeParse(incoming);
      const type = types.find((item) => item.id === next.meetingTypeId);
      if (!policy || policy.mode === 'REQUEST_ONLY' || !type || !next.slot) {
        next = initial;
        reply = 'Availability changed. Reply 1 to start again.';
      } else if (next.stage === 'NAME') {
        if (
          content.type !== 'TEXT' ||
          !/\p{L}/u.test(incoming) ||
          incoming.length > 120
        ) {
          reply =
            'Please reply with your name (up to 120 characters), or reply MENU.';
        } else {
          next = {
            ...next,
            stage: 'MEETING_EMAIL',
            meetingCustomerName: incoming,
          };
          reply =
            'What email address should the owner use for this meeting? Reply MENU to exit.';
        }
      } else if (next.stage === 'MEETING_EMAIL') {
        if (content.type !== 'TEXT' || !email.success) {
          reply = 'Please enter a valid email address, or reply MENU to exit.';
        } else {
          next = {
            ...next,
            stage: 'MEETING_PURPOSE',
            meetingCustomerEmail: email.data,
          };
          reply =
            'What would you like to discuss in the meeting? Reply MENU to exit.';
        }
      } else if (!next.meetingCustomerName || !next.meetingCustomerEmail) {
        next = initial;
        reply = 'Please start a new meeting request from the menu.';
      } else if (content.type !== 'TEXT' || !purpose.success) {
        reply =
          'Enter a short meeting reason (3–500 characters), or reply MENU.';
      } else if (!sourceMessageId) {
        // The webhook provider message ID is mandatory for idempotent writes.
        throw new Error(
          'Portfolio booking requires a verified provider message ID.',
        );
      } else {
        const phone = await customerPhone();
        const idempotencyKey = this.eventKey(conversation, sourceMessageId);
        try {
          const meeting = await this.meetings.requestInTransaction(
            tx,
            conversation.clinicId,
            {
              meetingTypeId: type.id,
              customerName: next.meetingCustomerName,
              customerEmail: next.meetingCustomerEmail,
              purpose: purpose.data,
              customerPhone: phone,
              startsAt: next.slot,
              idempotencyKey,
            },
            { customerAlreadyNotified: true },
          );
          next = initial;
          reply = formatBusinessMeetingNotice(
            {
              startsAt: meeting.startsAt,
              endsAt: meeting.endsAt,
              status: meeting.status === 'CONFIRMED' ? 'CONFIRMED' : 'PENDING',
            },
            policy.timezone,
          );
        } catch (error) {
          if (
            !(error instanceof BadRequestException) &&
            !(error instanceof ConflictException)
          ) {
            throw error;
          }
          next = { ...initial, stage: 'DATE', meetingTypeId: type.id };
          reply =
            'That slot is no longer available. Please choose another date (YYYY-MM-DD).';
        }
      }
    } else if (
      aiForQuestion &&
      intent === 'UNKNOWN' &&
      (isMenu
        ? menu.useMenuAi
        : (!['DATE', 'SLOT'].includes(next.stage) || preference === null) &&
          looksLikeQuestion(incoming))
    ) {
      // The existing outbound worker composes the reply after commit.
      portfolioAiSource = sourceMessageId;
      portfolioAiSideQuestion = !isMenu;
      reply = isMenu
        ? portfolioAiFallback(assistant)
        : 'I could not answer that from the published business information. Reply OWNER to ask the business, or continue with your selection.';
    } else if (next.stage === 'TYPE') {
      const choice = next.typeChoices?.[Number(numberReply) - 1];
      const selected = types.find((type) => type.id === choice);
      if (!selected) {
        next = {
          ...next,
          stage: 'TYPE',
          typeChoices: types.slice(0, 20).map((type) => type.id),
        };
        reply = buildPortfolioMenuReply(
          'book',
          publicProfile,
          types,
          assistant,
        ).text;
      } else {
        next = {
          ...initial,
          stage: 'DATE',
          meetingTypeId: selected.id,
          ...(next.preference ? { preference: next.preference } : {}),
        };
        reply = next.preference
          ? `You selected ${selected.name}. Reply YES to check ${next.preference.date} in ${timezone}, or send another date.`
          : `You selected ${selected.name}. Send a date in YYYY-MM-DD format, or try “tomorrow evening”. Use a date and AM or PM when “kal” or the time is ambiguous.`;
      }
    } else if (next.stage === 'DATE') {
      const type = types.find((item) => item.id === next.meetingTypeId);
      const requested = normalized === 'yes' ? next.preference : preference;
      if (!type || !policy || policy.mode === 'REQUEST_ONLY') {
        next = initial;
        reply = 'Online booking is unavailable. Reply 4 to talk to the owner.';
      } else if (requested === 'AMBIGUOUS') {
        reply =
          'Please send the exact date in YYYY-MM-DD format and include AM or PM if you want a specific time.';
      } else if (!requested) {
        reply =
          'Send a date in YYYY-MM-DD format or try “tomorrow evening”. Reply MENU to exit.';
      } else {
        const slots = await this.meetings.slots(
          conversation.clinicId,
          {
            meetingTypeId: type.id,
            date: requested.date,
          },
          tx,
        );
        const matching = filterPreferredSlots(
          slots,
          policy.timezone,
          requested,
        );
        if (matching.length === 0) {
          reply = `No available times match ${requested.date} in ${policy.timezone}. Send another date or time.`;
        } else {
          const listing = this.slotList(matching, policy.timezone, 0);
          next = {
            ...next,
            stage: 'SLOT',
            meetingTypeId: type.id,
            date: requested.date,
            preference: requested,
            page: listing.page,
            slotChoices: listing.choices,
          };
          reply = `${requested.date} · ${policy.timezone}\n${listing.text}`;
        }
      }
    } else if (next.stage === 'SLOT') {
      const type = types.find((item) => item.id === next.meetingTypeId);
      if (!type || !next.date || !policy || policy.mode === 'REQUEST_ONLY') {
        next = initial;
        reply = 'Availability changed. Reply 1 to start a new meeting request.';
      } else {
        const selected = next.slotChoices?.[Number(numberReply) - 1];
        const slotRequest =
          preference ??
          (content.type === 'TEXT' && numberReply === undefined
            ? parseBookingPreference(
                next.date + ' ' + incoming,
                occurredAt,
                timezone,
              )
            : null);
        if (selected) {
          if (next.bookingId) {
            next = { ...next, stage: 'CHANGE_CONFIRM', slot: selected };
            reply = `Move your meeting to ${this.bookingTime(new Date(selected), timezone)}? Reply YES to confirm or MENU to keep the original time.`;
          } else {
            next = { ...next, stage: 'NAME', slot: selected };
            reply = `Selected ${meetingLocalTime(selected, policy.timezone)}. Please reply with your name to request this meeting.`;
          }
        } else if (slotRequest === 'AMBIGUOUS') {
          reply = 'Please specify AM or PM, or choose a number from the list.';
        } else {
          const requested =
            slotRequest &&
            (slotRequest.from !== undefined || preference !== null)
              ? slotRequest
              : next.preference;
          const date = requested?.date ?? next.date;
          const slots = await this.meetings.slots(
            conversation.clinicId,
            {
              meetingTypeId: type.id,
              date,
            },
            tx,
          );
          const direction = ['more', 'next'].includes(normalized)
            ? 1
            : ['previous', 'back'].includes(normalized)
              ? -1
              : 0;
          const listing = this.slotList(
            filterPreferredSlots(slots, policy.timezone, requested),
            policy.timezone,
            (next.page ?? 0) + direction,
          );
          next = listing.choices.length
            ? {
                ...next,
                date,
                ...(requested ? { preference: requested } : {}),
                page: listing.page,
                slotChoices: listing.choices,
              }
            : {
                ...next,
                stage: 'DATE',
                meetingTypeId: type.id,
                slotChoices: [],
              };
          reply = `${date} · ${policy.timezone}\n${listing.text}`;
        }
      }
    } else {
      reply = menu.text;
    }

    const handoffDueAt = portfolioHandoffDueAt(
      occurredAt,
      parsedAssistant.data?.responseTargetMinutes,
    );
    const reason = handoffReason ?? 'OWNER_REQUESTED';
    const savedState: State = { ...next, updatedAt: occurredAt.toISOString() };
    const updated = await tx.conversation.updateMany({
      where: { clinicId: conversation.clinicId, id: conversation.id },
      data: {
        botState: 'PORTFOLIO_MENU',
        botContextJson: savedState,
        ...(handoff
          ? {
              mode: 'HUMAN',
              handoffRequestedAt: occurredAt,
              handoffNotifiedAt: null,
              handoffEmailAttemptAt: null,
              handoffReason: reason,
              handoffDueAt,
            }
          : {}),
      },
    });
    if (handoff && updated.count === 1) {
      await this.audit.record(tx, {
        action: 'CONVERSATION_HANDOFF_REQUESTED',
        actorType: 'PATIENT',
        after: {
          botState: 'PORTFOLIO_MENU',
          mode: 'HUMAN',
          reason,
          handoffDueAt: handoffDueAt?.toISOString() ?? null,
        },
        before: { botState: conversation.botState, mode: conversation.mode },
        clinicId: conversation.clinicId,
        entityId: conversation.id,
        entityType: 'CONVERSATION',
        requestId: currentRequestId(),
      });
    }
    return {
      response: { type: 'TEXT', text: reply },
      status: 'PROCESSED',
      ...(portfolioAiSource
        ? { portfolioAiSource, portfolioAiSideQuestion }
        : {}),
    };
  }

  private bookingTime(startsAt: Date, timezone: string): string {
    const day = new Intl.DateTimeFormat('en', {
      timeZone: timezone,
      weekday: 'short',
      year: 'numeric',
      month: 'short',
      day: 'numeric',
    }).format(startsAt);
    return `${day}, ${meetingLocalTime(startsAt.toISOString(), timezone)}`;
  }

  private eventKey(
    conversation: Conversation,
    sourceMessageId: string,
  ): string {
    return createHash('sha256')
      .update(`${conversation.clinicId}:${conversation.id}:${sourceMessageId}`)
      .digest('hex');
  }

  private async confirmCustomerChange(
    tx: Prisma.TransactionClient,
    conversation: Conversation,
    state: State,
    phone: string,
    sourceMessageId: string,
    timezone: string,
  ): Promise<{ text: string }> {
    const { clinicId } = conversation;
    const { bookingId, slot } = state;
    if (!bookingId || (state.stage === 'CHANGE_CONFIRM' && !slot)) {
      return { text: 'Reply MY BOOKINGS to choose a meeting again.' };
    }
    const cancelling = state.stage === 'CANCEL_CONFIRM';
    let result;
    try {
      result = cancelling
        ? await this.meetings.cancelForCustomer(tx, clinicId, phone, bookingId)
        : await this.meetings.rescheduleInTransaction(
            tx,
            clinicId,
            bookingId,
            {
              startsAt: slot,
              idempotencyKey: this.eventKey(conversation, sourceMessageId),
            },
            { kind: 'CUSTOMER', phone },
          );
    } catch (error) {
      if (
        error instanceof NotFoundException ||
        error instanceof ConflictException ||
        error instanceof BadRequestException
      ) {
        return {
          text: 'That change is no longer available. Reply MY BOOKINGS to refresh, or OWNER for help.',
        };
      }
      throw error;
    }
    if (result.changed) {
      await this.audit.record(tx, {
        action: cancelling
          ? 'BUSINESS_MEETING_CUSTOMER_CANCELLED'
          : 'BUSINESS_MEETING_CUSTOMER_RESCHEDULED',
        actorType: 'PATIENT',
        before: { meetingId: bookingId },
        after: { meetingId: result.meeting.id, status: result.meeting.status },
        clinicId,
        entityId: result.meeting.id,
        entityType: 'BusinessMeeting',
        requestId: currentRequestId(),
      });
    }
    return {
      text: formatBusinessMeetingNotice(
        {
          startsAt: result.meeting.startsAt,
          endsAt: result.meeting.endsAt,
          status: cancelling ? 'CANCELLED' : 'CONFIRMED',
        },
        timezone,
      ),
    };
  }

  private slotList(slots: string[], timezone: string, requestedPage: number) {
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
}
