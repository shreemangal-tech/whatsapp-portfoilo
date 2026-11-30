import {
  reconcileTurnDelivery,
  deferNoticeToActionReply,
  hasCompetingMeetingNotice,
} from '../../portfolio/turns/turn-delivery-reconciliation.js';
import type { Prisma } from '@clinic/database';
import { PortfolioFrozenReplyService } from '../../portfolio/turns/portfolio-frozen-reply.service.js';
import { Inject, Injectable, Logger, Optional } from '@nestjs/common';
import {
  portfolioAiFailure,
  portfolioAiFailureMessage,
} from '../../portfolio/portfolio-ai-failure.js';
import { ConfigService } from '@nestjs/config';
import { UnrecoverableError } from 'bullmq';
import { DateTime } from 'luxon';
import {
  businessInquiryFollowUpPreview,
  businessInquiryFollowUpPurpose,
  businessMeetingTemplateMappings,
  businessAssistantItemSchema,
} from '@clinic/contracts';
import { z } from 'zod';
import {
  assistantIntroduction,
  assistantWelcome,
} from '../../portfolio/portfolio-contact-introduction.js';
import {
  canSendDirectPortfolioBotText,
  isPortfolioDirectReplyRevisionCurrent,
} from './portfolio-direct-reply-policy.js';
import {
  customerServiceWindowClosed,
  providerInteractiveAction,
} from '@clinic/whatsapp';

import {
  isPortfolioNoticeCurrent,
  isPortfolioReminder,
} from '../../portfolio/portfolio-reminder-policy.js';
import {
  getPortfolioAiRequest,
  PortfolioOpenRouterService,
} from '../../portfolio/portfolio-openrouter.service.js';
import { WhatsAppMessagingPolicy } from './messaging-policy.service.js';
import { hasUnsendablePlanMarker } from '../../portfolio/turns/rehearsal-seal.js';
import { DatabaseService } from '../../database/database.service.js';
import { EntitlementService } from '../../entitlements/entitlement.service.js';
import { activateReplacementGrantForMessage } from '../../patient-portal/appointment-link-rotation.js';
import {
  CONVERSATION_LIVE_EVENT_BUS,
  type ConversationLiveEventBus,
} from '../../live-events/conversation-live-events.service.js';
import { CredentialCipher } from '../credentials/credential-cipher.js';
import {
  MESSAGING_PROVIDER,
  type InteractiveAction,
  type MessagingProvider,
  MessagingProviderError,
  type ProviderConnection,
  type SendResult,
  type TemplateComponent,
} from '../provider/messaging-provider.js';
import {
  OUTBOUND_WORKER_LOCK_DURATION_MS,
  type OutboundMessageJobData,
} from './outbound-message-queue.js';
import {
  WHATSAPP_PROVIDER_CONFIG,
  type WhatsAppProviderConfig,
} from '../whatsapp.config.js';
import {
  businessReplyManualRequired,
  businessReplyManualRequiredText,
} from './outbound-message.service.js';
import {
  outboundMessageContentSchema,
  type OutboundMessageContent,
} from './outbound-message.types.js';

@Injectable()
export class OutboundMessageProcessor {
  private readonly logger = new Logger(OutboundMessageProcessor.name);

  constructor(
    private readonly database: DatabaseService,
    private readonly entitlements: EntitlementService,
    private readonly credentialCipher: CredentialCipher,
    private readonly config: ConfigService,
    @Inject(CONVERSATION_LIVE_EVENT_BUS)
    private readonly liveEvents: ConversationLiveEventBus,
    @Inject(MESSAGING_PROVIDER)
    private readonly provider: MessagingProvider,
    @Inject(WHATSAPP_PROVIDER_CONFIG)
    private readonly providerConfig: WhatsAppProviderConfig,
    private readonly messagingPolicy: WhatsAppMessagingPolicy,
    private readonly frozenReplies: PortfolioFrozenReplyService,
    @Optional() private readonly portfolioAi?: PortfolioOpenRouterService,
  ) {}

