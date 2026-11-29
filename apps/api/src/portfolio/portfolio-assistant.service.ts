import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  businessAssistantConfigSchema,
  businessAssistantItemSchema,
  businessAssistantPreviewRequestSchema,
  type BusinessAssistantPreviewResponse,
  defaultBusinessAssistantText,
  updateBusinessAssistantConfigSchema,
  type BusinessAssistantConfig,
} from '@clinic/contracts';
import { z } from 'zod';
import { assistantWelcome } from './portfolio-contact-introduction.js';

import {
  buildBusinessFacts,
  isOpenRouterConfigured,
  selectBusinessAnswer,
  selectWorkflowAnswer,
  requiredReplyCompletionTokens,
  type BusinessFact,
  type VerifiedBusinessAnswer,
} from './portfolio-openrouter.service.js';
import { parseBookingPreference } from './portfolio-booking-preference.js';
import {
  bookingDatePrompt,
  bookingEntry,
  bookingIntakeInterruption,
  bookingIntakeReminder,
  isBookingIntakeStage,
  portfolioBookingsList,
} from './portfolio-booking-conversation.js';
import { previewBookingTurn } from './portfolio-booking-preview.js';
import { PortfolioMeetingsService } from './portfolio-meetings.service.js';
import {
  closedPortfolioFormReply,
  looksLikeQuestion,
  portfolioInquiryTurn,
} from './portfolio-inquiry-flow.js';
import {
  buildPortfolioMenuReply,
  isAssistantIdentityQuestion,
  noUpcomingPortfolioMeetingsReply,
  routePortfolioInput,
  portfolioAiFallback,
  publicBusinessSelect,
  publicBusinessView,
} from './portfolio-whatsapp-menu.js';
import { AuditService } from '../audit/audit.service.js';
import { currentRequestId } from '../common/request-context.js';
import { DatabaseService } from '../database/database.service.js';
import { withTenantTransaction } from '../database/tenant-transaction-context.js';
import {
  finishPortfolioAiAttempt,
  reservePortfolioAiAttempt,
  type PortfolioAiUsage,
  activeVerificationCompletionLimit,
} from './portfolio-ai-budget.js';
import { customerRequestSegments } from './portfolio-request-coverage.js';
import { validPublishedIntentCatalog } from './portfolio-intent-catalog-model.js';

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
    private readonly meetings: PortfolioMeetingsService,
  ) {}

  /**
   * Owner Preview is a real provider call. Use the tenant's existing
   * per-call AI budget, not the HTTP throttle alone, and meter each generation
   * and verification request. No customer conversation is changed here.
   */
  private async previewWithBudget(
    businessId: string,
    question: string,
    run: (
      report: NonNullable<Parameters<typeof selectBusinessAnswer>[3]>,
    ) => Promise<VerifiedBusinessAnswer | null>,
  ): Promise<VerifiedBusinessAnswer | null> {
    const attempt = await reservePortfolioAiAttempt(
      this.database.client,
      businessId,
      businessId,
      'OWNER_PREVIEW',
      requiredReplyCompletionTokens(
        24,
        question.length,
        customerRequestSegments(question).length,
      ) + activeVerificationCompletionLimit(),
    );
    if (!attempt) return null;
    const usage: PortfolioAiUsage = {
      providerCalls: 0,
      meteredCalls: 0,
      promptTokens: 0,
      completionTokens: 0,
      costReportedCalls: 0,
      providerCostCredits: 0,
    };
    try {
      return await run((call) => {
        if (call.dispatched !== false) usage.providerCalls += 1;
        if (call.stage === 'business_reply_verification') {
          usage.verificationOutcome = call.outcome;
          usage.verificationDurationMs = call.durationMs;
        } else {
          usage.generationOutcome = call.outcome;
          usage.generationDurationMs = call.durationMs;
        }
        if (!call.usage) return;
        usage.meteredCalls += 1;
        usage.promptTokens += call.usage.prompt_tokens;
        usage.completionTokens += call.usage.completion_tokens;
        if (call.usage.cost != null) {
          usage.costReportedCalls += 1;
          usage.providerCostCredits += call.usage.cost;
        }
      });
    } finally {
      await finishPortfolioAiAttempt(
        this.database.client,
        businessId,
        attempt,
        usage,
      );
    }
  }

  private async previewBusinessAnswer(
    businessId: string,
    question: string,
    facts: BusinessFact[],
  ) {
    return this.previewWithBudget(businessId, question, (report) =>
      selectBusinessAnswer(question, facts, [], report),
    );
  }

  private async previewWorkflowAnswer(
    businessId: string,
    question: string,
    canonicalOutcome: string,
    facts: BusinessFact[],
  ) {
    return this.previewWithBudget(businessId, question, (report) =>
      selectWorkflowAnswer(question, canonicalOutcome, facts, [], report),
    );
  }

  async get(
    businessId: string,
    role: string,
  ): Promise<BusinessAssistantConfig> {
    requireOwner(role);
    const saved = await this.database.client.portfolioAssistant.findUnique({
      where: { clinicId: businessId },
    });
    let catalogReady = false;
    if (saved?.aiEnabled && !saved.intentIndexRequestedAt) {
      // A stale source hash must never make the dashboard claim AI learned
      // the latest business policy. This uses the same published fact builder
      // as live customer answers and the indexing worker.
      const business = await this.database.client.clinic.findUnique({
        where: { id: businessId },
        select: publicBusinessSelect,
      });
      if (business) {
        const { profile, meetingTypes } = publicBusinessView(business);
        const parsedItems = z
          .array(businessAssistantItemSchema)
          .safeParse(saved.itemsJson);
        const facts = buildBusinessFacts(
          parsedItems.success ? parsedItems.data : [],
          profile,
          meetingTypes,
          saved.businessInstructions,
        );
        catalogReady =
          validPublishedIntentCatalog(saved.intentCatalogJson, facts) !== null;
      }
    }
    return businessAssistantConfigSchema.parse({
      businessId,
      aiEnabled: saved?.aiEnabled ?? false,
      leadAnalysisEnabled: saved?.leadAnalysisEnabled ?? false,
      aiAvailable: isOpenRouterConfigured(),
      intentLearningStatus:
        saved?.aiEnabled !== true
          ? 'DISABLED'
          : saved.intentIndexRequestedAt
            ? saved.intentIndexLastError
              ? 'RETRYING'
              : 'UPDATING'
            : catalogReady
              ? 'READY'
              : 'NOT_COMPILED',
      welcomeText:
        saved?.welcomeText ?? defaultBusinessAssistantText.welcomeText,
      fallbackText:
        saved?.fallbackText ?? defaultBusinessAssistantText.fallbackText,
      businessInstructions: saved?.businessInstructions ?? '',
      responseTargetMinutes: saved?.responseTargetMinutes ?? null,
      handoffEmailEnabled: saved?.handoffEmailEnabled ?? false,
      items: saved?.itemsJson ?? [],
      updatedAt: (saved?.updatedAt ?? new Date()).toISOString(),
    });
  }

  /**
   * Preview the same customer-facing policy as the outbound worker.
   * The built-in preview is a transaction-free state simulator. It never
   * dispatches messages or mutates customer state.
   */
  async preview(
    businessId: string,
    role: string,
    raw: unknown,
  ): Promise<BusinessAssistantPreviewResponse> {
    const result = await this.previewDeterministic(businessId, role, raw);
    const { question, draft } =
      businessAssistantPreviewRequestSchema.parse(raw);
    if (result.intent === 'WELCOME') return result;

    const ownerAuthoredFallback =
      draft.fallbackText !== defaultBusinessAssistantText.fallbackText
        ? draft.fallbackText
        : null;
    const nothingSent =
      'No automatic customer message is sent. The business owner needs to reply in Inbox.';
    // An answer can be verified AND still require the owner to confirm a
    // detail. Never discard a verified partial answer just because it has a
    // durable handoff requirement.
    if (result.source === 'AI_MATCH') return result;
    if (result.handoff === true) {
      return {
        ...result,
        source: 'FALLBACK',
        reply: ownerAuthoredFallback ?? nothingSent,
        handoff: true,
      };
    }
    // Signed interactive FAQ selections are already exact owner-published
    // text. Free-text FAQ questions must still pass complete AI intent review.
    if (
      result.source === 'SAVED_ANSWER' &&
      /^(?:portfolio:answer:|\d+[.)]?$)/iu.test(question.trim())
    )
      return result;
    const workflow = result.source === 'BUILT_IN';
    if (!draft.aiEnabled || !isOpenRouterConfigured()) {
      if (workflow) {
        return {
          ...result,
          source: 'FALLBACK',
          reply: ownerAuthoredFallback ?? nothingSent,
          handoff: true,
        };
      }
      // Owner-selected structured FAQ buttons remain direct exact answers,
      // but free-text questions cannot silently bypass the multi-intent
      // checker when AI is disabled; show owner review instead.
      return {
        ...result,
        source: 'FALLBACK',
        reply: ownerAuthoredFallback ?? nothingSent,
        handoff: true,
      };
    }
    // Preview the same published facts as the live worker when a customer
    // asks about pricing/services alongside a calendar or inquiry step.
    // The canonical workflow result remains the only source of booking state.
    const published = await this.database.client.clinic.findUnique({
      where: { id: businessId },
      select: publicBusinessSelect,
    });
    const knowledge = published ? publicBusinessView(published) : null;
    const facts = knowledge
      ? buildBusinessFacts(
          draft.items,
          knowledge.profile,
          knowledge.meetingTypes,
          draft.businessInstructions ?? '',
        )
      : [];
    const generated = workflow
      ? await this.previewWorkflowAnswer(
          businessId,
          question,
          result.reply,
          facts,
        )
      : await this.previewBusinessAnswer(businessId, question, facts);
    return generated
      ? {
          ...result,
          source: 'AI_MATCH',
          reply: generated.reply,
          evidence: generated.evidence,
          ...(generated.missingTopics?.length
            ? { missingTopics: generated.missingTopics }
            : {}),
          ...(generated.ownerFollowUpRequired
            ? { ownerFollowUpRequired: true }
            : {}),
          handoff:
            generated.ownerFollowUpRequired === true ||
            (generated.missingTopics?.length ?? 0) > 0,
        }
      : {
          ...result,
          source: 'FALLBACK',
          reply: ownerAuthoredFallback ?? nothingSent,
          handoff: true,
        };
  }

  /** Read-only business workflow simulation; its canned draft is never sent. */
  private async previewDeterministic(
    businessId: string,
    role: string,
    raw: unknown,
  ): Promise<BusinessAssistantPreviewResponse> {
    requireOwner(role);
    const parsed = businessAssistantPreviewRequestSchema.safeParse(raw);
    if (!parsed.success)
      throw new BadRequestException(z.treeifyError(parsed.error));

    const { question, draft, inquiryStage, booking, includeSampleMeeting } =
      parsed.data;
    const business = await this.database.client.clinic.findUnique({
      where: { id: businessId },
      select: publicBusinessSelect,
    });
    if (!business) throw new NotFoundException('Business not found.');
    const { profile, meetingTypes, timezone, policy, bookable } =
      publicBusinessView(business);
    const now = new Date();
    const preference = parseBookingPreference(question, now, timezone);
    const aiEnabled = draft.aiEnabled === true && isOpenRouterConfigured();
    const inMenu = inquiryStage === undefined && booking === undefined;
    const bookingIntakeStage =
      booking && isBookingIntakeStage(booking.stage)
        ? booking.stage
        : undefined;
    const route = routePortfolioInput(question, profile, meetingTypes, draft, {
      inMenu,
      exactFaqOnly:
        inquiryStage !== undefined || bookingIntakeStage !== undefined,
      aiEnabled,
      preference,
    });
    const { intent, handoff } = route;
    if (isAssistantIdentityQuestion(question)) {
      return {
        source: 'BUILT_IN',
        intent: 'WELCOME',
        handoff: false,
        reply: assistantWelcome(profile.name),
        ...(booking ? { booking } : {}),
        ...(inquiryStage ? { inquiryStage } : {}),
      };
    }
    if (
      intent === 'WELCOME' &&
      !['menu', 'portfolio:menu', 'start'].includes(
        question.trim().toLowerCase(),
      )
    ) {
      return {
        source: 'BUILT_IN',
        intent: 'WELCOME',
        handoff: false,
        reply:
          draft.welcomeText !== defaultBusinessAssistantText.welcomeText
            ? draft.welcomeText
            : assistantWelcome(profile.name),
        ...(booking ? { booking } : {}),
        ...(inquiryStage ? { inquiryStage } : {}),
      };
    }
    const explicitBook = ['book', 'portfolio:book'].includes(
      question.toLowerCase(),
    );
    if (intent === 'BOOK' && (inMenu || explicitBook)) {
      const entry = bookable
        ? await bookingEntry(
            meetingTypes,
            route.naturalBooking,
            route.text,
            timezone,
            preference,
            (meetingTypeId, date) =>
              this.meetings.slots(businessId, { meetingTypeId, date }),
          )
        : null;
      return {
        source: 'BUILT_IN',
        reply: entry?.reply ?? route.text,
        intent,
        handoff,
        ...(entry
          ? { booking: entry.state }
          : { inquiryStage: 'INQUIRY_NAME' as const }),
      };
    }
    if (
      inquiryStage &&
      !['WELCOME', 'TALK_TO_OWNER', 'MY_BOOKINGS'].includes(intent)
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
        // A validated inquiry creates an Inbox case; it does not require
        // switching the whole WhatsApp conversation to HUMAN mode.
        handoff: false,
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
    if (
      booking &&
      !['WELCOME', 'TALK_TO_OWNER', 'MY_BOOKINGS'].includes(intent)
    ) {
      if (
        question.toLowerCase() === 'cancel' &&
        booking.stage !== 'BOOKING_ACTION' &&
        booking.stage !== 'CANCEL_CONFIRM'
      ) {
        return {
          source: 'BUILT_IN',
          reply: closedPortfolioFormReply,
          intent,
          handoff: false,
        };
      }
      if (['SERVICES', 'BUSINESS_INFO', 'CUSTOM'].includes(intent)) {
        return {
          source: intent === 'CUSTOM' ? 'SAVED_ANSWER' : 'BUILT_IN',
          reply: bookingIntakeStage
            ? route.text + '\n\n' + bookingIntakeReminder(bookingIntakeStage)
            : route.text,
          intent,
          handoff: false,
          booking,
          ...(route.evidence ? { evidence: [route.evidence] } : {}),
        };
      }
      const interruption = bookingIntakeStage
        ? bookingIntakeInterruption(bookingIntakeStage, question, intent)
        : undefined;
      if (interruption)
        return {
          source: 'BUILT_IN',
          reply: interruption,
          intent,
          handoff: false,
          booking,
        };
      if (
        !bookingIntakeStage &&
        ['TYPE', 'DATE', 'SLOT'].includes(booking.stage) &&
        aiEnabled &&
        intent === 'UNKNOWN' &&
        (booking.stage === 'TYPE' || preference === null) &&
        looksLikeQuestion(question)
      ) {
        const facts = buildBusinessFacts(
          draft.items,
          profile,
          meetingTypes,
          draft.businessInstructions ?? '',
        );
        const answer =
          booking.stage === 'DATE'
            ? await this.previewWorkflowAnswer(
                businessId,
                question,
                bookingDatePrompt,
                facts,
              )
            : await this.previewBusinessAnswer(businessId, question, facts);
        return answer
          ? {
              source: 'AI_MATCH',
              ...answer,
              intent,
              handoff:
                answer.ownerFollowUpRequired === true ||
                (answer.missingTopics?.length ?? 0) > 0,
              booking,
            }
          : {
              source: 'FALLBACK',
              reply:
                'No automatic customer message is sent. The business owner needs to reply in Inbox.',
              intent,
              handoff: true,
              booking,
            };
      }
      return {
        source: 'BUILT_IN',
        intent,
        handoff: false,
        ...(await previewBookingTurn({
          booking,
          question,
          now,
          timezone,
          meetingTypes,
          bookingMode: policy?.mode,
          bookable,
          preference,
          bookingMenu: buildPortfolioMenuReply(
            'book',
            profile,
            meetingTypes,
            draft,
          ).text,
          slots: (meetingTypeId, date) =>
            this.meetings.slots(businessId, { meetingTypeId, date }),
        })),
      };
    }
    if (intent === 'CUSTOM')
      return {
        source: 'SAVED_ANSWER',
        reply: route.text,
        intent,
        handoff,
        ...(route.evidence ? { evidence: [route.evidence] } : {}),
      };
    if (intent === 'MY_BOOKINGS') {
      const sampleType = meetingTypes[0];
      if (includeSampleMeeting && sampleType) {
        const startsAt = new Date(now.getTime() + 7 * 86_400_000);
        const sampleMeeting = {
          startsAt: startsAt.toISOString(),
          endsAt: new Date(
            startsAt.getTime() + sampleType.durationMinutes * 60_000,
          ).toISOString(),
          status: 'CONFIRMED' as const,
          meetingTypeId: sampleType.id,
        };
        return {
          source: 'BUILT_IN',
          reply: portfolioBookingsList(
            [{ startsAt, status: sampleMeeting.status }],
            timezone,
          ),
          scenario: 'CUSTOMER_WITH_SAMPLE_BOOKING',
          intent,
          handoff,
          booking: { stage: 'BOOKINGS', sampleMeeting },
        };
      }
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
      const answer = await this.previewBusinessAnswer(
        businessId,
        question,
        buildBusinessFacts(
          draft.items,
          profile,
          meetingTypes,
          draft.businessInstructions ?? '',
        ),
      );
      if (answer)
        return {
          source: 'AI_MATCH',
          ...answer,
          intent,
          handoff:
            answer.ownerFollowUpRequired === true ||
            (answer.missingTopics?.length ?? 0) > 0,
        };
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
    const saved = await withTenantTransaction(
      this.database.client,
      businessId,
      async (tx) => {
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
        const effectiveAi =
          parsed.data.aiEnabled ?? previous?.aiEnabled ?? false;
        // Owner publication is the existing approval boundary. Legacy tenants
        // may keep their current setup; a ready tenant cannot silently lose it.
        if (
          effectiveAi &&
          parsed.data.fallbackText ===
            defaultBusinessAssistantText.fallbackText &&
          (previous?.aiEnabled !== true ||
            previous.fallbackText.trim() !==
              defaultBusinessAssistantText.fallbackText)
        ) {
          throw new BadRequestException(
            'Publish your own recovery message before enabling AI replies.',
          );
        }
        const effectiveLeads =
          parsed.data.leadAnalysisEnabled ??
          previous?.leadAnalysisEnabled ??
          false;
        if (effectiveLeads && !effectiveAi)
          throw new BadRequestException(
            'Turn on AI replies before enabling automatic lead analysis.',
          );
        const saved = await tx.portfolioAssistant.upsert({
          where: { clinicId: businessId },
          create: {
            clinicId: businessId,
            aiEnabled: parsed.data.aiEnabled ?? false,
            leadAnalysisEnabled: parsed.data.leadAnalysisEnabled ?? false,
            welcomeText: parsed.data.welcomeText,
            fallbackText: parsed.data.fallbackText,
            businessInstructions: parsed.data.businessInstructions ?? '',
            responseTargetMinutes: parsed.data.responseTargetMinutes ?? null,
            handoffEmailEnabled: parsed.data.handoffEmailEnabled ?? false,
            itemsJson: parsed.data.items,
            intentIndexRequestedAt: new Date(),
            intentIndexNextAttemptAt: new Date(),
          },
          update: {
            ...(parsed.data.aiEnabled === undefined
              ? {}
              : { aiEnabled: parsed.data.aiEnabled }),
            ...(parsed.data.leadAnalysisEnabled === undefined
              ? {}
              : { leadAnalysisEnabled: parsed.data.leadAnalysisEnabled }),
            welcomeText: parsed.data.welcomeText,
            fallbackText: parsed.data.fallbackText,
            ...(parsed.data.businessInstructions === undefined
              ? {}
              : { businessInstructions: parsed.data.businessInstructions }),
            ...(parsed.data.responseTargetMinutes === undefined
              ? {}
              : { responseTargetMinutes: parsed.data.responseTargetMinutes }),
            ...(parsed.data.handoffEmailEnabled === undefined
              ? {}
              : { handoffEmailEnabled: parsed.data.handoffEmailEnabled }),
            itemsJson: parsed.data.items,
            intentIndexRequestedAt: new Date(),
            intentIndexNextAttemptAt: new Date(),
            intentIndexClaimedAt: null,
            intentIndexWorkJson: {},
            intentIndexAttempts: 0,
            intentIndexLastError: null,
          },
        });
        const after = businessAssistantConfigSchema.parse({
          businessId,
          aiEnabled: saved.aiEnabled,
          leadAnalysisEnabled: saved.leadAnalysisEnabled,
          aiAvailable: isOpenRouterConfigured(),
          intentLearningStatus: saved.aiEnabled ? 'UPDATING' : 'DISABLED',
          welcomeText: saved.welcomeText,
          fallbackText: saved.fallbackText,
          businessInstructions: saved.businessInstructions,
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
                  leadAnalysisEnabled: previous.leadAnalysisEnabled,
                  welcomeText: previous.welcomeText,
                  fallbackText: previous.fallbackText,
                  businessInstructions: previous.businessInstructions,
                  responseTargetMinutes: previous.responseTargetMinutes,
                  handoffEmailEnabled: previous.handoffEmailEnabled,
                  items: previous.itemsJson,
                },
          after: {
            ...parsed.data,
            aiEnabled: saved.aiEnabled,
            leadAnalysisEnabled: saved.leadAnalysisEnabled,
            responseTargetMinutes: saved.responseTargetMinutes ?? null,
            handoffEmailEnabled: saved.handoffEmailEnabled,
          },
          clinicId: businessId,
          entityId: businessId,
          entityType: 'BusinessAssistant',
          requestId: currentRequestId(),
        });
        return after;
      },
    );
    // Durable intent-index work was enqueued in the same PostgreSQL commit.
    // Publishing must never block on a model call.
    return saved;
  }
}
