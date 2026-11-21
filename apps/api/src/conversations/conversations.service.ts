import { BadRequestException } from '@nestjs/common';
import {
  businessInquiryFollowUpPreview,
  businessInquiryFollowUpPurpose,
} from '@clinic/contracts';
import { customerServiceWindowClosed } from '@clinic/whatsapp';
import { ConflictException, Inject, Injectable } from '@nestjs/common';

import {
  conversationMessageText,
  conversationActionResultSchema,
  conversationAssigneeSchema,
  conversationDetailSchema,
  conversationMessageSchema,
  conversationSummarySchema,
  conversationTemplateOptionSchema,
  queuedManualMessageSchema,
  type ConversationActionResult,
  type ConversationHandoffReason,
  type ConversationAssignee,
  type ConversationDetail,
  type ConversationMessage,
  type ConversationSummary,
  type ConversationTemplateOption,
  type QueuedManualMessage,
} from '@clinic/contracts';
import type { Prisma } from '@clinic/database';

import { AppointmentsService } from '../appointments/appointments.service.js';
import { AuditService } from '../audit/audit.service.js';
import { currentRequestId } from '../common/request-context.js';
import { createConversationContext } from '../automation/conversation-state.js';
import { DatabaseService } from '../database/database.service.js';
import {
  CONVERSATION_LIVE_EVENT_BUS,
  type ConversationLiveEventBus,
} from '../live-events/conversation-live-events.service.js';
import type { OutboundMessageJobData } from '../whatsapp/outbound/outbound-message-queue.js';
import { MessagingWindowClosedError } from '../whatsapp/outbound/messaging-policy.service.js';
import {
  OutboundMessageError,
  OutboundMessageService,
} from '../whatsapp/outbound/outbound-message.service.js';
import {
  conversationAssigneeInvalid,
  conversationModeConflict,
  conversationNotFound,
  conversationSenderForbidden,
  conversationTemplateNotFound,
  messagingWindowClosed,
  outboundQueueUnavailable,
  whatsappConnectionUnavailable,
} from './conversation.errors.js';
import type {
  ConversationListQueryDto,
  ConversationMessagesQueryDto,
} from './dto/conversation-query.dto.js';

const messageInclude = {
  sentByUser: { select: { id: true, name: true } },
} as const satisfies Prisma.MessageInclude;

const conversationInclude = {
  assignedUser: { select: { id: true, name: true } },
  takenOverBy: { select: { id: true, name: true } },
  messages: {
    include: messageInclude,
    orderBy: [{ createdAt: 'desc' as const }, { id: 'desc' as const }],
    take: 1,
  },
  patient: { select: { id: true, name: true, whatsappE164: true } },
} as const satisfies Prisma.ConversationInclude;

type ConversationRecord = Prisma.ConversationGetPayload<{
  include: typeof conversationInclude;
}>;
type MessageRecord = Prisma.MessageGetPayload<{
  include: typeof messageInclude;
}>;

@Injectable()
export class ConversationsService {
  constructor(
    private readonly database: DatabaseService,
    private readonly audit: AuditService,
    private readonly outbound: OutboundMessageService,
    private readonly appointments: AppointmentsService,
    @Inject(CONVERSATION_LIVE_EVENT_BUS)
    private readonly liveEvents: ConversationLiveEventBus,
  ) {}

  async assignees(clinicId: string): Promise<ConversationAssignee[]> {
    const memberships = await this.database.client.clinicUser.findMany({
      include: { user: { select: { id: true, name: true } } },
      orderBy: [{ user: { name: 'asc' } }, { userId: 'asc' }],
      where: { clinicId, status: 'ACTIVE', user: { status: 'ACTIVE' } },
    });
    return memberships.map(({ user }) =>
      conversationAssigneeSchema.parse(user),
    );
  }