  async process(data: OutboundMessageJobData): Promise<void> {
    const message = await this.database.client.message.findFirst({
      include: {
        turnEnvelopes: { select: { turnId: true } },
        conversation: {
          select: {
            whatsappPhoneNumberId: true,
            automationRevision: true,
            mode: true,
            handoffReason: true,
            handoffRequestedAt: true,
            takenOverAt: true,
          },
        },
        reminder: { select: { id: true } },
        clinic: {
          select: {
            businessWorkspace: true,
            portfolioActivatedAt: true,
            name: true,
          },
        },
      },
      where: {
        clinicId: data.clinicId,
        direction: 'OUTBOUND',
        id: data.messageId,
      },
    });
    if (message === null) throw new UnrecoverableError('MESSAGE_NOT_FOUND');
    if (message.providerMessageId !== null && message.status !== 'QUEUED')
      return;
    if (message.status === 'FAILED') return;
    const requiredFeatures =
      message.reminder !== null
        ? (['whatsapp', 'reminders'] as const)
        : message.senderType === 'BOT'
          ? (['whatsapp', 'automation'] as const)
          : null;
    if (
      requiredFeatures !== null &&
      !(await this.entitlements.hasActiveFeatures(
        data.clinicId,
        requiredFeatures,
      ))
    ) {
      await this.fail(message.id, 'PLAN_FEATURE_NOT_AVAILABLE', 'NOT_STARTED');
      if (message.reminder !== null) {
        await this.database.client.reminderRecord.updateMany({
          data: {
            lastError: 'PLAN_FEATURE_NOT_AVAILABLE',
            status: 'CANCELLED',
          },
          where: { id: message.reminder.id, status: 'SCHEDULED' },
        });
      }
      throw new UnrecoverableError('PLAN_FEATURE_NOT_AVAILABLE');
    }
    const parsed = outboundMessageContentSchema.safeParse(
      message.structuredPayloadJson,
    );
    const rawEnvelope = message.structuredPayloadJson;
    const frozenReply =
      message.turnEnvelopes.length > 0 ||
      (rawEnvelope !== null &&
        typeof rawEnvelope === 'object' &&
        !Array.isArray(rawEnvelope) &&
        Object.hasOwn(rawEnvelope, 'portfolioTurnId'));
    if (
      frozenReply &&
      (!parsed.success ||
        parsed.data.type !== 'TEXT' ||
        message.senderType !== 'BOT')
    ) {
      await this.fail(
        message.id,
        'FROZEN_REPLY_ENVELOPE_INVALID',
        'NOT_STARTED',
      );
      return;
    }
    const claimed = await this.database.client.$transaction(
      async (transaction) => {
        if (message.senderType === 'SYSTEM') {
          await transaction.$queryRaw`SELECT id FROM clinics WHERE id = ${data.clinicId}::uuid FOR SHARE`;
          const notice = await transaction.portfolioMeetingNotice.findFirst({
            where: { clinicId: data.clinicId, messageId: message.id },
            include: { meeting: true },
          });
          if (notice) {
            if (
              await deferNoticeToActionReply(
                transaction,
                data.clinicId,
                notice.id,
              )
            ) {
              return { count: 0, waitingForActionReply: true };
            }
            let failureCode: string | undefined;
            if (
              notice.status !== 'QUEUED' ||
              !isPortfolioNoticeCurrent(
                notice.kind,
                notice.meeting,
                new Date(),
                notice.scheduledFor,
              )
            ) {
              failureCode = 'BUSINESS_MEETING_CHANGED';
            } else if (
              !(await this.entitlements.hasActiveFeatures(
                data.clinicId,
                isPortfolioReminder(notice.kind)
                  ? ['whatsapp', 'reminders']
                  : ['whatsapp'],
                transaction,
              ))
            ) {
              failureCode = 'PLAN_FEATURE_NOT_AVAILABLE';
            } else if (!parsed.success || parsed.data.type !== 'TEMPLATE') {
              // Legacy queued SYSTEM/TEXT notices are no longer permitted.
              failureCode = 'BUSINESS_TEMPLATE_UNAVAILABLE';
            } else {
              const purpose = isPortfolioReminder(notice.kind)
                ? 'BUSINESS_MEETING_REMINDER'
                : 'BUSINESS_MEETING_STATUS';
              const approved = await transaction.messageTemplate.findFirst({
                where: {
                  clinicId: data.clinicId,
                  provider: 'META',
                  providerTemplateName: parsed.data.templateName,
                  languageCode: parsed.data.languageCode,
                  approvalStatus: 'APPROVED',
                  isActive: true,
                  category: 'UTILITY',
                  purpose,
                },
                select: {
                  componentsJson: true,
                  parameterMappingJson: true,
                  updatedAt: true,
                },
              });
              if (
                !approved ||
                approved.updatedAt > message.createdAt ||
                !businessMeetingTemplateMappings(
                  approved.componentsJson,
                  approved.parameterMappingJson,
                  purpose,
                )
              ) {
                failureCode = 'BUSINESS_TEMPLATE_UNAVAILABLE';
              }
            }
            if (failureCode) {
              await transaction.message.updateMany({
                where: {
                  clinicId: data.clinicId,
                  id: message.id,
                  status: 'QUEUED',
                  outboundSendState: 'NOT_STARTED',
                },
                data: {
                  status: 'FAILED',
                  outboundSendState: 'REJECTED',
                  failureCode,
                },
              });
              return { count: 0 };
            }
          }
        }
        if (
          message.senderType === 'USER' &&
          parsed.success &&
          parsed.data.type === 'TEMPLATE'
        ) {
          await transaction.$queryRaw`SELECT id FROM clinics WHERE id = ${data.clinicId}::uuid FOR SHARE`;
          const clinic = await transaction.clinic.findUnique({
            where: { id: data.clinicId },
            select: { portfolioActivatedAt: true, businessWorkspace: true },
          });
          if (clinic?.portfolioActivatedAt || clinic?.businessWorkspace) {
            const conversation = await transaction.conversation.findFirst({
              where: { clinicId: data.clinicId, id: message.conversationId },
              select: {
                lastInboundAt: true,
                mode: true,
                patient: { select: { whatsappE164: true } },
              },
            });
            const openInquiry =
              conversation?.lastInboundAt &&
              conversation.mode === 'HUMAN' &&
              customerServiceWindowClosed(
                conversation.lastInboundAt,
                new Date(),
              ) &&
              (await transaction.portfolioInquiry.findFirst({
                where: {
                  clinicId: data.clinicId,
                  customerPhone: conversation.patient.whatsappE164,
                  status: { in: ['NEW', 'FOLLOW_UP'] },
                },
                select: { id: true },
              }));
            if (!openInquiry) {
              await transaction.message.updateMany({
                where: {
                  clinicId: data.clinicId,
                  id: message.id,
                  status: 'QUEUED',
                  outboundSendState: 'NOT_STARTED',
                },
                data: {
                  status: 'FAILED',
                  outboundSendState: 'REJECTED',
                  failureCode: 'BUSINESS_INQUIRY_CHANGED',
                },
              });
              return { count: 0 };
            }
            const template = await transaction.messageTemplate.findFirst({
              where: {
                clinicId: data.clinicId,
                provider: 'META',
                category: 'UTILITY',
                approvalStatus: 'APPROVED',
                isActive: true,
                purpose: businessInquiryFollowUpPurpose,
                providerTemplateName: parsed.data.templateName,
                languageCode: parsed.data.languageCode,
                updatedAt: { lte: message.createdAt },
              },
              select: { componentsJson: true, parameterMappingJson: true },
            });
            if (
              !template ||
              !businessInquiryFollowUpPreview(
                template.componentsJson,
                template.parameterMappingJson,
              )
            ) {
              await transaction.message.updateMany({
                where: {
                  clinicId: data.clinicId,
                  id: message.id,
                  status: 'QUEUED',
                  outboundSendState: 'NOT_STARTED',
                },
                data: {
                  status: 'FAILED',
                  outboundSendState: 'REJECTED',
                  failureCode: 'BUSINESS_TEMPLATE_UNAVAILABLE',
                },
              });
              return { count: 0 };
            }
          }
        }
        return transaction.message.updateMany({
          data: {
            failureCode: null,
            failureMessage: null,
            outboundSendAttempts: { increment: 1 },
            outboundSendStartedAt: new Date(),
            outboundSendState: 'SENDING',
          },
          where: {
            clinicId: data.clinicId,
            id: message.id,
            outboundSendState: 'NOT_STARTED',
            providerMessageId: null,
            status: 'QUEUED',
          },
        });
      },
    );
    if (claimed.count === 0) {
      if ('waitingForActionReply' in claimed && claimed.waitingForActionReply)
        return;
      const current = await this.database.client.message.findFirst({
        where: { clinicId: data.clinicId, id: message.id },
      });
      if (current === null) {
        throw new UnrecoverableError('MESSAGE_NOT_FOUND');
      }
      if (
        current.providerMessageId !== null ||
        current.status === 'FAILED' ||
        current.outboundSendState === 'ACKNOWLEDGED'
      ) {
        return;
      }
      if (current.outboundSendState === 'UNCERTAIN') {
        throw new UnrecoverableError('OUTBOUND_DELIVERY_UNCERTAIN');
      }
      if (current.outboundSendState === 'SENDING') {
        const staleBefore = new Date(
          Date.now() -
            (this.providerConfig.requestTimeoutMs +
              OUTBOUND_WORKER_LOCK_DURATION_MS),
        );
        if (
          current.outboundSendStartedAt === null ||
          current.outboundSendStartedAt <= staleBefore
        ) {
          const resolution = await this.markUncertainIfUnresolved(
            data.clinicId,
            message.id,
            staleBefore,
          );
          if (resolution === 'RECONCILED') return;
          if (resolution === 'MARKED' || resolution === 'UNCERTAIN') {
            throw new UnrecoverableError('OUTBOUND_DELIVERY_UNCERTAIN');
          }
        }
        // BullMQ prevents one job ID from being active twice and renews its
        // lock while the owner is alive. A fresh SENDING row therefore belongs
        // to an active worker; retry instead of mutating or sending again.
        throw new Error('OUTBOUND_SEND_IN_PROGRESS');
      }
      throw new UnrecoverableError('OUTBOUND_SEND_STATE_INVALID');
    }
    // An experimental plan is never a delivery capability. Check the raw
    // persisted payload before the content schema can strip unknown keys.
    if (hasUnsendablePlanMarker(message.structuredPayloadJson)) {
      await this.fail(message.id, 'REHEARSAL_DELIVERY_FORBIDDEN');
      throw new UnrecoverableError('REHEARSAL_DELIVERY_FORBIDDEN');
    }
    const connection = await this.database.client.whatsAppConnection.findFirst({
      where: {
        clinicId: data.clinicId,
        connectionStatus: 'CONNECTED',
        id: data.whatsappConnectionId,
        phoneNumberId: message.conversation.whatsappPhoneNumberId,
        provider: 'META',
      },
    });
    const businessBot =
      message.senderType === 'BOT' &&
      (message.clinic.businessWorkspace ||
        message.clinic.portfolioActivatedAt !== null);
    if (connection === null) {
      const code = businessBot
        ? businessReplyManualRequired
        : 'WHATSAPP_CONNECTION_UNAVAILABLE';
      await this.fail(message.id, code);
      throw new UnrecoverableError(code);
    }
    if (!parsed.success) {
      await this.fail(message.id, 'MESSAGE_CONTENT_INVALID');
      throw new UnrecoverableError('MESSAGE_CONTENT_INVALID');
    }
    if (businessBot && parsed.data.type === 'TEXT') {
      const rawPayload = message.structuredPayloadJson;
      const directAuthorized =
        rawPayload !== null &&
        typeof rawPayload === 'object' &&
        !Array.isArray(rawPayload) &&
        rawPayload.portfolioDirectReplyAuthorized === true;
      if (
        !getPortfolioAiRequest(rawPayload) &&
        !directAuthorized &&
        !frozenReply
      ) {
        // A queued message from an older version must not bypass the
        // present dynamic-reply policy after a new release is deployed.
        await this.fail(message.id, 'BUSINESS_DYNAMIC_REPLY_REQUIRED');
        throw new UnrecoverableError('BUSINESS_DYNAMIC_REPLY_REQUIRED');
      }
      if (
        directAuthorized &&
        typeof rawPayload === 'object' &&
        !Array.isArray(rawPayload)
      ) {
        const assistant =
          await this.database.client.portfolioAssistant.findUnique({
            where: { clinicId: data.clinicId },
            select: {
              updatedAt: true,
              welcomeText: true,
              fallbackText: true,
              itemsJson: true,
            },
          });
        const published = z
          .array(businessAssistantItemSchema)
          .safeParse(assistant?.itemsJson);
        const directIsHandoff =
          typeof rawPayload.portfolioOwnerHandoffSource === 'string' &&
          message.conversation.mode === 'HUMAN' &&
          message.conversation.handoffRequestedAt != null &&
          message.conversation.takenOverAt === null &&
          rawPayload.portfolioOwnerHandoffRevision ===
            message.conversation.automationRevision;
        // Explicit source/revision stamps are required for every directly
        // authorized text, including greetings and owner-authored FAQs.
        // Old queued messages with no stamps are rejected rather than sent
        // against settings the owner may already have changed.
        const fresh =
          isPortfolioDirectReplyRevisionCurrent(
            {
              configUpdatedAt: rawPayload.portfolioDirectReplyConfigUpdatedAt,
              businessName: rawPayload.portfolioDirectReplyBusinessName,
              conversationRevision:
                rawPayload.portfolioDirectReplyConversationRevision,
            },
            {
              configUpdatedAt: assistant?.updatedAt.toISOString() ?? null,
              businessName: message.clinic.name,
              conversationRevision: message.conversation.automationRevision,
              mode: message.conversation.mode,
              validOwnerHandoff: directIsHandoff,
            },
          ) &&
          canSendDirectPortfolioBotText({
            verifiedGreeting: rawPayload.portfolioDirectReplyGreeting === true,
            verifiedOwnerHandoff: directIsHandoff,
            handoffReason: message.conversation.handoffReason,
            text: parsed.data.text,
            introductionText: assistantIntroduction(message.clinic.name),
            welcomeText: assistantWelcome(message.clinic.name),
            ownerWelcomeText: assistant?.welcomeText,
            ownerFallbackText: assistant?.fallbackText,
            publishedAnswers: published.success ? published.data : [],
          });
        if (!fresh) {
          await this.fail(message.id, 'BUSINESS_DIRECT_REPLY_STALE');
          throw new UnrecoverableError('BUSINESS_DIRECT_REPLY_STALE');
        }
      }
    }
    // A direct handoff acknowledgement must still refer to the latest
    // customer message. Do not send an old auto-reply after a newer turn,
    // manual staff takeover, or a BOT resume. Unlike verified AI, this reply
    // is permitted in HUMAN mode only because that handoff is already saved.
    const rawHandoff = message.structuredPayloadJson;
    let verifiedDirectHandoff = false;
    if (
      businessBot &&
      rawHandoff &&
      typeof rawHandoff === 'object' &&
      !Array.isArray(rawHandoff) &&
      typeof rawHandoff.portfolioOwnerHandoffSource === 'string'
    ) {
      const authorizedHandoff = await this.database.client.$transaction(
        async (tx) => {
          await tx.$queryRaw`SELECT id FROM clinics WHERE id = ${data.clinicId}::uuid FOR SHARE`;
          await tx.$queryRaw`SELECT id FROM conversations WHERE clinic_id = ${data.clinicId}::uuid AND id = ${message.conversationId}::uuid FOR UPDATE`;
          const handoff = await tx.conversation.findFirst({
            where: { clinicId: data.clinicId, id: message.conversationId },
            select: {
              mode: true,
              handoffReason: true,
              handoffRequestedAt: true,
              takenOverAt: true,
              automationRevision: true,
            },
          });
          const latestInbound = await latestPortfolioInbound(
            tx,
            data.clinicId,
            message.conversationId,
          );
          return !(
            handoff?.mode !== 'HUMAN' ||
            !handoff.handoffRequestedAt ||
            handoff.takenOverAt != null ||
            ![
              'OWNER_REQUESTED',
              'AI_FALLBACK',
              'BOOKING_CHANGE_HELP',
              'INQUIRY_SUBMITTED',
            ].includes(handoff.handoffReason ?? '') ||
            handoff.automationRevision !==
              rawHandoff.portfolioOwnerHandoffRevision ||
            !latestInbound?.verified ||
            latestInbound.providerMessageId !==
              rawHandoff.portfolioOwnerHandoffSource
          );
        },
      );
      if (!authorizedHandoff) {
        await this.fail(message.id, 'BUSINESS_HANDOFF_REPLY_SUPERSEDED');
        return;
      }
      verifiedDirectHandoff = true;
    }
    let accessToken: string;
    try {
      accessToken = this.credentialCipher.decrypt(
        connection.accessTokenCiphertext,
        connection.tokenKeyVersion,
      );
    } catch {
      await this.fail(message.id, 'PROVIDER_CREDENTIAL_UNAVAILABLE');
      throw new UnrecoverableError('PROVIDER_CREDENTIAL_UNAVAILABLE');
    }
    const providerConnection = {
      accessToken,
      phoneNumberId: connection.phoneNumberId,
    };
    const recipient = await this.database.client.conversation.findFirst({
      where: { clinicId: data.clinicId, id: message.conversationId },
      select: {
        lastInboundAt: true,
        patient: { select: { deletedAt: true, whatsappE164: true } },
      },
    });
    if (recipient?.patient.deletedAt !== null) {
      await this.fail(message.id, 'PATIENT_DELETED');
      throw new UnrecoverableError('PATIENT_DELETED');
    }
    try {
      this.messagingPolicy.assertCanSend(parsed.data, recipient.lastInboundAt);
    } catch {
      await this.fail(message.id, 'MESSAGING_WINDOW_CLOSED');
      throw new UnrecoverableError('MESSAGING_WINDOW_CLOSED');
    }
    let content = parsed.data;
    const aiRequest = getPortfolioAiRequest(message.structuredPayloadJson);
    let handedOff = false;
    if (
      content.type === 'TEXT' &&
      message.senderType === 'BOT' &&
      aiRequest &&
      !frozenReply
    ) {
      if (!this.portfolioAi) {
        await this.fail(
          message.id,
          portfolioAiFailure('configuration_unavailable').code,
        );
        return;
      }
      let prepared;
      try {
        prepared = await this.portfolioAi.prepare({
          clinicId: data.clinicId,
          conversationId: message.conversationId,
          messageId: message.id,
          source: aiRequest.portfolioAiSource,
          revision: aiRequest.portfolioAiRevision,
          fallback: content,
          ...(aiRequest.portfolioAiSideQuestion ? { sideQuestion: true } : {}),
          ...(aiRequest.portfolioAiWorkflow ? { workflow: true } : {}),
          ...(aiRequest.portfolioWorkflowRecovery
            ? { recoverWorkflow: true }
            : {}),
        });
      } catch (error) {
        // The Meta send has not started. A database failure here can safely retry.
        await this.resetUnsentClaim(
          data.clinicId,
          message.id,
          message.outboundSendAttempts + 1,
        );
        throw error;
      }
      if (prepared === null) {
        await this.fail(message.id, 'BUSINESS_AI_REPLY_SUPERSEDED');
        return;
      }
      handedOff = prepared.handedOff;
      if (handedOff) {
        this.liveEvents.publish(
          data.clinicId,
          'CONVERSATION_UPDATED',
          message.conversationId,
        );
      }
      if (prepared.content === null) {
        // Unanswered business questions remain visible in Inbox.
        await this.fail(
          message.id,
          portfolioAiFailure(
            prepared.failureReason ?? 'configuration_unavailable',
          ).code,
        );
        return;
      }
      content = prepared.content;
      try {
        this.messagingPolicy.assertCanSend(content, recipient.lastInboundAt);
      } catch {
        await this.fail(message.id, 'MESSAGING_WINDOW_CLOSED');
        throw new UnrecoverableError('MESSAGING_WINDOW_CLOSED');
      }
    }
    // Preparation can outlive the original claim. A recovery scan or receipt
    // may have revoked/resolved it while a model was running. Renew only this
    // exact attempt immediately before crossing the external send boundary.
    // After this update, an already-started provider call cannot be recalled.
    const dispatchUpdate = {
      data: { outboundSendStartedAt: new Date() },
      where: {
        clinicId: data.clinicId,
        id: message.id,
        status: 'QUEUED',
        outboundSendState: 'SENDING',
        outboundSendAttempts: message.outboundSendAttempts + 1,
        providerMessageId: null,
        ...(message.senderType === 'BOT'
          ? {
              conversation: {
                ...(businessBot &&
                message.conversation.mode === 'HUMAN' &&
                (verifiedDirectHandoff || frozenReply)
                  ? {
                      mode: 'HUMAN' as const,
                      takenOverAt: null,
                      handoffRequestedAt: { not: null },
                      handoffReason: message.conversation.handoffReason,
                    }
                  : { mode: 'BOT' as const }),
                automationRevision: message.conversation.automationRevision,
                patient: { deletedAt: null },
                clinic: { status: 'ACTIVE', deletedAt: null },
              },
            }
          : {}),
      },
    } satisfies Prisma.MessageUpdateManyArgs;
    const dispatchClaim = await (
      frozenReply
        ? this.database.client.$transaction(async (tx) => {
            if (
              content.type !== 'TEXT' ||
              !(await this.frozenReplies.validateInTransaction(
                tx,
                data.clinicId,
                message.id,
                content.text,
              ))
            )
              return { count: 0 };
            if (await hasCompetingMeetingNotice(tx, data.clinicId, message.id))
              return { count: 0, competingMeetingNotice: true };
            return tx.message.updateMany(dispatchUpdate);
          })
        : this.database.client.message.updateMany(dispatchUpdate)
    ).catch(async (error: unknown) => {
      // Even an unknown transaction acknowledgement here precedes all
      // provider I/O, so only this attempt can safely return to the queue.
      await this.resetUnsentClaim(
        data.clinicId,
        message.id,
        message.outboundSendAttempts + 1,
      );
      throw error;
    });
    if (dispatchClaim.count !== 1) {
      // If owner control changed, suppress only this still-unstarted attempt.
      // A receipt, uncertain outcome or newer attempt must remain untouched.
      if (message.senderType === 'BOT') {
        await this.fail(
          message.id,
          'competingMeetingNotice' in dispatchClaim
            ? 'ACTION_NOTIFICATION_ALREADY_DISPATCHED'
            : 'BUSINESS_AI_REPLY_SUPERSEDED',
          'SENDING',
          message.outboundSendAttempts + 1,
        );
      }
      this.logger.warn({
        event: 'OUTBOUND_SEND_CLAIM_LOST',
        clinicId: data.clinicId,
        messageId: message.id,
      });
      return;
    }
    const toE164 = recipient.patient.whatsappE164;
    try {
      const result: SendResult =
        content.type === 'APPOINTMENT_CONFIRMATION'
          ? await this.sendAppointmentConfirmation(
              data.clinicId,
              message.id,
              content,
              providerConnection,
              toE164,
            )
          : content.type === 'TEXT'
            ? await this.provider.sendText({
                clientCorrelationId: message.id,
                connection: providerConnection,
                ...(content.previewUrl === undefined
                  ? {}
                  : { previewUrl: content.previewUrl }),
                ...(content.replyToProviderMessageId === undefined
                  ? {}
                  : {
                      replyToProviderMessageId:
                        content.replyToProviderMessageId,
                    }),
                text: content.text,
                toE164,
              })
            : content.type === 'INTERACTIVE'
              ? await this.provider.sendInteractive({
                  action: this.providerAction(content.action),
                  body: content.body,
                  clientCorrelationId: message.id,
                  connection: providerConnection,
                  ...(content.footer === undefined
                    ? {}
                    : { footer: content.footer }),
                  ...(content.header === undefined
                    ? {}
                    : { header: content.header }),
                  ...(content.replyToProviderMessageId === undefined
                    ? {}
                    : {
                        replyToProviderMessageId:
                          content.replyToProviderMessageId,
                      }),
                  toE164,
                })
              : content.type === 'AUTHENTICATION_TEMPLATE'
                ? await this.provider.sendAuthenticationTemplate({
                    clientCorrelationId: message.id,
                    code: this.credentialCipher.decrypt(
                      content.encryptedCode,
                      content.keyVersion,
                    ),
                    connection: providerConnection,
                    languageCode: content.languageCode,
                    templateName: content.templateName,
                    toE164,
                  })
                : await this.provider.sendTemplate({
                    clientCorrelationId: message.id,
                    ...(content.components === undefined
                      ? {}
                      : {
                          components: content.components.map(
                            (component) =>
                              ({
                                ...(component.index === undefined
                                  ? {}
                                  : { index: component.index }),
                                parameters: component.parameters,
                                ...(component.subType === undefined
                                  ? {}
                                  : { subType: component.subType }),
                                type: component.type,
                              }) satisfies TemplateComponent,
                          ),
                        }),
                    connection: providerConnection,
                    languageCode: content.languageCode,
                    ...(content.replyToProviderMessageId === undefined
                      ? {}
                      : {
                          replyToProviderMessageId:
                            content.replyToProviderMessageId,
                        }),
                    templateName: content.templateName,
                    toE164,
                  });
      const sentAt = new Date();
      await this.database.client.$transaction(async (transaction) => {
        await transaction.message.update({
          data: {
            providerMessageId: result.providerMessageId,
            providerPayloadJson:
              result.recipientId === undefined
                ? {}
                : { recipientId: result.recipientId },
            outboundSendState: 'ACKNOWLEDGED',
            ...(aiRequest ? { structuredPayloadJson: content } : {}),
          },
          where: { id: message.id },
        });
        await transaction.message.updateMany({
          data: {
            failureCode: null,
            failureMessage: null,
            status: 'SENT',
          },
          where: { id: message.id, status: 'QUEUED' },
        });
        const acknowledged = await transaction.message.findUniqueOrThrow({
          where: { id: message.id },
        });
        await reconcileTurnDelivery(
          transaction,
          data.clinicId,
          message.id,
          acknowledged.status,
        );
        await transaction.conversation.update({
          data: { lastMessageAt: sentAt, lastOutboundAt: sentAt },
          where: { id: message.conversationId },
        });
        await transaction.reminderRecord.updateMany({
          data: {
            lastError: null,
            providerMessageId: result.providerMessageId,
            status: 'SENT',
          },
          where: { messageId: message.id, status: 'SCHEDULED' },
        });
        await activateReplacementGrantForMessage(transaction, message.id);
        await transaction.appointmentNotification.updateMany({
          data: { lastError: null, status: 'SENT' },
          where: { messageId: message.id },
        });
        await transaction.whatsAppConnection.update({
          data: {
            lastErrorAt: null,
            lastErrorCode: null,
            lastSuccessfulOutboundAt: sentAt,
          },
          where: { id: connection.id },
        });
      });
      this.liveEvents.publish(
        message.clinicId,
        'MESSAGE_STATUS_UPDATED',
        message.conversationId,
      );
    } catch (error: unknown) {
      const providerError =
        error instanceof MessagingProviderError ? error : undefined;
      const code = providerError?.code ?? 'PROVIDER_TRANSIENT_FAILURE';
      if (providerError?.details.sendOutcome !== 'KNOWN_REJECTED') {
        const resolution = await this.markUncertainIfUnresolved(
          data.clinicId,
          message.id,
        );
        if (resolution === 'RECONCILED') return;
        if (resolution === 'UNCHANGED') {
          throw new UnrecoverableError('OUTBOUND_SEND_STATE_INVALID');
        }
        throw new UnrecoverableError('OUTBOUND_DELIVERY_UNCERTAIN');
      }
      // A failed acknowledgement after handoff needs a human reply. Replaying it
      // in a paused conversation could deliver a stale automation message.
      const manualRequired =
        handedOff || (businessBot && code === 'PROVIDER_AUTHENTICATION_FAILED');
      const retryable = providerError.retryable && !manualRequired;
      const rejected = await this.database.client.$transaction(async (tx) => {
        const updated = await tx.message.updateMany({
          data: {
            failureCode: manualRequired ? businessReplyManualRequired : code,
            failureMessage: manualRequired
              ? businessReplyManualRequiredText
              : this.failureMessage(providerError),
            ...(!retryable ? { status: 'FAILED' } : {}),
            outboundSendState: !retryable ? 'REJECTED' : 'NOT_STARTED',
          },
          where: {
            clinicId: data.clinicId,
            id: message.id,
            status: 'QUEUED',
            outboundSendState: 'SENDING',
            providerMessageId: null,
            outboundSendAttempts: message.outboundSendAttempts + 1,
          },
        });
        if (updated.count && !retryable)
          await reconcileTurnDelivery(tx, data.clinicId, message.id, 'FAILED');
        return updated;
      });
      // A concurrent authenticated receipt owns the final outcome.
      if (!rejected.count) return;
      if (!retryable) {
        await this.database.client.reminderRecord.updateMany({
          data: { lastError: code, status: 'FAILED' },
          where: { messageId: message.id, status: 'SCHEDULED' },
        });
        await this.database.client.appointmentNotification.updateMany({
          data: { lastError: code, status: 'FAILED' },
          where: { messageId: message.id },
        });
      }
      await this.database.client.whatsAppConnection.updateMany({
        data: {
          ...(code === 'PROVIDER_AUTHENTICATION_FAILED'
            ? {
                connectionStatus: 'ERROR',
                credentialsStatus:
                  connection.credentialsStatus === 'VALIDATED'
                    ? 'REVOKED'
                    : 'INVALID',
              }
            : {}),
          lastErrorAt: new Date(),
          lastErrorCode: code,
        },
        where: {
          id: connection.id,
          clinicId: data.clinicId,
          accessTokenCiphertext: connection.accessTokenCiphertext,
        },
      });
      this.liveEvents.publish(
        message.clinicId,
        'MESSAGE_STATUS_UPDATED',
        message.conversationId,
      );
      if (!retryable) {
        throw new UnrecoverableError(
          manualRequired ? businessReplyManualRequired : code,
        );
      }
      throw error;
    }
  }

