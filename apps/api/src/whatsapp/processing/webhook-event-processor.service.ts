import { reconcileTurnDelivery } from '../../portfolio/turns/turn-delivery-reconciliation.js';
import { Inject, Injectable, Logger, Optional } from '@nestjs/common';
import {
  PortfolioTurnPlannerService,
  isStaleContextualTurnPlan,
  type ContextualTurnPlan,
} from '../../portfolio/portfolio-turn-planner.service.js';
import { latestPortfolioInbound } from '../outbound/portfolio-latest-inbound.js';
import { findOutboundReceiptMessage } from './outbound-receipt-correlation.js';
import { PortfolioTurnGroupingService } from '../../portfolio/turns/portfolio-turn-grouping.service.js';
import { DurableTurnStore } from '../../portfolio/turns/durable-turn-store.js';
import { PORTFOLIO_TURN_GROUP_POLICY } from '../../portfolio/turns/grouping-policy.js';
import { TurnGroupInputError } from '../../portfolio/turns/grouping-policy.js';
import {
  customerServiceWindowClosed,
  nextDeliveryStatus,
  inboundMessageType,
  inboundInboxText,
} from '@clinic/whatsapp';

import { Prisma } from '@clinic/database';

import { ConversationAutomationService } from '../../automation/conversation-automation.service.js';
import { DatabaseService } from '../../database/database.service.js';
import { withTenantTransaction } from '../../database/tenant-transaction-context.js';
import { EntitlementService } from '../../entitlements/entitlement.service.js';
import { restorePriorGrantForFailedMessage } from '../../patient-portal/appointment-link-rotation.js';
import {
  CONVERSATION_LIVE_EVENT_BUS,
  type ConversationLiveEventBus,
} from '../../live-events/conversation-live-events.service.js';
import type { OutboundMessageJobData } from '../outbound/outbound-message-queue.js';
import { OutboundMessageService } from '../outbound/outbound-message.service.js';
import type { OutboundMessageContent } from '../outbound/outbound-message.types.js';
import type {
  ProviderEvent,
  ProviderInboundContent,
} from '../provider/messaging-provider.js';
import { parseStoredProviderEvent } from '../provider/provider-event.js';
import type { WebhookJobData } from '../webhooks/webhook-queue.js';
import {
  READ_RECEIPT_QUEUE,
  type ReadReceiptQueue,
} from '../read-receipts/read-receipt-queue.js';

class WebhookProcessingError extends Error {
  constructor(readonly code: string) {
    super(code);
    this.name = 'WebhookProcessingError';
  }
}

interface InboundPersistenceResult {
  ignored: boolean;
  response?: OutboundMessageContent;
  portfolioAiSource?: string;
  portfolioAiSideQuestion?: boolean;
  portfolioAiWorkflow?: boolean;
  portfolioWorkflowRecovery?: boolean;
  portfolioGreeting?: boolean;
  portfolioOwnerHandoffSource?: string;
}

@Injectable()
export class WebhookEventProcessor {
  private readonly logger = new Logger(WebhookEventProcessor.name);
  constructor(
    private readonly database: DatabaseService,
    private readonly automation: ConversationAutomationService,
    private readonly entitlements: EntitlementService,
    private readonly outbound: OutboundMessageService,
    @Inject(CONVERSATION_LIVE_EVENT_BUS)
    private readonly liveEvents: ConversationLiveEventBus,
    @Inject(READ_RECEIPT_QUEUE)
    private readonly readReceipts: ReadReceiptQueue,
    @Optional() private readonly turnPlanner?: PortfolioTurnPlannerService,
    @Optional() private readonly turnGrouping?: PortfolioTurnGroupingService,
  ) {}

  async markRetryExhausted(data: WebhookJobData): Promise<void> {
    // Preserve a completed/ignored event and the more specific persisted failure.
    await this.database.client.webhookEvent.updateMany({
      where: {
        clinicId: data.clinicId,
        id: data.webhookEventId,
        whatsappConnectionId: data.whatsappConnectionId,
        processingStatus: 'RECEIVED',
      },
      data: {
        processingStatus: 'FAILED',
        error: 'WEBHOOK_RETRY_EXHAUSTED',
        retryCount: { increment: 1 },
      },
    });
  }