  async list(
    clinicId: string,
    query: ConversationListQueryDto,
    portfolioActive = false,
  ): Promise<ConversationSummary[]> {
    const search = query.search?.trim();
    const ownerQueue = portfolioActive && query.handoffOnly === 'true';
    const conversations = await this.database.client.conversation.findMany({
      include: conversationInclude,
      orderBy: ownerQueue
        ? [{ handoffRequestedAt: 'asc' }, { id: 'asc' }]
        : [
            { lastMessageAt: { nulls: 'last', sort: 'desc' } },
            { updatedAt: 'desc' },
            { id: 'asc' },
          ],
      ...(query.cursor === undefined
        ? {}
        : { cursor: { id: query.cursor }, skip: 1 }),
      take: query.limit,
      where: {
        clinicId,
        ...(query.mode === undefined ? {} : { mode: query.mode }),
        ...(ownerQueue ? { status: 'OPEN' } : {}),
        ...(query.status === undefined ? {} : { status: query.status }),
        ...(query.handoffOnly === 'true'
          ? {
              handoffRequestedAt: { not: null },
              mode: 'HUMAN' as const,
              takenOverAt: null,
            }
          : {}),
        ...(ownerQueue || search
          ? {
              patient: {
                ...(ownerQueue ? { deletedAt: null } : {}),
                ...(search
                  ? {
                      OR: [
                        {
                          name: {
                            contains: search,
                            mode: 'insensitive' as const,
                          },
                        },
                        { whatsappE164: { contains: search } },
                      ],
                    }
                  : {}),
              },
            }
          : {}),
      },
    });
    return conversations.map((conversation) =>
      this.serializeSummary(conversation),
    );
  }

  async get(
    clinicId: string,
    conversationId: string,
    portfolioActive = false,
  ): Promise<ConversationDetail> {
    const conversation = await this.database.client.conversation.findFirst({
      include: conversationInclude,
      where: { clinicId, id: conversationId },
    });
    if (conversation === null) throw conversationNotFound();
    const upcomingAppointment = portfolioActive
      ? null
      : await this.appointments.getUpcomingForPatient(
          clinicId,
          conversation.patientId,
        );
    return conversationDetailSchema.parse({
      ...this.serializeSummary(conversation),
      upcomingAppointment,
    });
  }

  async messages(
    clinicId: string,
    conversationId: string,
    query: ConversationMessagesQueryDto,
  ): Promise<ConversationMessage[]> {
    const exists = await this.database.client.conversation.findFirst({
      select: { id: true },
      where: { clinicId, id: conversationId },
    });
    if (exists === null) throw conversationNotFound();
    const messages = await this.database.client.message.findMany({
      include: messageInclude,
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: query.limit,
      where: {
        clinicId,
        conversationId,
        ...(query.before === undefined || query.beforeId === undefined
          ? {}
          : {
              OR: [
                { createdAt: { lt: new Date(query.before) } },
                {
                  createdAt: new Date(query.before),
                  id: { lt: query.beforeId },
                },
              ],
            }),
      },
    });
    return messages.reverse().map((message) => this.serializeMessage(message));
  }

  handoff(
    clinicId: string,
    conversationId: string,
    actorUserId: string,
  ): Promise<ConversationActionResult> {
    return this.changeMode(clinicId, conversationId, actorUserId, 'HUMAN');
  }

  resumeBot(
    clinicId: string,
    conversationId: string,
    actorUserId: string,
  ): Promise<ConversationActionResult> {
    return this.changeMode(clinicId, conversationId, actorUserId, 'BOT');
  }

