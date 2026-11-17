import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  businessAssistantConfigSchema,
  businessAssistantPreviewRequestSchema,
  type BusinessAssistantPreviewResponse,
  defaultBusinessAssistantText,
  updateBusinessAssistantConfigSchema,
  type BusinessAssistantConfig,
} from '@clinic/contracts';
import { z } from 'zod';

import {
  buildBusinessFacts,
  isOpenRouterConfigured,
  selectBusinessAnswer,
} from './portfolio-openrouter.service.js';
import { parseBookingPreference } from './portfolio-booking-preference.js';
import {
  closedPortfolioFormReply,
  portfolioInquiryTurn,
} from './portfolio-inquiry-flow.js';
import {
  noUpcomingPortfolioMeetingsReply,
  routePortfolioInput,
  portfolioAiFallback,
  publicBusinessSelect,
  publicBusinessView,
} from './portfolio-whatsapp-menu.js';
import { AuditService } from '../audit/audit.service.js';
import { currentRequestId } from '../common/request-context.js';
import { DatabaseService } from '../database/database.service.js';

function requireOwner(role: string): void {
  if (role !== 'OWNER')
    throw new ForbiddenException('Business owner access required.');
}

/** A single tenant-owned configuration controls menus and free-text answers. */
@Injectable()
export class PortfolioAssistantService {
  constructor(
    private readonly database: DatabaseService,
    private readonly audit: AuditService,
  ) {}

  async get(
    businessId: string,
    role: string,
  ): Promise<BusinessAssistantConfig> {
    requireOwner(role);
    const saved = await this.database.client.portfolioAssistant.findUnique({
      where: { clinicId: businessId },
    });
    return businessAssistantConfigSchema.parse({
      businessId,
      aiEnabled: saved?.aiEnabled ?? false,
      aiAvailable: isOpenRouterConfigured(),
      welcomeText:
        saved?.welcomeText ?? defaultBusinessAssistantText.welcomeText,
      fallbackText:
        saved?.fallbackText ?? defaultBusinessAssistantText.fallbackText,
      responseTargetMinutes: saved?.responseTargetMinutes ?? null,
      handoffEmailEnabled: saved?.handoffEmailEnabled ?? false,
      items: saved?.itemsJson ?? [],
      updatedAt: (saved?.updatedAt ?? new Date()).toISOString(),
    });
  }

  /** Preview draft replies with no WhatsApp sends, bookings or database writes. */
  async preview(
    businessId: string,
    role: string,
    raw: unknown,
  ): Promise<BusinessAssistantPreviewResponse> {
    requireOwner(role);
    const parsed = businessAssistantPreviewRequestSchema.safeParse(raw);
    if (!parsed.success)
      throw new BadRequestException(z.treeifyError(parsed.error));

    const { question, draft, inquiryStage } = parsed.data;
    const business = await this.database.client.clinic.findUnique({
      where: { id: businessId },
      select: publicBusinessSelect,
    });
    if (!business) throw new NotFoundException('Business not found.');
    const { profile, meetingTypes, timezone } = publicBusinessView(business);
    const aiEnabled = draft.aiEnabled === true && isOpenRouterConfigured();
    const route = routePortfolioInput(question, profile, meetingTypes, draft, {
      inMenu: inquiryStage === undefined,
      exactFaqOnly: inquiryStage !== undefined,
      aiEnabled,
      preference: parseBookingPreference(question, new Date(), timezone),
    });
    const { intent, handoff } = route;
    if (
      inquiryStage &&
      !['WELCOME', 'TALK_TO_OWNER', 'MY_BOOKINGS'].includes(intent) &&
      !(
        intent === 'BOOK' &&
        ['book', 'portfolio:book'].includes(question.toLowerCase())
      )
    ) {
      if (question.toLowerCase() === 'cancel') {
        return {
          source: 'BUILT_IN',
          reply: closedPortfolioFormReply,
          intent,
          handoff: false,
        };
      }
      const turn = portfolioInquiryTurn(inquiryStage, question, true, route);
      return {
        source: intent === 'CUSTOM' ? 'SAVED_ANSWER' : 'BUILT_IN',
        reply: turn.reply,
        intent,
        handoff: turn.stage === 'MENU',
        ...(turn.stage === 'MENU' ? {} : { inquiryStage: turn.stage }),
        ...(route.evidence ? { evidence: [route.evidence] } : {}),
      };
    }
    if (intent === 'INQUIRY')
      return {
        source: 'BUILT_IN',
        reply: route.text,
        intent,
        handoff,
        inquiryStage: 'INQUIRY_NAME',
      };
    if (intent === 'CUSTOM')
      return {
        source: 'SAVED_ANSWER',
        reply: route.text,
        intent,
        handoff,
        ...(route.evidence ? { evidence: [route.evidence] } : {}),
      };
    if (intent === 'MY_BOOKINGS') {
      return {
        source: 'BUILT_IN',
        reply: noUpcomingPortfolioMeetingsReply,
        scenario: 'CUSTOMER_WITHOUT_BOOKINGS',
        intent,
        handoff,
      };
    }
    if (intent !== 'UNKNOWN')
      return { source: 'BUILT_IN', reply: route.text, intent, handoff };
    if (route.useMenuAi) {
      const answer = await selectBusinessAnswer(
        question,
        buildBusinessFacts(draft.items, profile, meetingTypes),
      );
      if (answer)
        return { source: 'AI_MATCH', ...answer, intent, handoff: false };
      return {
        source: 'FALLBACK',
        reply: portfolioAiFallback(draft),
        intent,
        handoff: true,
      };
    }
    return { source: 'FALLBACK', reply: route.text, intent, handoff };
  }