  async process(data: WebhookJobData): Promise<void> {
    const webhookEvent = await this.database.client.webhookEvent.findFirst({
      where: {
        clinicId: data.clinicId,
        id: data.webhookEventId,
        whatsappConnectionId: data.whatsappConnectionId,
      },
    });
    if (webhookEvent === null) {
      throw new WebhookProcessingError('WEBHOOK_EVENT_NOT_FOUND');
    }
    if (
      webhookEvent.processingStatus === 'PROCESSED' ||
      webhookEvent.processingStatus === 'IGNORED'
    ) {
      return;
    }
    const automationAllowed = await this.entitlements.hasActiveFeatures(
      data.clinicId,
      ['whatsapp', 'automation'],
    );
    // AI planning runs outside the webhook DB transaction and all row locks.
    // Plan failure is non-fatal: the existing verified workflow stays usable.
    let turnPlan: ContextualTurnPlan | null = null;
    const routingPin =
      await this.database.client.portfolioAutomationRuntime.findUnique({
        where: { clinicId: data.clinicId },
        select: { engineVersion: true },
      });
    if (
      routingPin?.engineVersion !== 2 &&
      automationAllowed &&
      this.turnPlanner
    ) {
      try {
        const event = parseStoredProviderEvent(webhookEvent.payloadJson);
        if (
          event.type === 'INBOUND_MESSAGE' &&
          event.content.type === 'TEXT' &&
          !customerServiceWindowClosed(new Date(event.occurredAt), new Date())
        ) {
          const connection =
            await this.database.client.whatsAppConnection.findFirst({
              where: {
                clinicId: data.clinicId,
                id: data.whatsappConnectionId,
                connectionStatus: 'CONNECTED',
                provider: 'META',
              },
              select: { phoneNumberId: true },
            });
          if (connection?.phoneNumberId !== event.phoneNumberId) {
            throw new WebhookProcessingError('WEBHOOK_CONNECTION_MISMATCH');
          }
          turnPlan = await this.turnPlanner.prepare({
            clinicId: data.clinicId,
            phoneNumberId: event.phoneNumberId,
            fromE164: event.fromE164,
            sourceMessageId: event.providerEventId,
            message: event.content.text,
            occurredAt: event.occurredAt,
          });
        }
      } catch {
        this.logger.warn({
          event: 'WEBHOOK_CONTEXT_PLANNING_SKIPPED',
          clinicId: data.clinicId,
          webhookEventId: data.webhookEventId,
        });
        turnPlan = null;
      }
    }
    try {
      const outboundJob = await withTenantTransaction(
        this.database.client,
        webhookEvent.clinicId,
        async (transaction): Promise<OutboundMessageJobData | null> => {
          await transaction.$queryRaw`
          SELECT pg_advisory_xact_lock(
            hashtextextended(${webhookEvent.id}, 0)
          )::text
        `;
          const lockedEvent = await transaction.webhookEvent.findFirst({
            where: {
              clinicId: data.clinicId,
              id: data.webhookEventId,
              whatsappConnectionId: data.whatsappConnectionId,
            },
          });
          if (lockedEvent === null) {
            throw new WebhookProcessingError('WEBHOOK_EVENT_NOT_FOUND');
          }
          if (
            lockedEvent.processingStatus === 'PROCESSED' ||
            lockedEvent.processingStatus === 'IGNORED'
          ) {
            return null;
          }
          let providerEvent: ProviderEvent;
          try {
            providerEvent = parseStoredProviderEvent(lockedEvent.payloadJson);
          } catch {
            await transaction.webhookEvent.update({
              data: {
                error: null,
                processedAt: new Date(),
                processingStatus: 'IGNORED',
              },
              where: { id: lockedEvent.id },
            });
            return null;
          }
          if (providerEvent.providerEventId !== lockedEvent.eventKey) {
            throw new WebhookProcessingError('WEBHOOK_EVENT_KEY_MISMATCH');
          }
          const connection = await transaction.whatsAppConnection.findFirst({
            select: {
              clinic: { select: { status: true } },
              phoneNumberId: true,
            },
            where: {
              clinicId: data.clinicId,
              id: data.whatsappConnectionId,
            },
          });
          if (connection?.phoneNumberId !== providerEvent.phoneNumberId) {
            throw new WebhookProcessingError('WEBHOOK_CONNECTION_MISMATCH');
          }
          if (providerEvent.type === 'INBOUND_MESSAGE') {
            const currentAutomationAllowed =
              automationAllowed &&
              (await this.entitlements.hasActiveFeatures(
                data.clinicId,
                ['whatsapp', 'automation'],
                transaction,
              ));
            const inbound = await this.persistInbound(
              transaction,
              data.clinicId,
              providerEvent,
              lockedEvent.payloadJson,
              connection.clinic.status === 'ACTIVE',
              currentAutomationAllowed,
              turnPlan,
            );
            if (inbound.response !== undefined) {
              const conversation =
                await transaction.conversation.findFirstOrThrow({
                  where: {
                    clinicId: data.clinicId,
                    messages: {
                      some: {
                        providerMessageId: providerEvent.providerEventId,
                      },
                    },
                  },
                });
              const job = await this.outbound.stageAutomationMessage(
                transaction,
                {
                  clinicId: data.clinicId,
                  content: inbound.response,
                  conversationId: conversation.id,
                  senderType: 'BOT',
                  ...(inbound.portfolioGreeting
                    ? { portfolioGreeting: true }
                    : {}),
                  ...(inbound.portfolioOwnerHandoffSource
                    ? {
                        portfolioOwnerHandoffSource:
                          inbound.portfolioOwnerHandoffSource,
                      }
                    : {}),
                  ...(inbound.portfolioAiSource
                    ? {
                        portfolioAiSource: inbound.portfolioAiSource,
                        ...(inbound.portfolioAiSideQuestion
                          ? { portfolioAiSideQuestion: true }
                          : {}),
                        ...(inbound.portfolioAiWorkflow
                          ? { portfolioAiWorkflow: true }
                          : {}),
                        ...(inbound.portfolioWorkflowRecovery
                          ? { portfolioWorkflowRecovery: true }
                          : {}),
                      }
                    : {}),
                },
              );
              if (inbound.response.type === 'APPOINTMENT_CONFIRMATION') {
                const linkedMessage =
                  job === null
                    ? await transaction.message.findFirst({
                        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
                        select: { failureCode: true, id: true, status: true },
                        where: {
                          clinicId: data.clinicId,
                          conversationId: conversation.id,
                          direction: 'OUTBOUND',
                          structuredPayloadJson: {
                            equals: inbound.response,
                          },
                        },
                      })
                    : {
                        failureCode: null,
                        id: job.messageId,
                        status: 'QUEUED' as const,
                      };
                if (linkedMessage !== null) {
                  await transaction.appointmentNotification.updateMany({
                    data: {
                      attempts: { increment: 1 },
                      lastError: linkedMessage.failureCode,
                      messageId: linkedMessage.id,
                      status:
                        linkedMessage.status === 'FAILED' ? 'FAILED' : 'QUEUED',
                    },
                    where: {
                      clinicId: data.clinicId,
                      id: inbound.response.notificationId,
                      messageId: null,
                      status: 'PENDING',
                    },
                  });
                }
              }
              await transaction.webhookEvent.update({
                data: {
                  error: null,
                  processedAt: new Date(),
                  processingStatus: 'PROCESSED',
                },
                where: { id: lockedEvent.id },
              });
              return job;
            }
            if (inbound.ignored) {
              await transaction.webhookEvent.update({
                data: {
                  error: null,
                  processedAt: new Date(),
                  processingStatus: 'IGNORED',
                },
                where: { id: lockedEvent.id },
              });
              return null;
            }
          } else {
            await this.applyStatus(transaction, data.clinicId, providerEvent);
          }
          await transaction.webhookEvent.update({
            data: {
              error: null,
              processedAt: new Date(),
              processingStatus: 'PROCESSED',
            },
            where: { id: lockedEvent.id },
          });
          return null;
        },
      );
      if (outboundJob !== null) {
        try {
          await this.outbound.enqueueStaged(outboundJob);
        } catch {
          // The durable outbound dispatcher can recover the staged message.
          this.logger.warn({
            event: 'WEBHOOK_OUTBOUND_ENQUEUE_FAILED',
            clinicId: data.clinicId,
            webhookEventId: data.webhookEventId,
          });
        }
      }
      const processedProviderEvent = parseStoredProviderEvent(
        webhookEvent.payloadJson,
      );
      if (processedProviderEvent.type === 'INBOUND_MESSAGE') {
        if (routingPin?.engineVersion === 2)
          this.turnGrouping?.requestReconcile();
        try {
          await this.readReceipts.enqueue({
            clinicId: data.clinicId,
            providerMessageId: processedProviderEvent.providerEventId,
            whatsappConnectionId: data.whatsappConnectionId,
          });
        } catch {
          // Provider read acknowledgement is best-effort and never rolls back inbound persistence.
          this.logger.warn({
            event: 'WEBHOOK_READ_RECEIPT_ENQUEUE_FAILED',
            clinicId: data.clinicId,
            webhookEventId: data.webhookEventId,
          });
        }
      }
      this.liveEvents.publish(data.clinicId, 'CONVERSATION_UPDATED');
    } catch (error: unknown) {
      if (error instanceof TurnGroupInputError)
        this.logger.warn({
          event: 'TURN_GROUP_INPUT_REJECTED',
          clinicId: data.clinicId,
          webhookEventId: data.webhookEventId,
          grouping: error.diagnostic,
        });
      const code =
        error instanceof WebhookProcessingError
          ? error.code
          : 'WEBHOOK_PROCESSING_FAILED';
      await this.database.client.webhookEvent.updateMany({
        data: {
          error: code,
          processingStatus: 'FAILED',
          retryCount: { increment: 1 },
        },
        where: {
          processingStatus: { notIn: ['PROCESSED', 'IGNORED'] },
          clinicId: data.clinicId,
          id: data.webhookEventId,
          whatsappConnectionId: data.whatsappConnectionId,
        },
      });
      throw error;
    }
  }

