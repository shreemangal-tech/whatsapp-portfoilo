import { createHash } from 'node:crypto';
import { BadRequestException, ConflictException, Injectable } from '@nestjs/common';
import {
  businessAssistantConfigSchema,
  defaultBusinessAssistantText,
  businessBookingPolicySchema,
  formatBusinessMeetingNotice,
} from '@clinic/contracts';
import type { Prisma } from '@clinic/database';
import { z } from 'zod';

import { AuditService } from '../audit/audit.service.js';
import { currentRequestId } from '../common/request-context.js';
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
  stage: z.enum(['MENU', 'TYPE', 'DATE', 'SLOT', 'NAME']),
  meetingTypeId: z.uuid().optional(),
  date: z.iso.date().optional(),
  page: z.number().int().min(0).max(100).optional(),
  typeChoices: z.array(z.uuid()).max(20).optional(),
  slotChoices: z.array(z.iso.datetime()).max(10).optional(),
  slot: z.iso.datetime().optional(),
  updatedAt: z.iso.datetime(),
});
type State = z.infer<typeof stateSchema>;
type Conversation = {
  botContextJson: Prisma.JsonValue;
  botState: string;
  clinicId: string;
  id: string;
  mode: 'BOT' | 'HUMAN';
  patientId: string;
};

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
 * Business-only deterministic conversation branch. Called from the existing
 * verified webhook transaction, which already locks the conversation and
 * stages replies through the normal Meta/outbound queue.
 */
@Injectable()
export class PortfolioAutomationService {
  constructor(
    private readonly meetings: PortfolioMeetingsService,
    private readonly audit: AuditService,
  ) {}

  async process(
    tx: Prisma.TransactionClient,
    conversation: Conversation,
    content: ProviderInboundContent,
    occurredAt: Date,
    sourceMessageId?: string,
  ): Promise<{ response: OutboundMessageContent; status: 'PROCESSED' } | null> {
    const clinic = await tx.clinic.findUniqueOrThrow({
      where: { id: conversation.clinicId },
      select: { name: true, email: true, phone: true, portfolioActivatedAt: true },
    });
    if (!clinic.portfolioActivatedAt) return null;

    const [profile, calendar, assistantRow] = await Promise.all([
      tx.portfolioProfile.findUnique({ where: { clinicId: conversation.clinicId } }),
      tx.portfolioCalendar.findUnique({ where: { clinicId: conversation.clinicId } }),
      tx.portfolioAssistant.findUnique({ where: { clinicId: conversation.clinicId } }),
    ]);
    const policy = calendar
      ? businessBookingPolicySchema.parse(calendar.policyJson)
      : null;
    const types = policy?.meetingTypes.filter((type) => type.active) ?? [];
    const publicProfile = {
      name: clinic.name,
      ownerName: profile?.ownerName,
      description: profile?.description,
      website: profile?.website,
      address: profile?.address,
      phone: clinic.phone,
      email: clinic.email,
      bookingMode: policy?.mode ?? ('REQUEST_ONLY' as const),
    };

    // Corrupt saved configuration cannot block the verified inbound queue.
    const parsedAssistant = businessAssistantConfigSchema.safeParse({
      businessId: conversation.clinicId,
      welcomeText: assistantRow?.welcomeText ?? defaultBusinessAssistantText.welcomeText,
      fallbackText: assistantRow?.fallbackText ?? defaultBusinessAssistantText.fallbackText,
      items: assistantRow?.itemsJson ?? [],
      updatedAt: (assistantRow?.updatedAt ?? occurredAt).toISOString(),
    });
    const assistant = parsedAssistant.success ? parsedAssistant.data : {
      ...defaultBusinessAssistantText,
      items: [],
    };

    const incoming = inputText(content);
    const normalized = incoming.toLowerCase();
    const intent = classifyPortfolioMenuInput(incoming);
    const numberReply = /^(\d+)[.)]?$/.exec(incoming)?.[1];
    const previous = stateSchema.safeParse(conversation.botContextJson);
    const activeState = previous.success &&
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