  private failureMessage(error: MessagingProviderError | undefined): string {
    if (error === undefined) {
      return 'WhatsApp could not send this message because of a temporary connection problem.';
    }
    const providerMessage = error.details.providerMessage;
    if (providerMessage !== undefined) {
      return `Meta rejected this message: ${providerMessage}`;
    }
    if (error.code === 'PROVIDER_AUTHENTICATION_FAILED') {
      return 'The WhatsApp access token is expired or invalid. Reconnect WhatsApp in Settings.';
    }
    if (error.code === 'PROVIDER_REQUEST_INVALID') {
      return 'Meta rejected this message. For a Meta test number, confirm the contact is an allowed test recipient and generate a fresh temporary token.';
    }
    if (error.code === 'PROVIDER_RATE_LIMITED') {
      return 'Meta is temporarily limiting messages. The system will retry automatically.';
    }
    return 'WhatsApp could not send this message because Meta is temporarily unavailable.';
  }

  private async resetUnsentClaim(
    clinicId: string,
    messageId: string,
    attempt: number,
  ): Promise<void> {
    await this.database.client.message.updateMany({
      where: {
        clinicId,
        id: messageId,
        status: 'QUEUED',
        outboundSendState: 'SENDING',
        outboundSendAttempts: attempt,
        providerMessageId: null,
      },
      data: { outboundSendState: 'NOT_STARTED', outboundSendStartedAt: null },
    });
  }