  async sendManualMessage(
    clinicId: string,
    conversationId: string,
    actorUserId: string,
    text: string,
  ): Promise<QueuedManualMessage> {
    let job: OutboundMessageJobData;
    try {
      job = await this.database.client.$transaction(async (transaction) => {
        // Match inbound and AI send authorization lock ordering.
        await transaction.$queryRaw`SELECT id FROM clinics WHERE id = ${clinicId}::uuid FOR SHARE`;
        await this.lockConversation(transaction, conversationId);
        const conversation = await transaction.conversation.findFirst({
          select: { id: true, mode: true },
          where: { clinicId, id: conversationId },
        });
        if (conversation === null) throw conversationNotFound();
        if (conversation.mode !== 'HUMAN') throw conversationModeConflict();
        const staged = await this.outbound.stageMessage(transaction, {
          clinicId,
          content: { text: text.trim(), type: 'TEXT' },
          conversationId,
          senderType: 'USER',
          sentByUserId: actorUserId,
        });
        const acknowledged = await this.acknowledgeBusinessHandoff(
          transaction,
          clinicId,
          conversationId,
          actorUserId,
        );
        await this.audit.record(transaction, {
          action: 'CONVERSATION_MANUAL_MESSAGE_QUEUED',
          actorUserId,
          after: {
            messageId: staged.messageId,
            ...(acknowledged ? { handoffAcknowledged: true } : {}),
          },
          before: {},
          clinicId,
          entityId: conversationId,
          entityType: 'CONVERSATION',
          requestId: currentRequestId(),
        });
        return staged;
      });
    } catch (error: unknown) {
      if (error instanceof MessagingWindowClosedError) {
        throw messagingWindowClosed();
      }
      if (
        error instanceof OutboundMessageError &&
        error.code === 'WHATSAPP_CONNECTION_UNAVAILABLE'
      ) {
        throw whatsappConnectionUnavailable();
      }
      if (
        error instanceof OutboundMessageError &&
        error.code === 'MESSAGE_SENDER_FORBIDDEN'
      ) {
        throw conversationSenderForbidden();
      }
      if (
        error instanceof OutboundMessageError &&
        error.code === 'PATIENT_DELETED'
      ) {
        throw new ConflictException({
          code: 'PATIENT_DELETED',
          message: 'Restore this patient before sending messages.',
        });
      }
      throw error;
    }
    this.liveEvents.publish(clinicId, 'CONVERSATION_UPDATED', conversationId);
    await this.enqueueManualMessage(job);
    return queuedManualMessageSchema.parse({
      id: job.messageId,
      status: 'QUEUED',
    });
  }

  async templates(
    clinicId: string,
    conversationId: string,
    portfolioActive = false,
  ): Promise<ConversationTemplateOption[]> {
    const conversation = await this.database.client.conversation.findFirst({
      select: {
        id: true,
        lastInboundAt: true,
        patient: { select: { whatsappE164: true } },
      },
      where: { clinicId, id: conversationId },
    });
    if (conversation === null) throw conversationNotFound();
    if (
      portfolioActive &&
      !(await this.hasOpenInquiry(this.database.client, clinicId, conversation))
    ) {
      return [];
    }
    const templates = await this.database.client.messageTemplate.findMany({
      orderBy: [
        { providerTemplateName: 'asc' },
        { languageCode: 'asc' },
        { id: 'asc' },
      ],
      where: {
        approvalStatus: 'APPROVED',
        category: 'UTILITY',
        clinicId,
        isActive: true,
        provider: 'META',
        purpose: portfolioActive
          ? businessInquiryFollowUpPurpose
          : 'PATIENT_CONTACT',
      },
    });
    return templates.flatMap((template) => {
      const preview = portfolioActive
        ? businessInquiryFollowUpPreview(
            template.componentsJson,
            template.parameterMappingJson,
          )
        : this.zeroParameterTemplatePreview(
            template.componentsJson,
            template.parameterMappingJson,
          );
      return preview === null
        ? []
        : [
            conversationTemplateOptionSchema.parse({
              id: template.id,
              languageCode: template.languageCode,
              name: template.providerTemplateName,
              preview,
            }),
          ];
    });
  }