  private async persistInbound(
    transaction: Prisma.TransactionClient,
    clinicId: string,
    event: Extract<ProviderEvent, { type: 'INBOUND_MESSAGE' }>,
    providerPayload: Prisma.JsonValue,
    clinicIsActive: boolean,
    automationAllowed: boolean,
    turnPlan?: ContextualTurnPlan | null,
  ): Promise<InboundPersistenceResult> {
    const existingMessage = await transaction.message.findUnique({
      where: {
        clinicId_providerMessageId: {
          clinicId,
          providerMessageId: event.providerEventId,
        },
      },
    });
    if (existingMessage !== null) return { ignored: true };
    // Acquire the tenant lock before contact and conversation rows. Portfolio
    // inquiry/booking writes take this same lock, and outbound staging locks
    // the tenant before the contact.
    await transaction.$queryRaw`SELECT id FROM clinics WHERE id = ${clinicId}::uuid FOR UPDATE`;
    const occurredAt = new Date(event.occurredAt);
    const patient = await transaction.patient.upsert({
      create: {
        clinicId,
        firstSeenAt: occurredAt,
        lastSeenAt: occurredAt,
        whatsappE164: event.fromE164,
      },
      update: {},
      where: {
        clinicId_whatsappE164: {
          clinicId,
          whatsappE164: event.fromE164,
        },
      },
    });
    await transaction.patient.updateMany({
      data: { firstSeenAt: occurredAt },
      where: { firstSeenAt: { gt: occurredAt }, id: patient.id },
    });
    await transaction.patient.updateMany({
      data: { lastSeenAt: occurredAt },
      where: { id: patient.id, lastSeenAt: { lt: occurredAt } },
    });
    const conversation = await transaction.conversation.upsert({
      create: {
        clinicId,
        lastInboundAt: occurredAt,
        lastMessageAt: occurredAt,
        patientId: patient.id,
        whatsappPhoneNumberId: event.phoneNumberId,
      },
      update: {},
      where: {
        clinicId_patientId_whatsappPhoneNumberId: {
          clinicId,
          patientId: patient.id,
          whatsappPhoneNumberId: event.phoneNumberId,
        },
      },
    });
    await transaction.$queryRaw`
      SELECT pg_advisory_xact_lock(
        hashtextextended(${conversation.id}, 0)
      )::text
    `;
    const lockedConversation = await transaction.conversation.findFirstOrThrow({
      where: { clinicId, id: conversation.id },
    });
    // Serialize ownership decisions with runtime configuration writes.
    await transaction.$queryRaw`SELECT clinic_id FROM portfolio_automation_runtimes WHERE clinic_id = ${clinicId}::uuid FOR SHARE`;
    const runtime = await transaction.portfolioAutomationRuntime.findUnique({
      where: { clinicId },
    });
    const latestPersistedInbound = await transaction.message.findFirst({
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      select: { createdAt: true },
      where: {
        clinicId,
        conversationId: conversation.id,
        direction: 'INBOUND',
      },
    });
    // New customer planning is permitted when the first inbound has not yet
    // been persisted. Existing conversations must still match their observed
    // version. This check happens under the same conversation advisory lock.
    const latestPlanInbound = turnPlan
      ? await latestPortfolioInbound(
          transaction,
          clinicId,
          lockedConversation.id,
        )
      : undefined;
    if (
      runtime?.engineVersion !== 2 &&
      turnPlan &&
      isStaleContextualTurnPlan(turnPlan, {
        clinicId,
        sourceMessageId: event.providerEventId,
        conversationId: lockedConversation.id,
        lastInboundAt: lockedConversation.lastInboundAt?.toISOString() ?? null,
        lastInboundSource: latestPlanInbound?.providerMessageId ?? null,
        automationRevision: lockedConversation.automationRevision,
        hadPriorInbound: latestPersistedInbound !== null,
      })
    ) {
      throw new WebhookProcessingError('STALE_CONVERSATION_PLAN');
    }
    const latestStateDrivingAt =
      latestPersistedInbound?.createdAt ?? lockedConversation.lastInboundAt;
    const isLateInbound =
      latestStateDrivingAt !== null &&
      occurredAt.getTime() < latestStateDrivingAt.getTime();
    const inboundMessage = await transaction.message.create({
      data: {
        clinicId,
        conversationId: conversation.id,
        createdAt: occurredAt,
        direction: 'INBOUND',
        messageType: this.messageType(event.content),
        providerMessageId: event.providerEventId,
        providerPayloadJson:
          providerPayload as unknown as Prisma.InputJsonObject,
        senderType: 'PATIENT',
        status: 'RECEIVED',
        structuredPayloadJson: event.content,
        ...(this.inboxText(event.content) === null
          ? {}
          : { textBody: this.inboxText(event.content) }),
      },
    });
    await transaction.conversation.update({
      data: { unreadCount: { increment: 1 } },
      where: { id: conversation.id },
    });
    await transaction.conversation.updateMany({
      data: { lastInboundAt: occurredAt },
      where: {
        id: conversation.id,
        OR: [{ lastInboundAt: null }, { lastInboundAt: { lt: occurredAt } }],
      },
    });
    await transaction.conversation.updateMany({
      data: { lastMessageAt: occurredAt },
      where: {
        id: conversation.id,
        OR: [{ lastMessageAt: null }, { lastMessageAt: { lt: occurredAt } }],
      },
    });
    const clinic = await transaction.clinic.findUnique({
      where: { id: clinicId },
      select: { businessWorkspace: true, portfolioActivatedAt: true },
    });
    const isBusiness =
      clinic?.businessWorkspace === true ||
      clinic?.portfolioActivatedAt != null;
    if (runtime?.engineVersion === 2) {
      const reason = !clinicIsActive
        ? 'BUSINESS_INACTIVE'
        : !isBusiness || !clinic.portfolioActivatedAt
          ? 'BUSINESS_NOT_ACTIVATED'
          : !automationAllowed
            ? 'AUTOMATION_NOT_ENTITLED'
            : patient.deletedAt != null
              ? 'CONTACT_DELETED'
              : lockedConversation.mode !== 'BOT'
                ? 'OWNER_CONTROLLED'
                : isLateInbound
                  ? 'OUT_OF_ORDER_INPUT'
                  : customerServiceWindowClosed(occurredAt, new Date())
                    ? 'SERVICE_WINDOW_CLOSED'
                    : runtime.phase !== 'ACTIVE'
                      ? 'RUNTIME_PAUSED'
                      : null;
      await transaction.portfolioTurnAdmission.create({
        data: {
          clinicId,
          conversationId: conversation.id,
          contactId: patient.id,
          messageId: inboundMessage.id,
          engineVersion: 2,
          runtimeRevision: runtime.revision,
          state:
            reason === 'OWNER_CONTROLLED'
              ? 'OWNER_CONTROLLED'
              : reason !== null && reason !== 'RUNTIME_PAUSED'
                ? 'BLOCKED'
                : 'PENDING',
          reason,
        },
      });
      if (reason === null) {
        await new DurableTurnStore(
          this.database.client,
        ).stageAdmittedGroupInTransaction(
          transaction,
          { clinicId, conversationId: conversation.id, contactId: patient.id },
          PORTFOLIO_TURN_GROUP_POLICY,
        );
      }
      // V2 owns this input even while paused. Never fall back to V1.
      return { ignored: false };
    }
    if (
      !clinicIsActive ||
      (isBusiness && !clinic.portfolioActivatedAt) ||
      !automationAllowed ||
      isLateInbound ||
      customerServiceWindowClosed(occurredAt, new Date()) ||
      patient.deletedAt != null
    ) {
      return { ignored: true };
    }
    const automation = await this.automation.processInbound(
      transaction,
      lockedConversation,
      event.content,
      occurredAt,
      event.providerEventId,
      turnPlan ?? undefined,
    );
    return {
      ignored: false,
      ...(automation.portfolioAiSource
        ? {
            portfolioAiSource: automation.portfolioAiSource,
            ...(automation.portfolioAiSideQuestion
              ? { portfolioAiSideQuestion: true }
              : {}),
            ...(automation.portfolioAiWorkflow
              ? { portfolioAiWorkflow: true }
              : {}),
            ...(automation.portfolioWorkflowRecovery
              ? { portfolioWorkflowRecovery: true }
              : {}),
          }
        : {}),
      ...(automation.portfolioGreeting ? { portfolioGreeting: true } : {}),
      ...(automation.portfolioOwnerHandoffSource
        ? {
            portfolioOwnerHandoffSource: automation.portfolioOwnerHandoffSource,
          }
        : {}),
      ...(automation.response === undefined
        ? {}
        : { response: automation.response }),
    };
  }