    // A menu command is available from every step, including expired sessions.
    if (intent === 'WELCOME') {
      next = initial;
      reply = buildPortfolioMenuReply('menu', publicProfile, types, assistant).text;
    } else if ((next.stage === 'MENU' || numberReply === undefined) && findPortfolioAnswer(incoming, assistant)) {
      // Free-text answers and configured choices work from any booking step.
      next = initial;
      reply = buildPortfolioMenuReply(incoming, publicProfile, types, assistant).text;
    } else if (next.stage !== 'MENU' &&
      numberReply === undefined &&
      ['SERVICES', 'BUSINESS_INFO', 'TALK_TO_OWNER'].includes(intent)) {
      // Public info and human support can interrupt the meeting flow safely.
      next = initial;
      const menu = buildPortfolioMenuReply(incoming, publicProfile, types, assistant);
      reply = menu.text;
      handoff = menu.handoff;
    } else if (next.stage !== 'MENU' && next.stage !== 'NAME' && incoming.endsWith('?')) {
      // Open-ended questions are never coerced into a date or slot number.
      next = initial;
      reply = buildPortfolioMenuReply(incoming, publicProfile, types, assistant).text;
    } else if (next.stage === 'TYPE') {
      const choice = next.typeChoices?.[Number(numberReply) - 1];
      const selected = types.find((type) => type.id === choice);
      if (!selected) {
        next = { ...initial, stage: 'TYPE', typeChoices: types.slice(0, 20).map((type) => type.id) };
        reply = buildPortfolioMenuReply('book', publicProfile, types, assistant).text;
      } else {
        next = { ...initial, stage: 'DATE', meetingTypeId: selected.id };
        reply = `You selected ${selected.name}. Send a date in YYYY-MM-DD format (for example 2026-12-15).`;
      }
    } else if (next.stage === 'DATE') {
      const type = types.find((item) => item.id === next.meetingTypeId);
      if (!type || !policy || policy.mode === 'REQUEST_ONLY') {
        next = initial;
        reply = 'Online booking is unavailable. Reply 4 to talk to the owner.';
      } else if (!z.iso.date().safeParse(incoming).success) {
        reply = 'Please send a valid date in YYYY-MM-DD format, or reply MENU.';
      } else {
        const slots = await this.meetings.slots(conversation.clinicId, {
          meetingTypeId: type.id,
          date: incoming,
        }, tx);
        if (slots.length === 0) {
          reply = 'No available times on that date. Please choose another date (YYYY-MM-DD).';
        } else {
          const listing = this.slotList(slots, policy.timezone, 0);
          next = {
            ...initial, stage: 'SLOT', meetingTypeId: type.id, date: incoming,
            page: listing.page, slotChoices: listing.choices,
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
          next = { ...next, stage: 'NAME', slot: selected };
          reply = `Selected ${meetingLocalTime(selected, policy.timezone)}. Please reply with your name to request this meeting.`;
        } else {
          const slots = await this.meetings.slots(conversation.clinicId, {
            meetingTypeId: type.id,
            date: next.date,
          }, tx);
          const direction = ['more', 'next'].includes(normalized) ? 1
            : ['previous', 'back'].includes(normalized) ? -1 : 0;
          const listing = this.slotList(slots, policy.timezone, (next.page ?? 0) + direction);
          next = listing.choices.length
            ? { ...next, page: listing.page, slotChoices: listing.choices }
            : { ...initial, stage: 'DATE', meetingTypeId: type.id };
          reply = listing.text;
        }
      }
    } else if (next.stage === 'NAME') {
      const name = incoming.trim();
      const type = types.find((item) => item.id === next.meetingTypeId);
      if (!policy || policy.mode === 'REQUEST_ONLY' || !type || !next.slot) {
        next = initial;
        reply = 'Availability changed. Reply 1 to start again.';
      } else if (!/\p{L}/u.test(name) || name.length > 120) {
        reply = 'Please reply with your name (1–120 characters), or reply MENU.';
      } else if (!sourceMessageId) {
        // The webhook provider message ID is mandatory for idempotent writes.
        throw new Error('Portfolio booking requires a verified provider message ID.');
      } else {
        const patient = await tx.patient.findFirstOrThrow({
          where: { clinicId: conversation.clinicId, id: conversation.patientId },
          select: { whatsappE164: true },
        });
        const idempotencyKey = createHash('sha256')
          .update(`${conversation.clinicId}:${conversation.id}:${sourceMessageId}`)
          .digest('hex');
        try {
          const meeting = await this.meetings.requestInTransaction(tx, conversation.clinicId, {
            meetingTypeId: type.id,
            customerName: name,
            customerPhone: patient.whatsappE164,
            startsAt: next.slot,
            idempotencyKey,
          }, { customerAlreadyNotified: true });
          next = initial;
          reply = formatBusinessMeetingNotice({
            startsAt: meeting.startsAt,
            endsAt: meeting.endsAt,
            status: meeting.status === 'CONFIRMED' ? 'CONFIRMED' : 'PENDING',
          }, policy.timezone);
        } catch (error) {
          if (!(error instanceof BadRequestException) && !(error instanceof ConflictException)) {
            throw error;
          }
          next = { ...initial, stage: 'DATE', meetingTypeId: type.id };
          reply = 'That slot is no longer available. Please choose another date (YYYY-MM-DD).';
        }
      }
    } else {
      if (intent === 'BOOK') {
        if (policy?.mode === 'REQUEST_ONLY' || types.length === 0) {
          reply = buildPortfolioMenuReply(incoming, publicProfile, types, assistant).text;
        } else {
          next = { ...initial, stage: 'TYPE', typeChoices: types.slice(0, 20).map((type) => type.id) };
          reply = buildPortfolioMenuReply('book', publicProfile, types, assistant).text;
        }
      } else {
        const menu = buildPortfolioMenuReply(incoming, publicProfile, types, assistant);
        handoff = menu.handoff;
        reply = menu.text;
      }
    }

    const savedState: State = { ...next, updatedAt: occurredAt.toISOString() };
    const updated = await tx.conversation.updateMany({
      where: { clinicId: conversation.clinicId, id: conversation.id },
      data: {
        botState: 'PORTFOLIO_MENU',
        botContextJson: savedState as unknown as Prisma.InputJsonValue,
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
    return { response: { type: 'TEXT', text: reply }, status: 'PROCESSED' };
  }

  private slotList(slots: string[], timezone: string, requestedPage: number) {
    const lastPage = Math.max(0, Math.ceil(slots.length / MAX_PAGE_SIZE) - 1);
    const page = Math.min(lastPage, Math.max(0, requestedPage));
    const offset = page * MAX_PAGE_SIZE;
    const choices = slots.slice(offset, offset + MAX_PAGE_SIZE);
    if (choices.length === 0) {
      return { page, choices, text: 'No available times. Send another date in YYYY-MM-DD format.' };
    }
    const lines = choices.map((slot, index) =>
      `${index + 1}. ${meetingLocalTime(slot, timezone)}`,
    );
    const text = `Available times (${timezone}):\n${lines.join('\n')}\nReply with a number.` +
      (page < lastPage ? '\nReply MORE for later times.' : '') +
      (page > 0 ? '\nReply BACK for earlier times.' : '');
    return { page, choices, text };
  }
}