  async reconcileStrandedSends(): Promise<void> {
    const staleBefore = new Date(
      Date.now() -
        (this.providerConfig.requestTimeoutMs +
          OUTBOUND_WORKER_LOCK_DURATION_MS),
    );
    const stranded = await this.database.client.message.findMany({
      where: {
        direction: 'OUTBOUND',
        status: 'QUEUED',
        outboundSendState: 'SENDING',
        providerMessageId: null,
        OR: [
          { outboundSendStartedAt: null },
          { outboundSendStartedAt: { lte: staleBefore } },
        ],
      },
      select: { clinicId: true, id: true },
      orderBy: [{ outboundSendStartedAt: 'asc' }, { id: 'asc' }],
      take: 500,
    });
    for (const message of stranded) {
      // Conditional update preserves a receipt or renewed claim racing the
      // scan. No channel credential, queue record or model is needed here.
      const outcome = await this.markUncertainIfUnresolved(
        message.clinicId,
        message.id,
        staleBefore,
      );
      if (outcome === 'MARKED') {
        this.logger.warn({
          event: 'OUTBOUND_STRANDED_SEND_UNCERTAIN',
          clinicId: message.clinicId,
          messageId: message.id,
        });
      }
    }
  }

  async markRetryExhausted(data: OutboundMessageJobData): Promise<void> {
    const message = await this.database.client.message.findFirst({
      where: {
        clinicId: data.clinicId,
        direction: 'OUTBOUND',
        id: data.messageId,
        status: 'QUEUED',
        outboundSendState: 'NOT_STARTED',
      },
    });
    if (message === null) return;

    const failureCode = 'OUTBOUND_RETRY_EXHAUSTED';
    const exhausted = await this.database.client.$transaction(
      async (transaction) => {
        const updated = await transaction.message.updateMany({
          data: {
            failureCode,
            failureMessage:
              'The provider could not send this message after all retry attempts.',
            outboundSendState: 'REJECTED',
            status: 'FAILED',
          },
          where: {
            clinicId: data.clinicId,
            id: message.id,
            status: 'QUEUED',
            outboundSendState: 'NOT_STARTED',
            providerMessageId: null,
          },
        });
        if (updated.count === 0) return false;
        await transaction.reminderRecord.updateMany({
          data: { lastError: failureCode, status: 'FAILED' },
          where: { messageId: message.id, status: 'SCHEDULED' },
        });
        await transaction.appointmentNotification.updateMany({
          data: { lastError: failureCode, status: 'FAILED' },
          where: { messageId: message.id },
        });
        await transaction.whatsAppConnection.updateMany({
          data: { lastErrorAt: new Date(), lastErrorCode: failureCode },
          where: { clinicId: data.clinicId, id: data.whatsappConnectionId },
        });
        await reconcileTurnDelivery(
          transaction,
          data.clinicId,
          message.id,
          'FAILED',
        );
        return true;
      },
    );
    if (!exhausted) return;
    this.liveEvents.publish(
      message.clinicId,
      'MESSAGE_STATUS_UPDATED',
      message.conversationId,
    );
  }