  private async applyStatus(
    transaction: Prisma.TransactionClient,
    clinicId: string,
    event: Extract<ProviderEvent, { type: 'MESSAGE_STATUS' }>,
  ): Promise<void> {
    let message = await findOutboundReceiptMessage(
      transaction,
      clinicId,
      event,
    );
    if (message === null) {
      const purged = await transaction.purgedMessageReference.findFirst({
        where: {
          clinicId,
          OR: [
            { providerMessageId: event.providerMessageId },
            ...(event.clientCorrelationId === undefined
              ? []
              : [{ messageId: event.clientCorrelationId }]),
          ],
        },
      });
      if (purged !== null) return;
      throw new WebhookProcessingError('OUTBOUND_MESSAGE_NOT_FOUND');
    }
    if (message.direction !== 'OUTBOUND') {
      throw new WebhookProcessingError('MESSAGE_DIRECTION_INVALID');
    }
    await transaction.$queryRaw`
      SELECT id FROM messages
      WHERE clinic_id = ${clinicId}::uuid AND id = ${message.id}::uuid
      FOR UPDATE
    `;
    const current = await findOutboundReceiptMessage(
      transaction,
      clinicId,
      event,
    );
    if (current?.id !== message.id) {
      throw new WebhookProcessingError('OUTBOUND_RECEIPT_CORRELATION_CHANGED');
    }
    message = current;
    const firstAcknowledgement =
      message.outboundSendState !== 'ACKNOWLEDGED' &&
      message.providerMessageId === null;
    const status = this.nextStatus(message.status, event.status);
    await transaction.message.update({
      data: {
        ...(status === 'FAILED'
          ? {
              failureCode: event.failure?.code ?? 'PROVIDER_DELIVERY_FAILED',
              failureMessage:
                event.failure?.message ?? event.failure?.title ?? null,
            }
          : { failureCode: null, failureMessage: null }),
        status,
        providerMessageId: event.providerMessageId,
        outboundSendState: 'ACKNOWLEDGED',
      },
      where: { id: message.id },
    });
    await reconcileTurnDelivery(transaction, clinicId, message.id, status);
    await transaction.reminderRecord.updateMany({
      data:
        status === 'FAILED'
          ? {
              lastError: event.failure?.code ?? 'PROVIDER_DELIVERY_FAILED',
              status: 'FAILED',
            }
          : {
              lastError: null,
              providerMessageId: event.providerMessageId,
              status: 'SENT',
            },
      where: { messageId: message.id },
    });
    if (status === 'FAILED') {
      await restorePriorGrantForFailedMessage(transaction, message.id);
    }
    await transaction.appointmentNotification.updateMany({
      data:
        status === 'FAILED'
          ? {
              lastError: event.failure?.code ?? 'PROVIDER_DELIVERY_FAILED',
              status: 'FAILED',
            }
          : { lastError: null, status: 'SENT' },
      where: { messageId: message.id },
    });
    await transaction.portfolioMeetingNotice.updateMany({
      where: { clinicId, messageId: message.id, status: { not: 'CANCELLED' } },
      data:
        status === 'FAILED'
          ? {
              status: 'FAILED',
              lastError: event.failure?.code ?? 'PROVIDER_DELIVERY_FAILED',
            }
          : { status: 'SENT', lastError: null },
    });
    if (firstAcknowledgement) {
      const occurredAt = new Date(event.occurredAt);
      await transaction.conversation.updateMany({
        data: { lastOutboundAt: occurredAt },
        where: {
          clinicId,
          id: message.conversationId,
          OR: [
            { lastOutboundAt: null },
            { lastOutboundAt: { lt: occurredAt } },
          ],
        },
      });
      await transaction.conversation.updateMany({
        data: { lastMessageAt: occurredAt },
        where: {
          clinicId,
          id: message.conversationId,
          OR: [{ lastMessageAt: null }, { lastMessageAt: { lt: occurredAt } }],
        },
      });
    }
  }

  private nextStatus(
    current: 'DELIVERED' | 'FAILED' | 'QUEUED' | 'READ' | 'RECEIVED' | 'SENT',
    incoming: 'DELIVERED' | 'FAILED' | 'READ' | 'SENT',
  ): 'DELIVERED' | 'FAILED' | 'QUEUED' | 'READ' | 'RECEIVED' | 'SENT' {
    return nextDeliveryStatus(current, incoming);
  }

  private messageType(
    content: ProviderInboundContent,
  ):
    | 'AUDIO'
    | 'DOCUMENT'
    | 'IMAGE'
    | 'INTERACTIVE'
    | 'LOCATION'
    | 'TEXT'
    | 'UNSUPPORTED' {
    return inboundMessageType(content);
  }

  private inboxText(content: ProviderInboundContent): string | null {
    return inboundInboxText(content);
  }
}