  async sendTemplateMessage(
    clinicId: string,
    conversationId: string,
    actorUserId: string,
    templateId: string,
    portfolioActive = false,
    customerConsentConfirmed = false,
  ): Promise<QueuedManualMessage> {
    let job: OutboundMessageJobData;
    try {
      job = await this.database.client.$transaction(async (transaction) => {
        await transaction.$queryRaw`SELECT id FROM clinics WHERE id = ${clinicId}::uuid FOR SHARE`;
        await this.lockConversation(transaction, conversationId);
        const conversation = await transaction.conversation.findFirst({
          select: {
            id: true,
            mode: true,
            lastInboundAt: true,
            patient: { select: { whatsappE164: true } },
          },
          where: { clinicId, id: conversationId },
        });
        if (conversation === null) throw conversationNotFound();
        if (conversation.mode !== 'HUMAN') throw conversationModeConflict();
        if (
          portfolioActive &&
          (!customerConsentConfirmed ||
            !(await this.hasOpenInquiry(transaction, clinicId, conversation)))
        ) {
          throw new BadRequestException(
            'An open inquiry, a closed reply window, and customer consent are required.',
          );
        }
        if (portfolioActive && conversation.lastInboundAt) {
          const previous = await transaction.message.findFirst({
            where: {
              clinicId,
              conversationId,
              direction: 'OUTBOUND',
              senderType: 'USER',
              messageType: 'TEMPLATE',
              createdAt: { gt: conversation.lastInboundAt },
              status: { in: ['QUEUED', 'SENT', 'DELIVERED', 'READ'] },
            },
            select: { id: true },
          });
          if (previous)
            throw new ConflictException(
              'A follow-up is already queued or sent. Wait for the customer to reply.',
            );
        }
        const template = await transaction.messageTemplate.findFirst({
          where: {
            approvalStatus: 'APPROVED',
            category: 'UTILITY',
            clinicId,
            id: templateId,
            isActive: true,
            provider: 'META',
            purpose: portfolioActive
              ? businessInquiryFollowUpPurpose
              : 'PATIENT_CONTACT',
          },
        });
        if (
          template === null ||
          (portfolioActive
            ? businessInquiryFollowUpPreview(
                template.componentsJson,
                template.parameterMappingJson,
              )
            : this.zeroParameterTemplatePreview(
                template.componentsJson,
                template.parameterMappingJson,
              )) === null
        ) {
          throw conversationTemplateNotFound();
        }
        const staged = await this.outbound.stageMessage(transaction, {
          clinicId,
          content: {
            languageCode: template.languageCode,
            templateName: template.providerTemplateName,
            type: 'TEMPLATE',
          },
          conversationId,
          senderType: 'USER',
          sentByUserId: actorUserId,
        });
        const acknowledged =
          portfolioActive &&
          (await this.acknowledgeBusinessHandoff(
            transaction,
            clinicId,
            conversationId,
            actorUserId,
          ));
        await this.audit.record(transaction, {
          action: 'CONVERSATION_TEMPLATE_MESSAGE_QUEUED',
          actorUserId,
          after: {
            messageId: staged.messageId,
            templateId: template.id,
            ...(acknowledged ? { handoffAcknowledged: true } : {}),
            ...(portfolioActive ? { customerConsentConfirmed } : {}),
          },
          before: {},
          clinicId,
          entityId: conversationId,
          entityType: 'CONVERSATION',
          requestId: currentRequestId(),
        });
        return staged;
      });
    } catch (error: unknown) {
      if (
        error instanceof OutboundMessageError &&
        error.code === 'WHATSAPP_CONNECTION_UNAVAILABLE'
      ) {
        throw whatsappConnectionUnavailable();
      }
      if (
        error instanceof OutboundMessageError &&
        error.code === 'MESSAGE_SENDER_FORBIDDEN'
      ) {
        throw conversationSenderForbidden();
      }
      throw error;
    }
    this.liveEvents.publish(clinicId, 'CONVERSATION_UPDATED', conversationId);
    await this.enqueueManualMessage(job);
    return queuedManualMessageSchema.parse({
      id: job.messageId,
      status: 'QUEUED',
    });
  }

  private async acknowledgeBusinessHandoff(
    transaction: Prisma.TransactionClient,
    clinicId: string,
    conversationId: string,
    actorUserId: string,
  ): Promise<boolean> {
    const updated = await transaction.conversation.updateMany({
      where: {
        clinicId,
        id: conversationId,
        mode: 'HUMAN',
        handoffRequestedAt: { not: null },
        takenOverAt: null,
        clinic: { portfolioActivatedAt: { not: null } },
      },
      data: { takenOverAt: new Date(), takenOverByUserId: actorUserId },
    });
    return updated.count === 1;
  }

  async assign(
    clinicId: string,
    conversationId: string,
    actorUserId: string,
    assignedUserId: string | null,
  ): Promise<ConversationActionResult> {
    const result = await this.database.client.$transaction(
      async (transaction) => {
        await this.lockConversation(transaction, conversationId);
        const before = await transaction.conversation.findFirst({
          where: { clinicId, id: conversationId },
        });
        if (before === null) throw conversationNotFound();
        if (assignedUserId !== null) {
          const membership = await transaction.clinicUser.findFirst({
            select: { id: true },
            where: { clinicId, status: 'ACTIVE', userId: assignedUserId },
          });
          if (membership === null) throw conversationAssigneeInvalid();
        }
        const after = await transaction.conversation.update({
          data: { assignedUserId },
          where: { id: before.id },
        });
        await this.audit.record(transaction, {
          action: 'CONVERSATION_ASSIGNED',
          actorUserId,
          after: { assignedUserId },
          before: { assignedUserId: before.assignedUserId },
          clinicId,
          entityId: conversationId,
          entityType: 'CONVERSATION',
          requestId: currentRequestId(),
        });
        return this.serializeAction(after);
      },
    );
    this.liveEvents.publish(clinicId, 'CONVERSATION_UPDATED', conversationId);
    return result;
  }