  private async fail(
    messageId: string,
    code: string,
    expectedState: 'NOT_STARTED' | 'SENDING' = 'SENDING',
    expectedAttempt?: number,
  ): Promise<void> {
    const message = await this.database.client.$transaction(
      async (transaction) => {
        const updated = await transaction.message.updateMany({
          data: {
            failureCode: code,
            failureMessage:
              portfolioAiFailureMessage(code) ??
              (code === 'BUSINESS_AI_REPLY_SUPERSEDED'
                ? 'The conversation or published answers changed before this AI reply could be sent.'
                : code === businessReplyManualRequired
                  ? businessReplyManualRequiredText
                  : 'The outbound message cannot be sent.'),
            status: 'FAILED',
            outboundSendState: 'REJECTED',
          },
          where: {
            id: messageId,
            status: 'QUEUED',
            outboundSendState: expectedState,
            providerMessageId: null,
            ...(expectedAttempt === undefined
              ? {}
              : { outboundSendAttempts: expectedAttempt }),
          },
        });
        if (updated.count === 0) return null;
        await transaction.reminderRecord.updateMany({
          data: { lastError: code, status: 'FAILED' },
          where: { messageId, status: 'SCHEDULED' },
        });
        await transaction.appointmentNotification.updateMany({
          data: { lastError: code, status: 'FAILED' },
          where: { messageId },
        });
        const scoped = await transaction.message.findUniqueOrThrow({
          where: { id: messageId },
          select: { clinicId: true, conversationId: true },
        });
        await reconcileTurnDelivery(
          transaction,
          scoped.clinicId,
          messageId,
          'FAILED',
        );
        return scoped;
      },
    );
    if (message === null) return;
    this.logger.warn({
      event: 'OUTBOUND_MESSAGE_TERMINAL_FAILURE',
      clinicId: message.clinicId,
      conversationId: message.conversationId,
      messageId,
      code,
    });
    this.liveEvents.publish(
      message.clinicId,
      'MESSAGE_STATUS_UPDATED',
      message.conversationId,
    );
  }