  async put(
    businessId: string,
    role: string,
    raw: unknown,
    actorUserId: string,
  ): Promise<BusinessAssistantConfig> {
    requireOwner(role);
    const parsed = updateBusinessAssistantConfigSchema.safeParse(raw);
    if (!parsed.success)
      throw new BadRequestException(z.treeifyError(parsed.error));
    return this.database.client.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM clinics WHERE id = ${businessId}::uuid FOR UPDATE`;
      const previous = await tx.portfolioAssistant.findUnique({
        where: { clinicId: businessId },
      });
      if (
        parsed.data.aiEnabled === true &&
        previous?.aiEnabled !== true &&
        !isOpenRouterConfigured()
      ) {
        throw new BadRequestException(
          'AI replies are unavailable until OpenRouter is configured.',
        );
      }
      const saved = await tx.portfolioAssistant.upsert({
        where: { clinicId: businessId },
        create: {
          clinicId: businessId,
          aiEnabled: parsed.data.aiEnabled ?? false,
          welcomeText: parsed.data.welcomeText,
          fallbackText: parsed.data.fallbackText,
          responseTargetMinutes: parsed.data.responseTargetMinutes ?? null,
          handoffEmailEnabled: parsed.data.handoffEmailEnabled ?? false,
          itemsJson: parsed.data.items,
        },
        update: {
          ...(parsed.data.aiEnabled === undefined
            ? {}
            : { aiEnabled: parsed.data.aiEnabled }),
          welcomeText: parsed.data.welcomeText,
          fallbackText: parsed.data.fallbackText,
          ...(parsed.data.responseTargetMinutes === undefined
            ? {}
            : { responseTargetMinutes: parsed.data.responseTargetMinutes }),
          ...(parsed.data.handoffEmailEnabled === undefined
            ? {}
            : { handoffEmailEnabled: parsed.data.handoffEmailEnabled }),
          itemsJson: parsed.data.items,
        },
      });
      const after = businessAssistantConfigSchema.parse({
        businessId,
        aiEnabled: saved.aiEnabled,
        aiAvailable: isOpenRouterConfigured(),
        welcomeText: saved.welcomeText,
        fallbackText: saved.fallbackText,
        responseTargetMinutes: saved.responseTargetMinutes ?? null,
        handoffEmailEnabled: saved.handoffEmailEnabled,
        items: saved.itemsJson,
        updatedAt: saved.updatedAt.toISOString(),
      });
      await this.audit.record(tx, {
        action: 'BUSINESS_ASSISTANT_UPDATED',
        actorUserId,
        before:
          previous === null
            ? { configured: false }
            : {
                aiEnabled: previous.aiEnabled,
                welcomeText: previous.welcomeText,
                fallbackText: previous.fallbackText,
                responseTargetMinutes: previous.responseTargetMinutes,
                handoffEmailEnabled: previous.handoffEmailEnabled,
                items: previous.itemsJson,
              },
        after: {
          ...parsed.data,
          aiEnabled: saved.aiEnabled,
          responseTargetMinutes: saved.responseTargetMinutes ?? null,
          handoffEmailEnabled: saved.handoffEmailEnabled,
        },
        clinicId: businessId,
        entityId: businessId,
        entityType: 'BusinessAssistant',
        requestId: currentRequestId(),
      });
      return after;
    });
  }
}