  async markRead(
    clinicId: string,
    conversationId: string,
    actorUserId: string,
  ): Promise<ConversationActionResult> {
    const result = await this.database.client.$transaction(
      async (transaction) => {
        // Serialize reads with inbound writes in the same tenant lock order.
        await transaction.$queryRaw`SELECT id FROM clinics WHERE id = ${clinicId}::uuid FOR UPDATE`;
        await this.lockConversation(transaction, conversationId);
        const before = await transaction.conversation.findFirst({
          where: { clinicId, id: conversationId },
        });
        if (before === null) throw conversationNotFound();
        const after = await transaction.conversation.update({
          data: { unreadCount: 0 },
          where: { id: before.id },
        });
        if (before.unreadCount > 0) {
          await this.audit.record(transaction, {
            action: 'CONVERSATION_READ',
            actorUserId,
            after: { unreadCount: 0 },
            before: { unreadCount: before.unreadCount },
            clinicId,
            entityId: conversationId,
            entityType: 'CONVERSATION',
            requestId: currentRequestId(),
          });
        }
        return this.serializeAction(after);
      },
    );
    this.liveEvents.publish(clinicId, 'CONVERSATION_UPDATED', conversationId);
    return result;
  }

  private async changeMode(
    clinicId: string,
    conversationId: string,
    actorUserId: string,
    mode: 'BOT' | 'HUMAN',
  ): Promise<ConversationActionResult> {
    const result = await this.database.client.$transaction(
      async (transaction) => {
        await this.lockConversation(transaction, conversationId);
        const before = await transaction.conversation.findFirst({
          where: { clinicId, id: conversationId },
        });
        if (before === null) throw conversationNotFound();
        const changedAt = new Date();
        const after = await transaction.conversation.update({
          data: {
            automationRevision: { increment: 1 },
            ...(mode === 'HUMAN'
              ? {
                  botState: 'HANDOFF',
                  handoffRequestedAt: before.handoffRequestedAt ?? changedAt,
                  handoffReason:
                    before.mode === 'BOT'
                      ? 'MANUAL_TAKEOVER'
                      : before.handoffReason,
                  mode,
                  takenOverAt: changedAt,
                  takenOverByUserId: actorUserId,
                }
              : {
                  botContextJson: createConversationContext(changedAt),
                  botState: 'ROOT_MENU',
                  handoffRequestedAt: null,
                  handoffReason: null,
                  handoffDueAt: null,
                  mode,
                  takenOverAt: null,
                  takenOverByUserId: null,
                }),
          },
          where: { id: before.id },
        });
        await this.audit.record(transaction, {
          action:
            mode === 'HUMAN'
              ? 'CONVERSATION_HANDOFF'
              : 'CONVERSATION_BOT_RESUMED',
          actorUserId,
          after: this.modeSnapshot(after),
          before: this.modeSnapshot(before),
          clinicId,
          entityId: conversationId,
          entityType: 'CONVERSATION',
          requestId: currentRequestId(),
        });
        return this.serializeAction(after);
      },
    );
    this.liveEvents.publish(clinicId, 'CONVERSATION_UPDATED', conversationId);
    return result;
  }

  private async enqueueManualMessage(
    job: OutboundMessageJobData,
  ): Promise<void> {
    try {
      await this.outbound.enqueueStaged(job);
    } catch (error: unknown) {
      if (
        error instanceof OutboundMessageError &&
        error.code === 'OUTBOUND_QUEUE_UNAVAILABLE'
      ) {
        throw outboundQueueUnavailable();
      }
      throw error;
    }
  }