  private async sendAppointmentConfirmation(
    clinicId: string,
    messageId: string,
    content: Extract<
      OutboundMessageContent,
      { type: 'APPOINTMENT_CONFIRMATION' }
    >,
    connection: ProviderConnection,
    toE164: string,
  ): Promise<SendResult> {
    const notification =
      await this.database.client.appointmentNotification.findFirst({
        include: {
          appointment: {
            include: {
              clinic: { select: { name: true } },
              doctor: { select: { name: true } },
              patient: { select: { name: true } },
              tokenQueueEntry: { include: { queueSession: true } },
            },
          },
        },
        where: {
          clinicId,
          id: content.notificationId,
          messageId,
          purpose: 'APPOINTMENT_CONFIRMATION',
        },
      });
    if (notification === null) {
      throw new UnrecoverableError('APPOINTMENT_NOTIFICATION_NOT_FOUND');
    }
    const portalToken = this.credentialCipher.decrypt(
      notification.portalTokenCiphertext,
      notification.portalTokenKeyVersion,
    );
    const base =
      this.config.get<string>('PATIENT_PORTAL_BASE_URL') ??
      this.config.get<string>('ADMIN_BASE_URL') ??
      'http://localhost:3000';
    const portalUrl = new URL('/a', base);
    portalUrl.hash = `p=${portalToken}`;
    const appointment = notification.appointment;
    const localStart = DateTime.fromJSDate(appointment.startAt, {
      zone: appointment.timezone,
    });
    const localEnd = DateTime.fromJSDate(appointment.endAt, {
      zone: appointment.timezone,
    });
    const queueSession = appointment.tokenQueueEntry?.queueSession;
    const queueLocalStart =
      queueSession === undefined
        ? null
        : DateTime.fromJSDate(queueSession.startsAt, {
            zone: queueSession.timezone,
          });
    const queueRange =
      queueSession === undefined
        ? ''
        : `${DateTime.fromJSDate(queueSession.startsAt, { zone: queueSession.timezone }).toFormat('HH:mm')}–${DateTime.fromJSDate(queueSession.endsAt, { zone: queueSession.timezone }).toFormat('HH:mm')}`;
    const tokenNumber = appointment.tokenQueueEntry?.tokenNumber;
    if (content.deliveryMode === 'TEXT') {
      const when =
        appointment.bookingMode === 'TOKEN_QUEUE' && queueSession !== undefined
          ? `${queueLocalStart?.toFormat('ccc, dd LLL yyyy') ?? ''} · Session ${queueRange}\nYour token: #${String(tokenNumber)}`
          : `${localStart.toFormat('ccc, dd LLL yyyy')} · ${localStart.toFormat('hh:mm a')}–${localEnd.toFormat('hh:mm a')}`;
      return this.provider.sendText({
        clientCorrelationId: messageId,
        connection,
        previewUrl: false,
        text: `Appointment confirmed\n\n${appointment.clinic.name}\n${appointment.doctor.name}\n${when}\nReference: ${appointment.bookingReference}\n\nView or manage your appointment:\n${portalUrl.toString()}`,
        toE164,
      });
    }
    const patientName = appointment.patient.name?.trim();
    const values = {
      APPOINTMENT_LOCAL_DATETIME:
        appointment.bookingMode === 'TOKEN_QUEUE'
          ? `${queueLocalStart?.toFormat('ccc, LLL d') ?? ''} · ${queueRange}`
          : localStart.toFormat("ccc, LLL d 'at' h:mm a"),
      BOOKING_REFERENCE: appointment.bookingReference,
      CLINIC_NAME: appointment.clinic.name,
      DOCTOR_NAME: appointment.doctor.name,
      PATIENT_NAME:
        patientName === undefined || patientName === ''
          ? 'Patient'
          : patientName,
      PORTAL_URL: portalUrl.toString(),
      QUEUE_SESSION_LOCAL_RANGE: queueRange || 'Fixed appointment time',
      TOKEN_NUMBER:
        tokenNumber === undefined ? 'Not applicable' : String(tokenNumber),
    } satisfies Record<(typeof content.parameterMappings)[number], string>;
    return this.provider.sendTemplate({
      clientCorrelationId: messageId,
      ...(content.parameterMappings.length === 0
        ? {}
        : {
            components: [
              {
                parameters: content.parameterMappings.map((source) => ({
                  text: values[source],
                  type: 'TEXT' as const,
                })),
                type: 'BODY',
              },
            ],
          }),
      connection,
      languageCode: content.languageCode,
      templateName: content.templateName,
      toE164,
    });
  }

