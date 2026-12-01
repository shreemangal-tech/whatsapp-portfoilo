import {
  assertCurrentLease,
  type TurnLease,
} from '../../portfolio/turns/durable-turn-store.js';
import { Inject, Injectable } from '@nestjs/common';
import {
  assistantIntroduction,
  assistantWelcome,
} from '../../portfolio/portfolio-contact-introduction.js';

import type { Prisma } from '@clinic/database';
import { businessAssistantItemSchema } from '@clinic/contracts';
import { z } from 'zod';
import { canSendDirectPortfolioBotText } from './portfolio-direct-reply-policy.js';
import { hasUnsendablePlanMarker } from '../../portfolio/turns/rehearsal-seal.js';

import { DatabaseService } from '../../database/database.service.js';
import { META_PROVIDER_NAME } from '../meta/meta.constants.js';
import { WhatsAppMessagingPolicy } from './messaging-policy.service.js';
import {
  OUTBOUND_MESSAGE_QUEUE,
  type OutboundMessageJobData,
  type OutboundMessageQueue,
} from './outbound-message-queue.js';
import {
  outboundMessageContentSchema,
  type OutboundMessageContent,
} from './outbound-message.types.js';

export class OutboundMessageError extends Error {
  constructor(readonly code: string) {
    super(code);
    this.name = 'OutboundMessageError';
  }
}

export interface QueueOutboundMessageInput {
  clinicId: string;
  content: OutboundMessageContent;
  conversationId: string;
  senderType: 'BOT' | 'SYSTEM' | 'USER';
  sentByUserId?: string;
  portfolioTurnLease?: TurnLease;
  portfolioAiSource?: string;
  portfolioAiSideQuestion?: boolean;
  portfolioAiWorkflow?: boolean;
  portfolioWorkflowRecovery?: boolean;
  portfolioGreeting?: boolean;
  portfolioOwnerHandoffSource?: string;
}

export const businessReplyManualRequired = 'BUSINESS_REPLY_MANUAL_REQUIRED';
export const businessReplyManualRequiredText =
  'This automated reply was not sent. Reconnect WhatsApp, review the latest conversation, and reply from Inbox if the messaging window is open.';

@Injectable()
export class OutboundMessageService {
  constructor(
    private readonly database: DatabaseService,
    private readonly policy: WhatsAppMessagingPolicy,
    @Inject(OUTBOUND_MESSAGE_QUEUE)
    private readonly queue: OutboundMessageQueue,
  ) {}

  async queueMessage(
    rawInput: QueueOutboundMessageInput,
  ): Promise<{ id: string; status: 'QUEUED' }> {
    const job = await this.database.client.$transaction((transaction) =>
      this.stageMessage(transaction, rawInput),
    );
    await this.enqueueStaged(job);
    return { id: job.messageId, status: 'QUEUED' };
  }

  async stageMessage(
    transaction: Prisma.TransactionClient,
    rawInput: QueueOutboundMessageInput,
  ): Promise<OutboundMessageJobData> {
    const job = await this.stageMessageInternal(transaction, rawInput, false);
    if (job === null) {
      throw new OutboundMessageError('WHATSAPP_CONNECTION_UNAVAILABLE');
    }
    return job;
  }

  async stageAutomationMessage(
    transaction: Prisma.TransactionClient,
    rawInput: QueueOutboundMessageInput,
  ): Promise<OutboundMessageJobData | null> {
    return this.stageMessageInternal(transaction, rawInput, true);
  }

