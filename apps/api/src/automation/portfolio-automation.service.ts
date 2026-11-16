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
  businessBookingPolicySchema,
  formatBusinessMeetingNotice,
} from '@clinic/contracts';
import type { Prisma } from '@clinic/database';
import { z } from 'zod';

import { AuditService } from '../audit/audit.service.js';
import { isOpenRouterConfigured } from '../portfolio/portfolio-openrouter.service.js';
import { currentRequestId } from '../common/request-context.js';
import { PortfolioInquiryService } from '../portfolio/portfolio-inquiry.service.js';
import { PortfolioMeetingsService } from '../portfolio/portfolio-meetings.service.js';
import {
  buildPortfolioMenuReply,
  classifyPortfolioMenuInput,
  findPortfolioAnswer,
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
    const policy = calendar
      ? businessBookingPolicySchema.parse(calendar.policyJson)
      : null;
    const types = policy?.meetingTypes.filter((type) => type.active) ?? [];
    const timezone = policy?.timezone ?? clinic.timezone;
    const publicProfile = {
      name: clinic.name,
      ownerName: profile?.ownerName ?? null,
      description: profile?.description ?? null,
      website: profile?.website ?? null,
      address: profile?.address ?? null,
      phone: clinic.phone,
      email: clinic.email,
      bookingMode: policy?.mode ?? ('REQUEST_ONLY' as const),
    };

    // Corrupt saved configuration cannot block the verified inbound queue.
    const parsedAssistant = businessAssistantConfigSchema.safeParse({
      businessId: conversation.clinicId,
      welcomeText:
        assistantRow?.welcomeText ?? defaultBusinessAssistantText.welcomeText,
      fallbackText:
        assistantRow?.fallbackText ?? defaultBusinessAssistantText.fallbackText,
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
    const normalized = incoming.toLowerCase();
    const intent = classifyPortfolioMenuInput(incoming);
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
    let portfolioAiSource: string | undefined;
    const aiForQuestion =
      content.type === 'TEXT' &&
      !!sourceMessageId &&
      parsedAssistant.success &&
      assistantRow?.aiEnabled === true &&
      isOpenRouterConfigured();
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

    // Menu and owner handoff remain available while collecting meeting details.
    if (intent === 'TALK_TO_OWNER') {
      const menu = buildPortfolioMenuReply(
        'portfolio:owner',
        publicProfile,
        types,
        assistant,
      );
      next = initial;
      reply = menu.text;
      handoff = menu.handoff;
    } else if (intent === 'WELCOME') {
      next = initial;
      reply = buildPortfolioMenuReply(
        'menu',
        publicProfile,
        types,
        assistant,
      ).text;
    } else if (intent === 'INQUIRY' && !next.stage.startsWith('INQUIRY_')) {
      next = { ...initial, stage: 'INQUIRY_NAME' };
      reply =
        'What name should the business use for your inquiry? Reply MENU to exit.';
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
          sourceMessageId,
          next.inquiryName,
          next.inquirySubject,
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
        reply =
          'Your inquiry has been recorded for the business owner. They can reply in this chat.';
      }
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
        : 'You have no upcoming meetings here. Reply MENU for other options.';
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
      numberReply === undefined &&
      !['BOOK', 'MY_BOOKINGS', 'INQUIRY', 'TALK_TO_OWNER'].includes(intent) &&
      !['BOOKING_ACTION', 'CANCEL_CONFIRM', 'CHANGE_CONFIRM'].includes(
        next.stage,
      ) &&
      ![
        'more',
        'next',
        'previous',
        'back',
        'yes',
        'no',
        'cancel',
        'change',
      ].includes(normalized) &&
      !(next.stage === 'DATE' && z.iso.date().safeParse(incoming).success)
    ) {
      // An AI reply is composed after the database transaction, in the
      // existing outbound worker. Business facts are never hardcoded here.
      // Keep any unfinished booking step intact while answering a side question.
      portfolioAiSource = sourceMessageId;
      reply = assistant.fallbackText;
    } else if (
      (next.stage === 'MENU' || numberReply === undefined) &&
      findPortfolioAnswer(incoming, assistant)
    ) {
      // A side question must not discard the customer's selected booking step.
      reply = buildPortfolioMenuReply(
        incoming,
        publicProfile,
        types,
        assistant,
      ).text;
    } else if (
      next.stage !== 'MENU' &&
      numberReply === undefined &&
      ['SERVICES', 'BUSINESS_INFO', 'TALK_TO_OWNER'].includes(intent)
    ) {
      // Public info and human support can interrupt the meeting flow safely.
      next = initial;
      const menu = buildPortfolioMenuReply(
        incoming,
        publicProfile,
        types,
        assistant,
      );
      reply = menu.text;
      handoff = menu.handoff;
    } else if (next.stage !== 'MENU' && incoming.endsWith('?')) {
      // Open-ended questions do not consume a date or slot, or reset the flow.
      reply = buildPortfolioMenuReply(
        incoming,
        publicProfile,
        types,
        assistant,
      ).text;
      if (
        content.type === 'TEXT' &&
        sourceMessageId &&
        parsedAssistant.success &&
        assistantRow?.aiEnabled &&
        isOpenRouterConfigured() &&
        intent === 'UNKNOWN'
      ) {
        portfolioAiSource = sourceMessageId;
      }
    } else if (next.stage === 'TYPE') {
      const choice = next.typeChoices?.[Number(numberReply) - 1];
      const selected = types.find((type) => type.id === choice);
      if (!selected) {
        next = {
          ...initial,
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
        next = { ...initial, stage: 'DATE', meetingTypeId: selected.id };
        reply = `You selected ${selected.name}. Send a date in YYYY-MM-DD format.`;
      }
    } else if (next.stage === 'DATE') {
      const type = types.find((item) => item.id === next.meetingTypeId);
      if (!type || !policy || policy.mode === 'REQUEST_ONLY') {
        next = initial;
        reply = 'Online booking is unavailable. Reply 4 to talk to the owner.';
      } else if (!z.iso.date().safeParse(incoming).success) {
        reply = 'Please send a valid date in YYYY-MM-DD format, or reply MENU.';
      } else {
        const slots = await this.meetings.slots(
          conversation.clinicId,
          {
            meetingTypeId: type.id,
            date: incoming,
          },
          tx,
        );
        if (slots.length === 0) {
          reply =
            'No available times on that date. Please choose another date (YYYY-MM-DD).';
        } else {
          const listing = this.slotList(slots, policy.timezone, 0);
          next = {
            ...next,
            stage: 'SLOT',
            meetingTypeId: type.id,
            date: incoming,
            page: listing.page,
            slotChoices: listing.choices,
          };
          reply = listing.text;
        }
      }
    } else if (next.stage === 'SLOT') {
      const type = types.find((item) => item.id === next.meetingTypeId);
      if (!type || !next.date || !policy || policy.mode === 'REQUEST_ONLY') {
        next = initial;
        reply = 'Availability changed. Reply 1 to start a new meeting request.';
      } else {
        const selected = next.slotChoices?.[Number(numberReply) - 1];
        if (selected) {
          if (next.bookingId) {
            next = { ...next, stage: 'CHANGE_CONFIRM', slot: selected };
            reply = `Move your meeting to ${this.bookingTime(new Date(selected), timezone)}? Reply YES to confirm or MENU to keep the original time.`;
          } else {
            next = { ...next, stage: 'NAME', slot: selected };
            reply = `Selected ${meetingLocalTime(selected, policy.timezone)}. Please reply with your name to request this meeting.`;
          }
        } else {
          const slots = await this.meetings.slots(
            conversation.clinicId,
            {
              meetingTypeId: type.id,
              date: next.date,
            },
            tx,
          );
          const direction = ['more', 'next'].includes(normalized)
            ? 1
            : ['previous', 'back'].includes(normalized)
              ? -1
              : 0;
          const listing = this.slotList(
            slots,
            policy.timezone,
            (next.page ?? 0) + direction,
          );
          next = listing.choices.length
            ? { ...next, page: listing.page, slotChoices: listing.choices }
            : { ...next, stage: 'DATE', meetingTypeId: type.id };
          reply = listing.text;
        }
      }
    } else {
      if (intent === 'BOOK') {
        if (policy?.mode === 'REQUEST_ONLY' || types.length === 0) {
          reply = buildPortfolioMenuReply(
            incoming,
            publicProfile,
            types,
            assistant,
          ).text;
        } else {
          next = {
            ...initial,
            stage: 'TYPE',
            typeChoices: types.slice(0, 20).map((type) => type.id),
          };
          reply = buildPortfolioMenuReply(
            'book',
            publicProfile,
            types,
            assistant,
          ).text;
        }
      } else {
        const menu = buildPortfolioMenuReply(
          incoming,
          publicProfile,
          types,
          assistant,
        );
        handoff = menu.handoff;
        reply = menu.text;
        if (
          menu.intent === 'UNKNOWN' &&
          content.type === 'TEXT' &&
          incoming &&
          sourceMessageId &&
          parsedAssistant.success &&
          assistantRow?.aiEnabled &&
          isOpenRouterConfigured()
        ) {
          portfolioAiSource = sourceMessageId;
        }
      }
    }

    const savedState: State = { ...next, updatedAt: occurredAt.toISOString() };
    const updated = await tx.conversation.updateMany({
      where: { clinicId: conversation.clinicId, id: conversation.id },
      data: {
        botState: 'PORTFOLIO_MENU',
        botContextJson: savedState,
        ...(handoff ? { mode: 'HUMAN', handoffRequestedAt: occurredAt } : {}),
      },
    });
    if (handoff && updated.count === 1) {
      await this.audit.record(tx, {
        action: 'CONVERSATION_HANDOFF_REQUESTED',
        actorType: 'PATIENT',
        after: { botState: 'PORTFOLIO_MENU', mode: 'HUMAN' },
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
      ...(portfolioAiSource ? { portfolioAiSource } : {}),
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
