import { Injectable, Optional } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';

import { Prisma } from '@clinic/database';

import type { ProviderInboundContent } from '../whatsapp/provider/messaging-provider.js';
import type { ContextualTurnPlan } from '../portfolio/portfolio-turn-planner.service.js';
import type { OutboundMessageContent } from '../whatsapp/outbound/outbound-message.types.js';
import { AuditService } from '../audit/audit.service.js';
import { currentRequestId } from '../common/request-context.js';
import { AppointmentFlowService } from './appointment-flow.service.js';
import { BookingFlowService } from './booking-flow.service.js';
import {
  conversationStateSchema,
  parseConversationContext,
} from './conversation-state.js';
import { ConversationStateMachine } from './conversation-state-machine.js';
import { InformationFlowService } from './information-flow.service.js';
import { PortfolioAutomationService } from './portfolio-automation.service.js';
import { classifyPortfolioMenuInput } from '../portfolio/portfolio-whatsapp-menu.js';
import { defaultBusinessAssistantText } from '@clinic/contracts';

// A single status acknowledgement must never become a reply loop during owner takeover.
const PENDING_HANDOFF_ACK_COOLDOWN_MS = 15 * 60_000;
interface ConversationSnapshot {
  botContextJson: Prisma.JsonValue;
  botState: string;
  clinicId: string;
  id: string;
  lastInboundAt: Date | null;
  handoffReason?: string | null;
  handoffRequestedAt?: Date | null;
  takenOverAt?: Date | null;
  mode: 'BOT' | 'HUMAN';
  patientId: string;
}

@Injectable()
export class ConversationAutomationService {
  private readonly inactivityMs: number;

  constructor(
    config: ConfigService,
    private readonly appointmentFlow: AppointmentFlowService,
    private readonly bookingFlow: BookingFlowService,
    private readonly informationFlow: InformationFlowService,
    private readonly stateMachine: ConversationStateMachine,
    private readonly audit: AuditService,
    @Optional() private readonly portfolio?: PortfolioAutomationService,
  ) {
    const minutes = Number(
      config.get<string>('CONVERSATION_INACTIVITY_MINUTES') ?? '30',
    );
    if (!Number.isSafeInteger(minutes) || minutes < 5 || minutes > 1440) {
      throw new Error(
        'CONVERSATION_INACTIVITY_MINUTES must be an integer from 5 to 1440.',
      );
    }
    this.inactivityMs = minutes * 60_000;
  }

  async processInbound(
    transaction: Prisma.TransactionClient,
    conversation: ConversationSnapshot,
    content: ProviderInboundContent,
    occurredAt: Date,
    sourceMessageId?: string,
    turnPlan?: ContextualTurnPlan,
  ): Promise<{
    response?: OutboundMessageContent;
    portfolioAiSource?: string;
    portfolioAiSideQuestion?: boolean;
    portfolioAiWorkflow?: boolean;
    portfolioWorkflowRecovery?: boolean;
    portfolioGreeting?: boolean;
    portfolioOwnerHandoffSource?: string;
    status: 'BYPASSED_HUMAN' | 'PROCESSED';
  }> {
    if (conversation.mode === 'HUMAN') {
      // A pending AI fallback must not leave repeated greetings unanswered forever.
      // Do not resume AI or touch the handoff: an owner may still need to answer
      // the original question. Never send an acknowledgement for an owner takeover,
      // an explicitly requested handoff, or after a human has replied.
      if (
        !this.portfolio ||
        conversation.handoffReason !== 'AI_FALLBACK' ||
        !conversation.handoffRequestedAt ||
        conversation.takenOverAt != null ||
        content.type !== 'TEXT' ||
        classifyPortfolioMenuInput(content.text) !== 'WELCOME' ||
        occurredAt.getTime() <= conversation.handoffRequestedAt.getTime()
      ) {
        return { status: 'BYPASSED_HUMAN' };
      }
      const alreadyAddressed = await transaction.message.findFirst({
        select: { id: true },
        where: {
          clinicId: conversation.clinicId,
          conversationId: conversation.id,
          direction: 'OUTBOUND',
          OR: [
            {
              senderType: 'USER',
              createdAt: { gte: conversation.handoffRequestedAt },
            },
            {
              senderType: 'BOT',
              createdAt: {
                gte: new Date(
                  occurredAt.getTime() - PENDING_HANDOFF_ACK_COOLDOWN_MS,
                ),
              },
              status: { in: ['QUEUED', 'SENT', 'DELIVERED', 'READ'] },
            },
          ],
        },
      });
      if (alreadyAddressed) return { status: 'BYPASSED_HUMAN' };
      // Only greeting messages may have a static response. Reuse the
      // business's persisted greeting, never a hardcoded fallback/handoff text.
      // The owner takeover and the HUMAN state remain untouched.
      const settings = await transaction.portfolioAssistant.findUnique({
        where: { clinicId: conversation.clinicId },
        select: { welcomeText: true },
      });
      return {
        response: {
          type: 'TEXT',
          text:
            settings?.welcomeText ?? defaultBusinessAssistantText.welcomeText,
        },
        status: 'PROCESSED',
        portfolioGreeting: true,
      };
    }
    const portfolioResponse = await this.portfolio?.process(
      transaction,
      conversation,
      content,
      occurredAt,
      sourceMessageId,
      turnPlan,
    );
    if (portfolioResponse) return portfolioResponse;
    const state = conversationStateSchema.safeParse(conversation.botState);
    const context = parseConversationContext(
      conversation.botContextJson,
      occurredAt,
    );
    const expired =
      conversation.lastInboundAt !== null &&
      occurredAt.getTime() - conversation.lastInboundAt.getTime() >
        this.inactivityMs;
    const currentState = state.success ? state.data : 'IDLE';
    const base = this.stateMachine.transition({
      clinicId: conversation.clinicId,
      content,
      context,
      conversationId: conversation.id,
      expired,
      now: occurredAt,
      state: currentState,
    });
    const bookingResult = await this.bookingFlow.advance(
      transaction,
      conversation,
      content,
      expired ? 'IDLE' : currentState,
      base,
      occurredAt,
    );
    const appointmentResult = await this.appointmentFlow.advance(
      transaction,
      conversation,
      content,
      expired ? 'IDLE' : currentState,
      bookingResult,
      occurredAt,
    );
    const result = await this.informationFlow.advance(
      transaction,
      conversation,
      content,
      expired ? 'IDLE' : currentState,
      appointmentResult,
      occurredAt,
    );
    const updated = await transaction.conversation.updateMany({
      data: {
        botContextJson: result.context,
        botState: result.state,
        ...(result.requestHandoff
          ? { handoffRequestedAt: occurredAt, mode: 'HUMAN' }
          : {}),
      },
      where: { clinicId: conversation.clinicId, id: conversation.id },
    });
    if (result.requestHandoff && updated.count === 1) {
      await this.audit.record(transaction, {
        action: 'CONVERSATION_HANDOFF_REQUESTED',
        actorType: 'PATIENT',
        after: { botState: 'HANDOFF', mode: 'HUMAN' },
        before: { botState: conversation.botState, mode: conversation.mode },
        clinicId: conversation.clinicId,
        entityId: conversation.id,
        entityType: 'CONVERSATION',
        requestId: currentRequestId(),
      });
    }
    return {
      ...(result.requestHandoff
        ? {
            response: {
              text: 'Thanks — a receptionist has been requested. The automated assistant is now paused, and clinic staff can reply here.',
              type: 'TEXT' as const,
            },
          }
        : result.response === undefined
          ? {}
          : { response: result.response }),
      status: 'PROCESSED',
    };
  }
}