  private async stageMessageInternal(
    transaction: Prisma.TransactionClient,
    rawInput: QueueOutboundMessageInput,
    persistWhenConnectionUnavailable: boolean,
  ): Promise<OutboundMessageJobData | null> {
    if (hasUnsendablePlanMarker(rawInput.content)) {
      throw new OutboundMessageError('REHEARSAL_DELIVERY_FORBIDDEN');
    }
    const parsed = outboundMessageContentSchema.safeParse(rawInput.content);
    if (!parsed.success) {
      throw new OutboundMessageError('MESSAGE_CONTENT_INVALID');
    }
    if (
      (rawInput.senderType === 'USER') !==
      (rawInput.sentByUserId !== undefined)
    ) {
      throw new OutboundMessageError('MESSAGE_SENDER_INVALID');
    }
    await transaction.$queryRaw`SELECT id FROM clinics WHERE id = ${rawInput.clinicId}::uuid FOR SHARE`;
    const clinic = await transaction.clinic.findFirst({
      where: { id: rawInput.clinicId, deletedAt: null },
      select: {
        id: true,
        name: true,
        businessWorkspace: true,
        portfolioActivatedAt: true,
      },
    });
    if (clinic === null) throw new OutboundMessageError('CLINIC_DELETED');
    await transaction.$queryRaw`SELECT id FROM patients WHERE clinic_id = ${rawInput.clinicId}::uuid AND id = (SELECT patient_id FROM conversations WHERE clinic_id = ${rawInput.clinicId}::uuid AND id = ${rawInput.conversationId}::uuid) FOR UPDATE`;
    const conversation = await transaction.conversation.findFirst({
      include: { patient: true },
      where: { clinicId: rawInput.clinicId, id: rawInput.conversationId },
    });
    if (conversation === null) {
      throw new OutboundMessageError('CONVERSATION_NOT_FOUND');
    }
    if (conversation.patient.deletedAt != null) {
      throw new OutboundMessageError('PATIENT_DELETED');
    }
    if (rawInput.portfolioTurnLease) {
      if (
        rawInput.senderType !== 'BOT' ||
        parsed.data.type !== 'TEXT' ||
        rawInput.portfolioAiSource
      )
        throw new OutboundMessageError('TURN_ENVELOPE_INVALID');
      const scope = {
        clinicId: rawInput.clinicId,
        conversationId: conversation.id,
        contactId: conversation.patientId,
      };
      await assertCurrentLease(transaction, scope, rawInput.portfolioTurnLease);
      const admitted = await transaction.portfolioTurnAdmission.count({
        where: {
          ...scope,
          engineVersion: 2,
          state: 'ASSIGNED',
          turnId: rawInput.portfolioTurnLease.turnId,
        },
      });
      const runtime = await transaction.portfolioAutomationRuntime.findUnique({
        where: { clinicId: rawInput.clinicId },
      });
      if (
        !admitted ||
        runtime?.engineVersion !== 2 ||
        runtime.phase !== 'ACTIVE' ||
        conversation.mode !== 'BOT'
      )
        throw new OutboundMessageError('TURN_ENVELOPE_NOT_ADMITTED');
    }
    this.policy.assertCanSend(parsed.data, conversation.lastInboundAt);
    if (rawInput.sentByUserId !== undefined) {
      const authorizedSender = await transaction.user.findFirst({
        select: { id: true },
        where: {
          id: rawInput.sentByUserId,
          OR: [
            { platformRole: 'PLATFORM_OWNER' },
            {
              memberships: {
                some: {
                  clinicId: rawInput.clinicId,
                  status: 'ACTIVE',
                },
              },
            },
          ],
          status: 'ACTIVE',
        },
      });
      if (authorizedSender === null) {
        throw new OutboundMessageError('MESSAGE_SENDER_FORBIDDEN');
      }
    }
    const connection = await transaction.whatsAppConnection.findFirst({
      where: {
        clinicId: rawInput.clinicId,
        connectionStatus: { not: 'DISABLED' },
        phoneNumberId: conversation.whatsappPhoneNumberId,
        provider: META_PROVIDER_NAME,
      },
    });
    const isBusiness =
      clinic.businessWorkspace || clinic.portfolioActivatedAt != null;
    let authorizedDirectPortfolioReply = false;
    let directReplyConfigUpdatedAt: string | null = null;
    if (
      isBusiness &&
      rawInput.senderType === 'BOT' &&
      parsed.data.type === 'TEXT' &&
      !rawInput.portfolioAiSource &&
      !rawInput.portfolioTurnLease
    ) {
      // Fail closed: future automation code must not bypass the grounded AI
      // reply worker and send canned wording. The only direct text paths are
      // greetings and text written/published by this business owner.
      const assistant = await transaction.portfolioAssistant.findUnique({
        where: { clinicId: rawInput.clinicId },
        select: {
          itemsJson: true,
          fallbackText: true,
          welcomeText: true,
          updatedAt: true,
        },
      });
      const handoffInbound = rawInput.portfolioOwnerHandoffSource
        ? await latestPortfolioInbound(
            transaction,
            rawInput.clinicId,
            rawInput.conversationId,
          )
        : undefined;
      const verifiedOwnerHandoff = Boolean(
        rawInput.portfolioOwnerHandoffSource &&
        handoffInbound?.verified &&
        handoffInbound.providerMessageId ===
          rawInput.portfolioOwnerHandoffSource &&
        conversation.mode === 'HUMAN' &&
        conversation.handoffRequestedAt != null &&
        conversation.takenOverAt == null,
      );
      if (rawInput.portfolioOwnerHandoffSource && !verifiedOwnerHandoff) {
        throw new OutboundMessageError('BUSINESS_HANDOFF_SOURCE_INVALID');
      }
      const enabledAnswers = z
        .array(businessAssistantItemSchema)
        .safeParse(assistant?.itemsJson);
      if (
        !canSendDirectPortfolioBotText({
          verifiedGreeting: rawInput.portfolioGreeting === true,
          verifiedOwnerHandoff,
          handoffReason: conversation.handoffReason,
          introductionText: assistantIntroduction(clinic.name),
          welcomeText: assistantWelcome(clinic.name),
          ownerWelcomeText: assistant?.welcomeText,
          text: parsed.data.text,
          publishedAnswers: enabledAnswers.success ? enabledAnswers.data : [],
          ownerFallbackText: assistant?.fallbackText,
        })
      ) {
        throw new OutboundMessageError('BUSINESS_DYNAMIC_REPLY_REQUIRED');
      }
      // Preserve the offline FAILED record for the owner to review, never a send.
      if (
        conversation.mode !== 'BOT' &&
        !verifiedOwnerHandoff &&
        (connection?.connectionStatus === 'CONNECTED' ||
          !persistWhenConnectionUnavailable)
      )
        throw new OutboundMessageError('BUSINESS_DIRECT_REPLY_STALE');
      authorizedDirectPortfolioReply = true;
      // Bind a queued direct reply to the exact owner settings it was checked
      // against. The outbound worker must compare this before sending, since
      // the owner may change prices, FAQ answers, greeting or take over chat.
      directReplyConfigUpdatedAt = assistant?.updatedAt.toISOString() ?? null;
    }
    const manualReplyRequired =
      isBusiness &&
      persistWhenConnectionUnavailable &&
      rawInput.senderType === 'BOT';
    if (connection === null && !manualReplyRequired) {
      throw new OutboundMessageError('WHATSAPP_CONNECTION_UNAVAILABLE');
    }
    const connectionAvailable = connection?.connectionStatus === 'CONNECTED';
    if (!connectionAvailable && !persistWhenConnectionUnavailable) {
      throw new OutboundMessageError('WHATSAPP_CONNECTION_UNAVAILABLE');
    }
    const failureCode = manualReplyRequired
      ? businessReplyManualRequired
      : (connection?.lastErrorCode ?? 'WHATSAPP_CONNECTION_UNAVAILABLE');
    const message = await transaction.message.create({
      data: {
        clinicId: rawInput.clinicId,
        conversationId: conversation.id,
        direction: 'OUTBOUND',
        ...(connectionAvailable
          ? {}
          : {
              failureCode,
              ...(manualReplyRequired
                ? { outboundSendState: 'REJECTED' as const }
                : {}),
              failureMessage: manualReplyRequired
                ? businessReplyManualRequiredText
                : failureCode === 'PROVIDER_AUTHENTICATION_FAILED'
                  ? 'The WhatsApp access token is expired or invalid. Reconnect WhatsApp in Settings.'
                  : 'WhatsApp is not ready for this clinic. Ask a Clinic Owner to check WhatsApp setup.',
            }),
        messageType:
          parsed.data.type === 'AUTHENTICATION_TEMPLATE'
            ? 'TEMPLATE'
            : parsed.data.type === 'APPOINTMENT_CONFIRMATION'
              ? parsed.data.deliveryMode
              : parsed.data.type === 'TEXT'
                ? 'TEXT'
                : parsed.data.type,
        senderType: rawInput.senderType,
        status: connectionAvailable ? 'QUEUED' : 'FAILED',
        structuredPayloadJson:
          rawInput.senderType === 'BOT' &&
          parsed.data.type === 'TEXT' &&
          (rawInput.portfolioAiSource || authorizedDirectPortfolioReply)
            ? {
                ...parsed.data,
                ...(rawInput.portfolioAiSource
                  ? {
                      portfolioAiSource: rawInput.portfolioAiSource,
                      portfolioAiRevision: conversation.automationRevision,
                    }
                  : {}),
                ...(authorizedDirectPortfolioReply
                  ? {
                      portfolioDirectReplyAuthorized: true,
                      portfolioDirectReplyConfigUpdatedAt:
                        directReplyConfigUpdatedAt,
                      portfolioDirectReplyBusinessName: clinic.name,
                      portfolioDirectReplyConversationRevision:
                        conversation.automationRevision,
                      portfolioDirectReplyGreeting:
                        rawInput.portfolioGreeting === true,
                      ...(rawInput.portfolioOwnerHandoffSource
                        ? {
                            portfolioOwnerHandoffSource:
                              rawInput.portfolioOwnerHandoffSource,
                            portfolioOwnerHandoffRevision:
                              conversation.automationRevision,
                          }
                        : {}),
                    }
                  : {}),
                ...(rawInput.portfolioAiSideQuestion
                  ? { portfolioAiSideQuestion: true }
                  : {}),
                ...(rawInput.portfolioAiWorkflow
                  ? { portfolioAiWorkflow: true }
                  : {}),
                ...(rawInput.portfolioAiSource &&
                rawInput.portfolioAiWorkflow &&
                rawInput.portfolioWorkflowRecovery
                  ? { portfolioWorkflowRecovery: true }
                  : {}),
              }
            : rawInput.portfolioTurnLease
              ? {
                  ...parsed.data,
                  portfolioTurnId: rawInput.portfolioTurnLease.turnId,
                }
              : parsed.data,
        ...(parsed.data.type === 'TEXT' ? { textBody: parsed.data.text } : {}),
        ...(rawInput.sentByUserId === undefined
          ? {}
          : { sentByUserId: rawInput.sentByUserId }),
      },
    });
    if (!connectionAvailable) return null;
    return {
      clinicId: rawInput.clinicId,
      messageId: message.id,
      whatsappConnectionId: connection.id,
    };
  }

  async enqueueStaged(
    job: OutboundMessageJobData,
    recover = false,
  ): Promise<void> {
    try {
      if (recover && this.queue.replay) await this.queue.replay(job);
      else await this.queue.enqueue(job);
    } catch {
      await this.database.client.message.updateMany({
        data: {
          failureCode: 'OUTBOUND_QUEUE_UNAVAILABLE',
          failureMessage:
            'The outbound message queue is temporarily unavailable. Delivery will retry automatically.',
        },
        where: {
          clinicId: job.clinicId,
          id: job.messageId,
          outboundSendState: 'NOT_STARTED',
          status: 'QUEUED',
        },
      });
      await this.database.client.appointmentNotification.updateMany({
        data: { lastError: 'OUTBOUND_QUEUE_UNAVAILABLE' },
        where: { messageId: job.messageId, status: 'QUEUED' },
      });
    }
  }
}
import { latestPortfolioInbound } from './portfolio-latest-inbound.js';