  private async hasOpenInquiry(
    client: Prisma.TransactionClient,
    clinicId: string,
    conversation: {
      lastInboundAt: Date | null;
      patient: { whatsappE164: string };
    },
  ): Promise<boolean> {
    if (
      conversation.lastInboundAt === null ||
      !customerServiceWindowClosed(conversation.lastInboundAt, new Date())
    )
      return false;
    return (
      (await client.portfolioInquiry.findFirst({
        where: {
          clinicId,
          customerPhone: conversation.patient.whatsappE164,
          status: { in: ['NEW', 'FOLLOW_UP'] },
        },
        select: { id: true },
      })) !== null
    );
  }

  private zeroParameterTemplatePreview(
    components: Prisma.JsonValue,
    mappings: Prisma.JsonValue,
  ): string | null {
    if (!Array.isArray(components) || !Array.isArray(mappings)) return null;
    if (
      mappings.length !== 0 ||
      /\{\{\d+\}\}/u.test(JSON.stringify(components))
    ) {
      return null;
    }
    const body = components.find(
      (component) =>
        typeof component === 'object' &&
        component !== null &&
        !Array.isArray(component) &&
        typeof component.type === 'string' &&
        component.type.toUpperCase() === 'BODY',
    );
    if (
      typeof body !== 'object' ||
      body === null ||
      Array.isArray(body) ||
      typeof body.text !== 'string' ||
      body.text.trim() === ''
    ) {
      return null;
    }
    return body.text.trim();
  }

  private lockConversation(
    transaction: Prisma.TransactionClient,
    conversationId: string,
  ): Promise<unknown> {
    return transaction.$queryRaw`
      SELECT pg_advisory_xact_lock(
        hashtextextended(${conversationId}, 0)
      )::text
    `;
  }

  private modeSnapshot(conversation: {
    botState: string;
    handoffRequestedAt: Date | null;
    handoffReason: ConversationHandoffReason | null;
    handoffDueAt: Date | null;
    mode: 'BOT' | 'HUMAN';
    takenOverAt: Date | null;
    takenOverByUserId: string | null;
  }): Prisma.InputJsonObject {
    return {
      botState: conversation.botState,
      handoffReason: conversation.handoffReason,
      handoffRequestedAt:
        conversation.handoffRequestedAt?.toISOString() ?? null,
      handoffDueAt: conversation.handoffDueAt?.toISOString() ?? null,
      mode: conversation.mode,
      takenOverAt: conversation.takenOverAt?.toISOString() ?? null,
      takenOverByUserId: conversation.takenOverByUserId,
    };
  }

  private serializeAction(conversation: {
    assignedUserId: string | null;
    botState: string;
    clinicId: string;
    handoffRequestedAt: Date | null;
    handoffReason: ConversationHandoffReason | null;
    handoffDueAt: Date | null;
    id: string;
    mode: 'BOT' | 'HUMAN';
    status: 'OPEN' | 'CLOSED';
    takenOverAt: Date | null;
    takenOverByUserId: string | null;
  }): ConversationActionResult {
    return conversationActionResultSchema.parse({
      ...conversation,
      handoffRequestedAt:
        conversation.handoffRequestedAt?.toISOString() ?? null,
      handoffDueAt: conversation.handoffDueAt?.toISOString() ?? null,
      takenOverAt: conversation.takenOverAt?.toISOString() ?? null,
    });
  }

  private serializeSummary(
    conversation: ConversationRecord,
  ): ConversationSummary {
    return conversationSummarySchema.parse({
      ...conversation,
      handoffRequestedAt:
        conversation.handoffRequestedAt?.toISOString() ?? null,
      handoffDueAt: conversation.handoffDueAt?.toISOString() ?? null,
      lastInboundAt: conversation.lastInboundAt?.toISOString() ?? null,
      lastMessage:
        conversation.messages[0] === undefined
          ? null
          : this.serializeMessage(conversation.messages[0]),
      lastMessageAt: conversation.lastMessageAt?.toISOString() ?? null,
      lastOutboundAt: conversation.lastOutboundAt?.toISOString() ?? null,
      takenOverAt: conversation.takenOverAt?.toISOString() ?? null,
    });
  }

  private serializeMessage(message: MessageRecord): ConversationMessage {
    return conversationMessageSchema.parse({
      ...message,
      createdAt: message.createdAt.toISOString(),
      structuredPayload: message.structuredPayloadJson,
      textBody: conversationMessageText({
        messageType: message.messageType,
        structuredPayload: message.structuredPayloadJson,
        textBody: message.textBody,
      }),
    });
  }
}