  private async markUncertainIfUnresolved(
    clinicId: string,
    messageId: string,
    staleBefore?: Date,
  ): Promise<'MARKED' | 'RECONCILED' | 'UNCERTAIN' | 'UNCHANGED'> {
    const marked = await this.database.client.message.updateMany({
      data: {
        failureCode: 'OUTBOUND_DELIVERY_UNCERTAIN',
        failureMessage:
          'Meta may have accepted this message. Automatic resend is paused until a provider status callback reconciles it.',
        outboundSendState: 'UNCERTAIN',
      },
      where: {
        clinicId,
        id: messageId,
        outboundSendState: 'SENDING',
        providerMessageId: null,
        ...(staleBefore === undefined
          ? {}
          : {
              OR: [
                { outboundSendStartedAt: null },
                { outboundSendStartedAt: { lte: staleBefore } },
              ],
            }),
      },
    });
    if (marked.count === 1) {
      const message = await this.database.client.message.findFirstOrThrow({
        select: { clinicId: true, conversationId: true },
        where: { clinicId, id: messageId },
      });
      this.liveEvents.publish(
        message.clinicId,
        'MESSAGE_STATUS_UPDATED',
        message.conversationId,
      );
      return 'MARKED';
    }

    const current = await this.database.client.message.findFirst({
      select: { outboundSendState: true, providerMessageId: true },
      where: { clinicId, id: messageId },
    });
    if (
      current?.providerMessageId !== null &&
      current?.providerMessageId !== undefined
    ) {
      return 'RECONCILED';
    }
    if (current?.outboundSendState === 'ACKNOWLEDGED') return 'RECONCILED';
    if (current?.outboundSendState === 'UNCERTAIN') return 'UNCERTAIN';
    return 'UNCHANGED';
  }

  private providerAction(
    action: Extract<OutboundMessageContent, { type: 'INTERACTIVE' }>['action'],
  ): InteractiveAction {
    return providerInteractiveAction(action);
  }
}
import { latestPortfolioInbound } from './portfolio-latest-inbound.js';
