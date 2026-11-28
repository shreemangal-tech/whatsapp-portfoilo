import { createHash } from 'node:crypto';
import {
  assistantIntroduction,
  assistantWelcome,
  parseContactName,
  isCustomerIdentityQuestion,
  savedCustomerIdentityOutcome,
} from '../portfolio/portfolio-contact-introduction.js';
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
  closestPreferredSlots,
  filterPreferredSlots,
  isAffirmativeBookingReply,
  parseBookingPreference,
  formatBookingPreference,
  isFutureBookingPreference,
} from '../portfolio/portfolio-booking-preference.js';
import { PortfolioInquiryService } from '../portfolio/portfolio-inquiry.service.js';
import {
  closedPortfolioFormReply,
  isPortfolioInquiryStage,
  looksLikeQuestion,
  isWorkflowHelpQuestion,
  meetingRequestCompanyPrompt,
  meetingRequestDatePrompt,
  meetingRequestDetailsPrompt,
  portfolioInquiryTurn,
} from '../portfolio/portfolio-inquiry-flow.js';
import { PortfolioMeetingsService } from '../portfolio/portfolio-meetings.service.js';
import {
  ambiguousBookingDatePrompt,
  ambiguousBookingSlotPrompt,
  bookingAvailabilityForDate,
  bookingDatePrompt,
  bookingEntry,
  bookingActionPrompt,
  bookingChangeDatePrompt,
  bookingChangeHelp,
  bookingChangeUnavailable,
  bookingConfirmPrompt,
  bookingIntakeInterruption,
  bookingIntakeReminder,
  bookingIntakeUnavailable,
  bookingSideQuestionFallback,
  bookingSlotUnavailable,
  closestBookingSlotsReply,
  invalidMeetingEmail,
  invalidMeetingName,
  invalidMeetingPurpose,
  isBookingIntakeStage,
  bookingManageUnavailable,
  bookingNumberPrompt,
  matchBookingTypeChoice,
  meetingEmailSchema,
  meetingNameSchema,
  meetingPurposeSchema,
  onlineBookingUnavailable,
  portfolioSlotList,
  portfolioBookingsList,
  portfolioCancelBookingPrompt,
  portfolioManageBookingPrompt,
  portfolioMoveBookingPrompt,
  requestMeetingEmail,
  requestMeetingPurpose,
  requestMeetingPurposeWithCompany,
  selectedMeetingSlotPrompt,
  bookingTypeSelected,
} from '../portfolio/portfolio-booking-conversation.js';
import {
  buildPortfolioMenuReply,
  classifyPortfolioMenuInput,
  inquiryStartPrompt,
  isAssistantIdentityQuestion,
  isPortfolioContactDetailsRequest,
  portfolioAiFallback,
  portfolioHandoffDueAt,
  publicBusinessView,
  routePortfolioInput,
} from '../portfolio/portfolio-whatsapp-menu.js';
import {
  extractExplicitCustomerFacts,
  isSavedRequirementQuestion,
  isSimpleCourtesyClose,
  conflictingMeridiemPrompt,
  meetingOfferDecision,
} from '../portfolio/portfolio-turn-repair.js';
import type { ProviderInboundContent } from '../whatsapp/provider/messaging-provider.js';
import type { OutboundMessageContent } from '../whatsapp/outbound/outbound-message.types.js';
import {
  customerMemorySchema,
  mergeCustomerMemory,
  type ContextualTurnPlan,
} from '../portfolio/portfolio-turn-planner.service.js';

const stateSchema = z.strictObject({
  flow: z.literal('BUSINESS_WHATSAPP_V1'),
  stage: z.enum([
    'MENU',
    'CONTACT_NAME',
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
    'INQUIRY_COMPANY',
    'INQUIRY_DATE',
    'INQUIRY_TOPIC',
    'INQUIRY_DETAILS',
  ]),
  bookingChoices: z.array(z.uuid()).max(10).optional(),
  bookingId: z.uuid().optional(),
  inquiryName: z.string().trim().min(1).max(120).optional(),
  inquiryCompany: z.string().trim().min(1).max(120).optional(),
  inquiryPreference: bookingPreferenceSchema.optional(),
  pendingQuestion: z.string().min(1).max(4096).optional(),
  customerMemory: customerMemorySchema.optional(),
  pendingOwnerTopics: z
    .array(
      z.strictObject({
        excerpt: z.string().trim().min(1).max(160),
        source: z.string().min(1).max(1000),
        createdAt: z.iso.datetime(),
      }),
    )
    .max(24)
    .optional(),
  // A decision requested by the bot is a durable workflow expectation, not
  // merely text in a recent-message transcript.
  fallbackCount: z.number().int().min(0).max(3).optional(),
  pendingOffer: z
    .strictObject({
      kind: z.literal('MEETING_REQUEST'),
      sourceMessageId: z.string().min(1).max(1000),
      expiresAt: z.iso.datetime(),
    })
    .optional(),
  answerQuestion: z
    .object({
      text: z.string().min(1).max(4096),
      source: z.string().min(1).max(1000),
    })
    .optional(),
  inquirySubject: z.string().trim().min(1).max(200).optional(),
  inquiryPurpose: z.enum(['MEETING']).optional(),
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

const SESSION_MS = 30 * 60_000;
const MEETING_OFFER_MS = 24 * 60 * 60_000;

function inputText(content: ProviderInboundContent): string {
  if (content.type === 'TEXT') return content.text.trim();
  if (content.type === 'BUTTON_REPLY' || content.type === 'LIST_REPLY') {
    return content.id.trim();
  }
  return '';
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
    turnPlan?: ContextualTurnPlan,
  ): Promise<{
    response?: OutboundMessageContent;
    status: 'PROCESSED';
    portfolioAiSource?: string;
    portfolioAiSideQuestion?: boolean;
    portfolioAiWorkflow?: boolean;
    portfolioWorkflowRecovery?: boolean;
    portfolioGreeting?: boolean;
    portfolioOwnerHandoffSource?: string;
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
      bookable,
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
      businessInstructions: assistantRow?.businessInstructions ?? '',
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

    let incoming = inputText(content);
    const patient = await tx.patient.findFirstOrThrow({
      where: {
        clinicId: conversation.clinicId,
        id: conversation.patientId,
        deletedAt: null,
      },
      select: { name: true, whatsappE164: true },
    });
    // Images, audio, documents and locations are not textual business facts.
    // Never pretend a text-only AI inspected their contents; create a durable,
    // owner-visible case and hand over without inventing a description.
    if (
      content.type !== 'TEXT' &&
      content.type !== 'BUTTON_REPLY' &&
      content.type !== 'LIST_REPLY'
    ) {
      if (!sourceMessageId) return { status: 'PROCESSED' };
      const subject =
        'Customer shared ' +
        content.type.toLowerCase() +
        ' requiring owner review';
      const messageDetails = [
        subject,
        'WhatsApp media/content type: ' + content.type,
        'caption' in content && typeof content.caption === 'string'
          ? 'Customer caption: ' + content.caption
          : '',
        'filename' in content && typeof content.filename === 'string'
          ? 'Filename: ' + content.filename
          : '',
      ]
        .filter(Boolean)
        .join('\n');
      await this.inquiries.recordInboundInTransaction(
        tx,
        conversation.clinicId,
        {
          sourceMessageId,
          customerPhone: patient.whatsappE164,
          ...(patient.name ? { customerName: patient.name } : {}),
          subject,
          receivedAt: occurredAt.toISOString(),
        },
        messageDetails,
      );
      // Owner review is not a manual takeover. Preserve BOT and any active
      // intake so the customer's next text can continue the conversation.
      await this.audit.record(tx, {
        action: 'BUSINESS_AI_OWNER_FOLLOWUP_SAVED',
        actorType: 'PATIENT',
        before: { mode: 'BOT' },
        after: {
          mode: 'BOT',
          reason: 'NON_TEXT_OWNER_REVIEW',
          source: sourceMessageId,
        },
        clinicId: conversation.clinicId,
        entityId: conversation.id,
        entityType: 'CONVERSATION',
        requestId: currentRequestId(),
      });
      return {
        status: 'PROCESSED',
      };
    }
    const previous = stateSchema.safeParse(conversation.botContextJson);
    const awaitingName =
      previous.success &&
      previous.data.stage === 'CONTACT_NAME' &&
      occurredAt.getTime() >= Date.parse(previous.data.updatedAt) &&
      occurredAt.getTime() - Date.parse(previous.data.updatedAt) < SESSION_MS;
    const asksOwnIdentity =
      content.type === 'TEXT' && isCustomerIdentityQuestion(incoming);
    const contact =
      !asksOwnIdentity &&
      patient.name === null &&
      !isSimpleCourtesyClose(incoming) &&
      (awaitingName ||
        ((!previous.success || previous.data.stage === 'MENU') &&
          /^(?:my name is|i am|i’m|i'm|this is)\s/iu.test(incoming))) &&
      content.type === 'TEXT'
        ? parseContactName(incoming)
        : null;
    if (contact && patient.name === null) {
      await this.saveCustomerName(tx, conversation, contact.name);
      const pendingQuestion = previous.success
        ? previous.data.pendingQuestion
        : undefined;
      if (contact.request) {
        const requestFacts = extractExplicitCustomerFacts(
          contact.request,
          sourceMessageId ?? 'contact-request',
          publicProfile.name,
        );
        const onlyCustomerFacts =
          Object.keys(requestFacts).length > 0 &&
          classifyPortfolioMenuInput(contact.request) === 'UNKNOWN' &&
          !looksLikeQuestion(contact.request);
        incoming =
          onlyCustomerFacts && pendingQuestion
            ? pendingQuestion
            : contact.request;
      } else {
        incoming = pendingQuestion ?? 'menu';
      }
    }
    const preference =
      content.type === 'TEXT'
        ? parseBookingPreference(incoming, occurredAt, timezone)
        : null;
    const stateAgeMs = previous.success
      ? occurredAt.getTime() - Date.parse(previous.data.updatedAt)
      : Infinity;
    // A delayed date reply only resumes an availability lookup. Slot picks
    // and confirmation actions still use the shorter interactive session.
    const resumesDateQuestion =
      previous.success &&
      previous.data.stage === 'DATE' &&
      preference !== null &&
      stateAgeMs < 24 * 60 * 60_000;
    const activeState =
      previous.success &&
      stateAgeMs >= 0 &&
      (stateAgeMs < SESSION_MS || resumesDateQuestion)
        ? previous.data
        : null;
    const initial: State = {
      flow: 'BUSINESS_WHATSAPP_V1',
      stage: 'MENU',
      updatedAt: occurredAt.toISOString(),
    };
    const skipName =
      awaitingName && /^(?:skip|no thanks|prefer not to say)$/iu.test(incoming);
    if (skipName) incoming = previous.data.pendingQuestion ?? 'menu';
    const normalized = incoming.toLowerCase();
    const numberReply = /^(\d+)[.)]?$/.exec(incoming)?.[1];
    let next = contact || skipName ? initial : (activeState ?? initial);
    const deferredQuestion =
      (contact || skipName) && incoming !== 'menu' && sourceMessageId
        ? { text: incoming, source: sourceMessageId }
        : undefined;
    let reply: string;
    let handoff = false;
    let handoffReason:
      | 'OWNER_REQUESTED'
      | 'INQUIRY_SUBMITTED'
      | 'BOOKING_CHANGE_HELP'
      | 'AI_FALLBACK'
      | undefined;
    let portfolioAiSource: string | undefined;
    let portfolioOwnerHandoffSource: string | undefined;
    let portfolioAiSideQuestion = false;
    let portfolioAiWorkflow = false;
    let recoverableWorkflow = false;
    let bookingConfirmationNoticeOnly = false;
    let meetingOfferCreated = false;
    const aiForQuestion =
      !!sourceMessageId &&
      parsedAssistant.success &&
      assistantRow?.aiEnabled === true &&
      isOpenRouterConfigured();
    const isMenu = next.stage === 'MENU' || next.stage === 'CONTACT_NAME';
    const pendingMeetingOffer =
      previous.success &&
      previous.data.stage === 'MENU' &&
      previous.data.pendingOffer?.kind === 'MEETING_REQUEST' &&
      Date.parse(previous.data.pendingOffer.expiresAt) > occurredAt.getTime()
        ? previous.data.pendingOffer
        : undefined;
    // The answer "yes" is meaningful only when this tenant/conversation has
    // an unexpired, persisted question from the assistant.
    const offerDecision =
      pendingMeetingOffer && next.stage === 'MENU' && content.type === 'TEXT'
        ? meetingOfferDecision(incoming)
        : null;
    const inquiryStage = isPortfolioInquiryStage(next.stage)
      ? next.stage
      : undefined;
    const bookingIntakeStage = isBookingIntakeStage(next.stage)
      ? next.stage
      : undefined;
    const intakePrompt = bookingIntakeStage
      ? bookingIntakeReminder(bookingIntakeStage)
      : undefined;
    const routedMenu = routePortfolioInput(
      incoming,
      publicProfile,
      types,
      assistant,
      {
        inMenu: isMenu,
        aiEnabled: aiForQuestion,
        exactFaqOnly: Boolean(inquiryStage ?? intakePrompt),
        preference,
      },
    );
    // A published FAQ's exact wording may itself require an owner to confirm
    // a discount/meeting or include other customer requests. Only verified
    // menu/button choices may use a direct answer; every free-text question
    // must go through the complete AI evidence + owner-handoff workflow.
    const freeTextFaqNeedsAi =
      aiForQuestion &&
      content.type === 'TEXT' &&
      routedMenu.intent === 'CUSTOM' &&
      !/^(?:portfolio:answer:|\d+[.)]?$)/iu.test(incoming.trim());
    // Planner may reclassify a free-text request; menu/button choices are
    // always handled by their exact signed UI identifiers. The model cannot
    // authorize a booking, only ask the validated workflow to start.
    const requestedPlanAction = turnPlan?.actions?.includes('BOOK')
      ? 'BOOK'
      : turnPlan?.actions?.includes('OWNER')
        ? 'OWNER'
        : turnPlan?.actions?.includes('INQUIRY')
          ? 'INQUIRY'
          : turnPlan?.intent;
    const asksSavedRequirement = isSavedRequirementQuestion(incoming);
    const proposedIntent =
      !asksOwnIdentity &&
      !asksSavedRequirement &&
      sourceMessageId &&
      assistantRow?.aiEnabled === true &&
      turnPlan?.clinicId === conversation.clinicId &&
      turnPlan.sourceMessageId === sourceMessageId &&
      (routedMenu.intent === 'UNKNOWN' || freeTextFaqNeedsAi) &&
      // A date or detail inside an active form must not restart a meeting.
      (isMenu || requestedPlanAction === 'OWNER') &&
      (requestedPlanAction === 'BOOK' ||
        requestedPlanAction === 'OWNER' ||
        requestedPlanAction === 'INQUIRY')
        ? requestedPlanAction === 'OWNER'
          ? 'TALK_TO_OWNER'
          : requestedPlanAction
        : undefined;
    const forcedMenuInput =
      offerDecision === 'ACCEPT' || proposedIntent === 'BOOK'
        ? 'portfolio:book'
        : proposedIntent === 'INQUIRY'
          ? 'inquiry'
          : proposedIntent === 'TALK_TO_OWNER'
            ? 'portfolio:owner'
            : null;
    const menu = forcedMenuInput
      ? {
          ...routedMenu,
          ...buildPortfolioMenuReply(
            forcedMenuInput,
            publicProfile,
            types,
            assistant,
          ),
        }
      : freeTextFaqNeedsAi
        ? { ...routedMenu, intent: 'UNKNOWN' as const, useMenuAi: true }
        : routedMenu;
    const intent =
      offerDecision === 'ACCEPT' ? 'BOOK' : (proposedIntent ?? menu.intent);
    const naturalBooking =
      routedMenu.naturalBooking ||
      proposedIntent === 'BOOK' ||
      offerDecision === 'ACCEPT';
    // Calendar and guided-form actions are validated by PostgreSQL workflows,
    // not by OpenRouter. Keep them available when AI wording is disabled or
    // its credentials are missing. The outbound worker will deliver only the
    // exact step produced by this signed, transactionally persisted workflow.
    // Customer-supplied facts are not business knowledge. Recognize only
    // explicit self-identification if model planning is off or unavailable.
    const explicitFacts = extractExplicitCustomerFacts(
      inputText(content),
      sourceMessageId ?? '',
      publicProfile.name,
      Boolean(
        pendingMeetingOffer &&
        previous.success &&
        previous.data.customerMemory?.requirement,
      ),
    );
    // A booking request alone is not the customer's project requirement.
    if (intent === 'BOOK') delete explicitFacts.requirement;
    const suppliedFacts =
      !asksOwnIdentity &&
      !asksSavedRequirement &&
      assistantRow?.aiEnabled === true &&
      turnPlan?.clinicId === conversation.clinicId &&
      turnPlan.sourceMessageId === sourceMessageId
        ? turnPlan.intent === 'RECALL_REQUIREMENT'
          ? {}
          : turnPlan.facts
        : undefined;
    const recallsRequirement =
      intent === 'UNKNOWN' &&
      (asksSavedRequirement ||
        (suppliedFacts !== undefined &&
          turnPlan?.intent === 'RECALL_REQUIREMENT'));
    const plannedBusinessQuestion =
      suppliedFacts !== undefined && turnPlan?.intent === 'KNOWLEDGE';
    const customerDetailsTurn =
      isMenu &&
      !plannedBusinessQuestion &&
      intent === 'UNKNOWN' &&
      (Boolean(explicitFacts.businessName ?? explicitFacts.requirement) ||
        (turnPlan?.intent === 'PROVIDE_DETAILS' &&
          Object.keys(suppliedFacts ?? {}).length > 0));
    const courtesyClose =
      next.stage === 'MENU' &&
      routedMenu.intent === 'UNKNOWN' &&
      (isSimpleCourtesyClose(incoming) ||
        (suppliedFacts !== undefined &&
          turnPlan?.intent === 'ACKNOWLEDGE' &&
          incoming.length <= 80 &&
          !looksLikeQuestion(incoming)));
    const workflowWithoutAi =
      !aiForQuestion &&
      !!sourceMessageId &&
      (recallsRequirement ||
        customerDetailsTurn ||
        offerDecision !== null ||
        courtesyClose ||
        intent === 'BOOK' ||
        intent === 'MY_BOOKINGS' ||
        intent === 'INQUIRY' ||
        intent === 'TALK_TO_OWNER' ||
        intent === 'SERVICES' ||
        intent === 'BUSINESS_INFO' ||
        (activeState !== null &&
          activeState.stage !== 'MENU' &&
          activeState.stage !== 'CONTACT_NAME'));
    const remembered = mergeCustomerMemory(
      mergeCustomerMemory(
        previous.success ? previous.data.customerMemory : undefined,
        explicitFacts,
      ),
      assistantRow?.aiEnabled === true ? suppliedFacts : undefined,
    );
    const normalizedProviderName = publicProfile.name
      .normalize('NFKC')
      .toLocaleLowerCase('en')
      .replace(/\s+/gu, ' ')
      .trim();
    if (
      remembered.businessName?.value
        .normalize('NFKC')
        .toLocaleLowerCase('en')
        .replace(/\s+/gu, ' ')
        .trim() === normalizedProviderName
    ) {
      delete remembered.businessName;
    }
    const knownCustomerName =
      contact?.name ?? remembered.customerName?.value ?? patient.name ?? null;
    const knownCompany = remembered.businessName?.value ?? null;
    const intakeInterruption = bookingIntakeStage
      ? bookingIntakeInterruption(bookingIntakeStage, incoming, intent)
      : undefined;
    const findBookingSlots = (meetingTypeId: string, date: string) =>
      this.meetings.slots(conversation.clinicId, { meetingTypeId, date }, tx);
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

    let silentCourtesy = false;
    let introductionOnly = false;
    const firstContact =
      knownCustomerName === null && conversation.botState === 'IDLE';
    // Without AI, only validated operational steps, greetings and exact
    // owner-authored FAQ answers may proceed automatically.
    if (
      firstContact &&
      !contact &&
      // A new customer may ask a fact without sharing their name. Ask for
      // identity only when a real meeting/inquiry needs it, never for FAQs.
      intent === 'BOOK' &&
      !isPortfolioContactDetailsRequest(incoming) &&
      content.type === 'TEXT' &&
      incoming.length <= 600
    ) {
      next = {
        ...initial,
        stage: 'CONTACT_NAME',
        ...(incoming.length > 0 ? { pendingQuestion: incoming } : {}),
      };
      reply = assistantIntroduction(publicProfile.name);
      introductionOnly = true;
    } else if ((contact || skipName) && incoming === 'menu') {
      next = initial;
      reply = assistantWelcome(publicProfile.name);
      introductionOnly = true;
    } else if (awaitingName && intent === 'WELCOME') {
      next = activeState ?? initial;
      reply = assistantIntroduction(publicProfile.name);
      introductionOnly = true;
    } else if (asksOwnIdentity && sourceMessageId) {
      recoverableWorkflow = true;
      // Only this contact's previously saved identity can answer the question.
      // The turn must neither fill a form field nor restart a booking.
      reply = savedCustomerIdentityOutcome(
        previous.success
          ? (previous.data.customerMemory?.customerName?.value ?? patient.name)
          : patient.name,
      );
      portfolioAiSource = sourceMessageId;
      portfolioAiWorkflow = true;
    } else if (recallsRequirement && sourceMessageId) {
      recoverableWorkflow = true;
      const savedRequirement = previous.success
        ? (previous.data.customerMemory?.requirement?.value ??
          previous.data.customerMemory?.serviceInterest?.value)
        : undefined;
      reply = savedRequirement
        ? `You mentioned “${savedRequirement}”.`
        : 'I don’t have the project details yet. What would you like to build?';
      portfolioAiSource = sourceMessageId;
      portfolioAiWorkflow = true;
    } else if (isAssistantIdentityQuestion(incoming)) {
      reply = assistantWelcome(publicProfile.name);
      introductionOnly = true;
    } else if (
      awaitingName &&
      !contact &&
      intent === 'UNKNOWN' &&
      !looksLikeQuestion(incoming)
    ) {
      next = activeState ?? initial;
      reply = assistantIntroduction(publicProfile.name);
      introductionOnly = true;
    } else if (
      !aiForQuestion &&
      !workflowWithoutAi &&
      intent !== 'WELCOME' &&
      !(
        intent === 'CUSTOM' &&
        !!menu.evidence &&
        !inquiryStage &&
        !bookingIntakeStage
      )
    ) {
      next = initial;
      if (intent !== 'TALK_TO_OWNER' && sourceMessageId) {
        // Never say the owner has the question unless it has been durably
        // recorded in the tenant's inbox. This transaction is the same one
        // that accepts the signed Meta webhook and queues the reply.
        await this.inquiries.recordInboundInTransaction(
          tx,
          conversation.clinicId,
          {
            sourceMessageId,
            customerPhone: await customerPhone(),
            ...(patient.name ? { customerName: patient.name } : {}),
            subject: incoming.slice(0, 500),
            receivedAt: occurredAt.toISOString(),
          },
          incoming,
        );
        const configuredFallback = assistantRow?.fallbackText.trim();
        reply = configuredFallback?.length
          ? configuredFallback
          : defaultBusinessAssistantText.fallbackText;
        portfolioAiSource = sourceMessageId;
        portfolioAiWorkflow = true;
      } else {
        reply = '';
        handoff = true;
        handoffReason =
          intent === 'TALK_TO_OWNER' ? 'OWNER_REQUESTED' : 'AI_FALLBACK';
      }
    } else if (offerDecision === 'DECLINE') {
      next = initial;
      reply =
        'No problem. I have kept your project details. You can ask about our services or request a meeting whenever you are ready.';
      portfolioAiSource = sourceMessageId;
      portfolioAiWorkflow = true;
    } else if (courtesyClose) {
      // A completed request followed by thanks is not another inquiry.
      // Keep the saved state intact and do not generate a lengthy bot reply.
      silentCourtesy = true;
      reply = '';
    } else if (customerDetailsTurn && sourceMessageId) {
      recoverableWorkflow = true;
      // Do not send this customer statement through the FAQ verifier. It is
      // the user's own requirements, not a question about published facts.
      // Save an owner-visible lead only after the signed webhook is committed.
      const requirement = (remembered.requirement ?? remembered.serviceInterest)
        ?.value;
      if (remembered.businessName || requirement) {
        await this.inquiries.recordInboundInTransaction(
          tx,
          conversation.clinicId,
          {
            sourceMessageId,
            customerPhone: await customerPhone(),
            ...(knownCustomerName ? { customerName: knownCustomerName } : {}),
            subject: incoming.slice(0, 500),
            receivedAt: occurredAt.toISOString(),
          },
          incoming,
        );
      }
      next = initial;
      meetingOfferCreated = true;
      const company = remembered.businessName?.value;
      const companyContext = company ? ` for ${company}` : '';
      reply = requirement
        ? `Thanks for sharing the project details${companyContext}. What would you like the project to achieve? You can also request a meeting.`
        : company
          ? `Thanks for sharing the details for ${company}. Is there anything else you’d like us to know? You can also request a meeting.`
          : 'Thanks for sharing those details. What would you like help with next? You can also request a meeting.';
      if (
        pendingMeetingOffer &&
        explicitFacts.requirement?.value === incoming.trim()
      ) {
        reply =
          'Which features would you like to start with? You can also request a meeting.';
      }
      portfolioAiSource = sourceMessageId;
      portfolioAiWorkflow = true;
    } else if (intent === 'TALK_TO_OWNER' && sourceMessageId) {
      recoverableWorkflow = true;
      // A customer asking to contact the owner creates a durable, owner-visible
      // case. It is NOT a staff takeover: the customer must still be able to
      // send an appointment request later without manually resuming the bot.
      await this.inquiries.recordInboundInTransaction(
        tx,
        conversation.clinicId,
        {
          sourceMessageId,
          customerPhone: await customerPhone(),
          ...(patient.name ? { customerName: patient.name } : {}),
          subject: 'Customer requested contact with the owner',
          receivedAt: occurredAt.toISOString(),
        },
        incoming,
      );
      next = initial;
      reply = 'I’ve passed your request to the owner. They can reply here.';
      portfolioAiSource = sourceMessageId;
      portfolioAiWorkflow = true;
    } else if (intent === 'WELCOME' || intent === 'TALK_TO_OWNER') {
      // A casual Hello during an active booking must not discard the
      // collected company, date or slot. MENU remains an explicit reset.
      if (
        intent !== 'WELCOME' ||
        isMenu ||
        ['menu', 'portfolio:menu', 'start'].includes(normalized)
      ) {
        next = initial;
      }
      // HI is a short greeting. The owner may replace it; the shipped menu
      // default is not a personalized welcome. MENU still lists options.
      reply =
        intent === 'WELCOME' &&
        !['menu', 'portfolio:menu', 'start'].includes(normalized)
          ? assistantRow?.welcomeText &&
            assistantRow.welcomeText !==
              defaultBusinessAssistantText.welcomeText
            ? assistantRow.welcomeText
            : assistantWelcome(publicProfile.name)
          : menu.text;
      handoff = menu.handoff;
      if (handoff) handoffReason = 'OWNER_REQUESTED';
    } else if (
      intent === 'BOOK' &&
      (isMenu ||
        proposedIntent === 'BOOK' ||
        ['book', 'portfolio:book'].includes(normalized))
    ) {
      recoverableWorkflow = true;
      const onlineBooking = bookable;
      const knownName = knownCustomerName;
      const hasPreferredTime =
        preference !== null &&
        preference !== 'AMBIGUOUS' &&
        preference.from !== undefined &&
        preference.until !== undefined &&
        isFutureBookingPreference(preference, occurredAt, timezone);
      const hasAdditionalOwnerOrInquiryAction =
        isMenu &&
        Boolean(sourceMessageId) &&
        assistantRow?.aiEnabled === true &&
        turnPlan?.clinicId === conversation.clinicId &&
        turnPlan.sourceMessageId === sourceMessageId &&
        (turnPlan.actions?.some(
          (action) => action === 'OWNER' || action === 'INQUIRY',
        ) ??
          false);
      if (
        !onlineBooking &&
        sourceMessageId &&
        offerDecision !== 'ACCEPT' &&
        !hasAdditionalOwnerOrInquiryAction
      ) {
        await this.inquiries.recordInboundInTransaction(
          tx,
          conversation.clinicId,
          {
            sourceMessageId,
            customerPhone: await customerPhone(),
            ...(knownName ? { customerName: knownName } : {}),
            subject: 'Meeting request (booking timings not configured)',
            receivedAt: occurredAt.toISOString(),
          },
          incoming,
        );
      }
      const entry = onlineBooking
        ? await bookingEntry(
            types,
            naturalBooking,
            menu.text,
            timezone,
            preference,
            findBookingSlots,
          )
        : null;
      next = entry
        ? { ...initial, ...entry.state }
        : {
            ...initial,
            // Inquiry-only or unscheduled businesses can still capture a meeting request.
            stage: !knownName
              ? 'INQUIRY_NAME'
              : !knownCompany
                ? 'INQUIRY_COMPANY'
                : hasPreferredTime
                  ? 'INQUIRY_DETAILS'
                  : 'INQUIRY_DATE',
            inquiryPurpose: 'MEETING',
            inquirySubject: 'Meeting request',
            ...(knownName ? { inquiryName: knownName } : {}),
            ...(knownCompany ? { inquiryCompany: knownCompany } : {}),
            ...(hasPreferredTime ? { inquiryPreference: preference } : {}),
          };
      const connectNotice = `Online booking timings are not configured yet, so you can leave a meeting request for the owner to review.`;
      const stepPrompt = !knownName
        ? inquiryStartPrompt
        : !knownCompany
          ? meetingRequestCompanyPrompt
          : hasPreferredTime
            ? meetingRequestDetailsPrompt
            : meetingRequestDatePrompt;
      reply = entry?.reply ?? `${connectNotice}\n\n${stepPrompt}`;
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
      reply = portfolioBookingsList(bookings, timezone);
    } else if (intent === 'INQUIRY' && !inquiryStage) {
      recoverableWorkflow = true;
      next = { ...initial, stage: 'INQUIRY_NAME' };
      reply = menu.text;
    } else if (
      normalized === 'cancel' &&
      !['MENU', 'BOOKING_ACTION', 'CANCEL_CONFIRM'].includes(next.stage)
    ) {
      next = initial;
      reply = closedPortfolioFormReply;
    } else if (inquiryStage) {
      recoverableWorkflow =
        !['SERVICES', 'BUSINESS_INFO', 'CUSTOM'].includes(intent) &&
        (!looksLikeQuestion(incoming) || isWorkflowHelpQuestion(incoming));
      const meetingRequest = next.inquiryPurpose === 'MEETING';
      const validNewTime =
        preference &&
        preference !== 'AMBIGUOUS' &&
        preference.from !== undefined &&
        preference.until !== undefined &&
        isFutureBookingPreference(preference, occurredAt, timezone);
      const isTimeCorrection =
        meetingRequest &&
        inquiryStage === 'INQUIRY_DETAILS' &&
        (validNewTime === true ||
          preference === 'AMBIGUOUS' ||
          /(?:\d{4}-\d{2}-\d{2}|(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec))|\d{1,2}\s*(?:am|pm)\b|\b(?:tomorrow|today|yesterday|kal)\b/iu.test(
            incoming,
          )) &&
        /^(?:actually|instead|change|make it|not|no[, ]|tomorrow|today|next|\d{4}-)/iu.test(
          incoming,
        );
      if (isTimeCorrection && validNewTime) {
        next = { ...next, inquiryPreference: preference };
        reply = meetingRequestDetailsPrompt;
      } else if (isTimeCorrection) {
        next = { ...next, stage: 'INQUIRY_DATE' };
        reply = meetingRequestDatePrompt;
      } else {
        const turn = portfolioInquiryTurn(
          inquiryStage,
          incoming,
          content.type === 'TEXT',
          menu,
          meetingRequest,
        );
        reply = turn.reply;
        if (turn.stage === 'INQUIRY_TOPIC' && inquiryStage === 'INQUIRY_NAME') {
          const suppliedName =
            sourceMessageId &&
            remembered.customerName?.source === sourceMessageId
              ? remembered.customerName.value
              : incoming;
          if (patient.name === null)
            await this.saveCustomerName(tx, conversation, suppliedName);
          if (sourceMessageId)
            remembered.customerName = {
              value: suppliedName,
              source: sourceMessageId,
            };
          next = meetingRequest
            ? {
                ...next,
                stage: next.inquiryCompany
                  ? next.inquiryPreference
                    ? 'INQUIRY_DETAILS'
                    : 'INQUIRY_DATE'
                  : 'INQUIRY_COMPANY',
                inquiryName: suppliedName,
              }
            : { ...initial, stage: turn.stage, inquiryName: suppliedName };
          if (meetingRequest)
            reply = next.inquiryCompany
              ? next.inquiryPreference
                ? meetingRequestDetailsPrompt
                : meetingRequestDatePrompt
              : meetingRequestCompanyPrompt;
        } else if (
          turn.stage === 'INQUIRY_DETAILS' &&
          inquiryStage === 'INQUIRY_TOPIC'
        ) {
          next = { ...next, stage: turn.stage, inquirySubject: incoming };
        } else if (
          turn.stage === 'MENU' &&
          (!next.inquiryName || !next.inquirySubject)
        ) {
          next = initial;
          reply = 'Reply INQUIRY to start again.';
        } else if (
          turn.stage === 'MENU' &&
          next.inquiryName &&
          next.inquirySubject
        ) {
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
              details:
                meetingRequest && next.inquiryCompany && next.inquiryPreference
                  ? [
                      `Company: ${next.inquiryCompany}`,
                      `Preferred: ${formatBookingPreference(next.inquiryPreference)} (${timezone}; not confirmed)`,
                      `Purpose: ${incoming}`,
                    ].join('\n')
                  : incoming,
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
          // The signed inquiry now exists in PostgreSQL. Deliver its receipt
          // through the verified workflow worker; do not suppress it by moving
          // this conversation to HUMAN before Meta has acknowledged the reply.
          // The owner sees the case in Inquiries/Leads without a fake takeover.
          handoff = false;
        }
      }
    } else if (
      intent === 'SERVICES' ||
      intent === 'BUSINESS_INFO' ||
      intent === 'CUSTOM'
    ) {
      const meetingStep =
        next.stage === 'INQUIRY_COMPANY'
          ? meetingRequestCompanyPrompt
          : next.stage === 'INQUIRY_DATE'
            ? meetingRequestDatePrompt
            : undefined;
      const stepPrompt = intakePrompt ?? meetingStep;
      reply = menu.text + (stepPrompt ? '\n\n' + stepPrompt : '');
    } else if (
      next.stage === 'INQUIRY_COMPANY' &&
      next.inquiryPurpose === 'MEETING'
    ) {
      recoverableWorkflow = true;
      if (
        preference &&
        preference !== 'AMBIGUOUS' &&
        preference.from !== undefined &&
        preference.until !== undefined &&
        isFutureBookingPreference(preference, occurredAt, timezone)
      ) {
        // Dates given before the company name are not mistaken for a name.
        next = { ...next, inquiryPreference: preference };
        reply = meetingRequestCompanyPrompt;
      } else if (
        content.type !== 'TEXT' ||
        incoming.length < 2 ||
        incoming.length > 120 ||
        !/[\p{L}]/u.test(incoming) ||
        /[\w.+-]+@[\w.-]+\.[a-z]{2,}/iu.test(incoming) ||
        /^(?:\+?[\d\s().-]{8,}|\d{4}-\d{2}-\d{2}.*)$/u.test(incoming) ||
        intent !== 'UNKNOWN' ||
        looksLikeQuestion(incoming) ||
        ['help', 'skip', 'yes', 'no', 'inquiry', 'owner', 'book'].includes(
          normalized,
        )
      ) {
        reply = meetingRequestCompanyPrompt;
      } else {
        const suppliedCompany =
          sourceMessageId && remembered.businessName?.source === sourceMessageId
            ? remembered.businessName.value
            : incoming;
        if (sourceMessageId)
          remembered.businessName = {
            value: suppliedCompany,
            source: sourceMessageId,
          };
        next = {
          ...next,
          stage: next.inquiryPreference ? 'INQUIRY_DETAILS' : 'INQUIRY_DATE',
          inquiryCompany: suppliedCompany,
        };
        reply = next.inquiryPreference
          ? meetingRequestDetailsPrompt
          : meetingRequestDatePrompt;
      }
    } else if (
      next.stage === 'INQUIRY_DATE' &&
      next.inquiryPurpose === 'MEETING'
    ) {
      recoverableWorkflow = true;
      if (
        content.type !== 'TEXT' ||
        !preference ||
        preference === 'AMBIGUOUS' ||
        preference.from === undefined ||
        preference.until === undefined ||
        preference.until <= preference.from ||
        !isFutureBookingPreference(preference, occurredAt, timezone)
      ) {
        reply = conflictingMeridiemPrompt(incoming) ?? meetingRequestDatePrompt;
      } else {
        // REQUEST_ONLY cannot expose verifiable live slots. Save the
        // preference as an owner-reviewed request, never a confirmed meeting.
        next = {
          ...next,
          stage: 'INQUIRY_DETAILS',
          inquiryPreference: preference,
        };
        reply = meetingRequestDetailsPrompt;
      }
    } else if (intakeInterruption) {
      reply = intakeInterruption;
    } else if (
      isWorkflowHelpQuestion(incoming) &&
      ['TYPE', 'DATE', 'SLOT'].includes(next.stage)
    ) {
      reply =
        next.stage === 'TYPE'
          ? buildPortfolioMenuReply('book', publicProfile, types, assistant)
              .text
          : next.stage === 'DATE'
            ? bookingDatePrompt
            : bookingNumberPrompt;
    } else if (next.stage === 'BOOKINGS') {
      const bookingId = next.bookingChoices?.[Number(numberReply) - 1];
      if (!bookingId) {
        reply = bookingNumberPrompt;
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
          reply = bookingManageUnavailable;
        } else {
          next = { ...initial, stage: 'BOOKING_ACTION', bookingId };
          reply = portfolioManageBookingPrompt(booking.startsAt, timezone);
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
        reply = bookingManageUnavailable;
      } else if (normalized === 'cancel') {
        next = { ...next, stage: 'CANCEL_CONFIRM' };
        reply = portfolioCancelBookingPrompt(booking.startsAt, timezone);
      } else if (normalized === 'change') {
        if (
          policy?.mode !== 'INSTANT' ||
          !types.some(({ id }) => id === booking.meetingTypeId)
        ) {
          next = initial;
          handoff = true;
          handoffReason = 'BOOKING_CHANGE_HELP';
          reply = bookingChangeHelp;
        } else {
          next = {
            ...initial,
            stage: 'DATE',
            bookingId: booking.id,
            meetingTypeId: booking.meetingTypeId,
          };
          reply = bookingChangeDatePrompt;
        }
      } else {
        reply = bookingActionPrompt;
      }
    } else if (
      next.stage === 'CANCEL_CONFIRM' ||
      next.stage === 'CHANGE_CONFIRM'
    ) {
      if (normalized !== 'yes' || content.type !== 'TEXT') {
        reply = bookingConfirmPrompt;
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
        if (result.notificationViaTemplate)
          bookingConfirmationNoticeOnly = true;
      }
    } else if (
      ['NAME', 'MEETING_EMAIL', 'MEETING_PURPOSE'].includes(next.stage)
    ) {
      recoverableWorkflow = true;
      const email = meetingEmailSchema.safeParse(incoming);
      const purpose = meetingPurposeSchema.safeParse(incoming);
      const type = types.find((item) => item.id === next.meetingTypeId);
      if (!bookable || !policy || !type || !next.slot) {
        next = initial;
        reply = bookingIntakeUnavailable;
      } else if (next.stage === 'NAME') {
        if (
          content.type !== 'TEXT' ||
          !meetingNameSchema.safeParse(incoming).success
        ) {
          reply = invalidMeetingName;
        } else {
          next = {
            ...next,
            stage: 'MEETING_EMAIL',
            meetingCustomerName: incoming,
          };
          if (patient.name === null)
            await this.saveCustomerName(tx, conversation, incoming);
          reply = requestMeetingEmail;
        }
      } else if (next.stage === 'MEETING_EMAIL') {
        if (content.type !== 'TEXT' || !email.success) {
          reply = invalidMeetingEmail;
        } else {
          next = {
            ...next,
            stage: 'MEETING_PURPOSE',
            meetingCustomerEmail: email.data,
          };
          reply = knownCompany
            ? requestMeetingPurposeWithCompany
            : requestMeetingPurpose;
        }
      } else if (!next.meetingCustomerName || !next.meetingCustomerEmail) {
        next = initial;
        reply = 'Please start a new meeting request from the menu.';
      } else if (content.type !== 'TEXT' || !purpose.success) {
        reply = invalidMeetingPurpose;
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
            { customerAlreadyNotified: false },
          );
          // A confirmed booking has a durable, owner-approved Meta utility
          // notice. Never enqueue a second AI confirmation for the same action.
          bookingConfirmationNoticeOnly = meeting.status === 'CONFIRMED';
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
          reply = bookingSlotUnavailable;
        }
      }
    } else if (
      aiForQuestion &&
      intent === 'UNKNOWN' &&
      (isMenu
        ? menu.useMenuAi || plannedBusinessQuestion
        : (!['DATE', 'SLOT'].includes(next.stage) || preference === null) &&
          looksLikeQuestion(incoming))
    ) {
      // The existing outbound worker composes the reply after commit.
      portfolioAiSource = sourceMessageId;
      portfolioAiSideQuestion = !isMenu;
      // The date prompt is the current workflow state. Ground the answer in
      // it so a side question does not become the last instruction in the chat.
      portfolioAiWorkflow = next.stage === 'DATE';
      reply = isMenu
        ? portfolioAiFallback(assistant)
        : portfolioAiWorkflow
          ? bookingDatePrompt
          : bookingSideQuestionFallback;
    } else if (next.stage === 'TYPE' && !bookable) {
      next = initial;
      reply = onlineBookingUnavailable;
    } else if (next.stage === 'TYPE') {
      recoverableWorkflow = true;
      const selected = matchBookingTypeChoice(
        incoming,
        types,
        next.typeChoices,
      );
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
        const entry = await bookingTypeSelected(
          selected,
          timezone,
          preference ?? next.preference ?? null,
          findBookingSlots,
        );
        next = { ...initial, ...entry.state };
        reply = entry.reply;
      }
    } else if (next.stage === 'DATE') {
      recoverableWorkflow = true;
      const type = types.find((item) => item.id === next.meetingTypeId);
      const requested = isAffirmativeBookingReply(incoming)
        ? next.preference
        : preference;
      if (!type || !policy || !bookable) {
        next = initial;
        reply = onlineBookingUnavailable;
      } else if (requested === 'AMBIGUOUS') {
        reply =
          conflictingMeridiemPrompt(incoming) ?? ambiguousBookingDatePrompt;
      } else if (!requested) {
        reply = bookingDatePrompt;
      } else {
        const entry = await bookingAvailabilityForDate(
          type.id,
          policy.timezone,
          requested,
          findBookingSlots,
        );
        delete next.preference;
        next = { ...next, ...entry.state };
        reply = entry.reply;
      }
    } else if (next.stage === 'SLOT') {
      recoverableWorkflow = true;
      const type = types.find((item) => item.id === next.meetingTypeId);
      if (!type || !next.date || !policy || !bookable) {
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
            reply = portfolioMoveBookingPrompt(new Date(selected), timezone);
          } else {
            const savedName = meetingNameSchema.safeParse(knownCustomerName);
            next = savedName.success
              ? {
                  ...next,
                  stage: 'MEETING_EMAIL',
                  slot: selected,
                  meetingCustomerName: savedName.data,
                }
              : { ...next, stage: 'NAME', slot: selected };
            reply = selectedMeetingSlotPrompt(
              selected,
              policy.timezone,
              savedName.data,
            );
          }
        } else if (preference === 'AMBIGUOUS') {
          reply =
            conflictingMeridiemPrompt(incoming) ?? ambiguousBookingDatePrompt;
        } else if (slotRequest === 'AMBIGUOUS') {
          reply =
            conflictingMeridiemPrompt(incoming) ?? ambiguousBookingSlotPrompt;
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
          const matching = filterPreferredSlots(
            slots,
            policy.timezone,
            requested,
          );
          const usedClosest =
            direction === 0 &&
            matching.length === 0 &&
            slots.length > 0 &&
            requested?.from !== undefined;
          const candidateSlots = usedClosest
            ? closestPreferredSlots(slots, policy.timezone, requested)
            : matching;
          const listing = portfolioSlotList(
            candidateSlots,
            policy.timezone,
            usedClosest || date !== next.date
              ? 0
              : (next.page ?? 0) + direction,
            date,
          );
          if (listing.choices.length) {
            next = {
              ...next,
              date,
              ...(requested ? { preference: requested } : {}),
              page: listing.page,
              slotChoices: listing.choices,
            };
            reply = usedClosest
              ? closestBookingSlotsReply(date, listing.text)
              : listing.text;
          } else {
            const entry = await bookingAvailabilityForDate(
              type.id,
              policy.timezone,
              requested ?? { date },
              findBookingSlots,
              slots,
            );
            delete next.preference;
            next = { ...next, slotChoices: [], ...entry.state };
            reply = entry.reply;
          }
        }
      }
    } else {
      reply = menu.text;
    }

    // A single message can request a meeting PLUS a separate owner-contact
    // or business inquiry action. Store one deduplicated owner case, preserving
    // the original signed customer text, while the calendar flow continues.
    // The planner is advisory; it cannot directly confirm a meeting.
    // while the meeting still goes through the existing validated workflow.
    if (
      intent === 'BOOK' &&
      isMenu &&
      sourceMessageId &&
      assistantRow?.aiEnabled === true &&
      turnPlan?.clinicId === conversation.clinicId &&
      turnPlan.sourceMessageId === sourceMessageId &&
      (turnPlan.actions?.includes('OWNER') ||
        turnPlan.actions?.includes('INQUIRY'))
    ) {
      await this.inquiries.recordInboundInTransaction(
        tx,
        conversation.clinicId,
        {
          sourceMessageId,
          customerPhone: await customerPhone(),
          ...(knownCustomerName ? { customerName: knownCustomerName } : {}),
          subject:
            'Customer requested a meeting and additional business action',
          receivedAt: occurredAt.toISOString(),
        },
        incoming,
      );
      reply += '\n\nI have also saved your request for the owner to follow up.';
      introductionOnly = false;
      portfolioAiWorkflow = true;
    }

    // A customer may request a meeting and ask for the business location
    // in the same turn. Never discard the second question or invent an office.
    const wantsBusinessLocation =
      intent === 'BOOK' &&
      ((assistantRow?.aiEnabled === true &&
        turnPlan?.clinicId === conversation.clinicId &&
        turnPlan.sourceMessageId === sourceMessageId &&
        turnPlan.asksBusinessLocation === true) ||
        /\bwhere\s+(?:(?:are|is)\s+(?:you|your\s+(?:office|business)|the\s+(?:office|business))|you\s+are)\b/iu.test(
          incoming,
        ));
    if (wantsBusinessLocation) {
      // The combined response is a server-validated workflow step, not an
      // exact standalone greeting that may use the direct-send exception.
      introductionOnly = false;
      const address = publicProfile.address?.trim().slice(0, 300);
      reply += address
        ? `\n\nPublished business address: ${address}`
        : '\n\nThe business has not published a physical address. You can continue your meeting request here.';
    }

    const asksOwnerName =
      intent === 'BOOK' &&
      ((assistantRow?.aiEnabled === true &&
        turnPlan?.clinicId === conversation.clinicId &&
        turnPlan.sourceMessageId === sourceMessageId &&
        turnPlan.asksOwnerName === true) ||
        /(?:\bowner(?:'s|s)?\b.*\b(?:na(?:me|am)|kaun|who|kon)\b|\b(?:na(?:me|am)|kaun|who|kon)\b.*\bowner\b|\bwho\s+owns\b|मालिक\s+का\s+नाम)/iu.test(
          incoming,
        ));
    if (asksOwnerName) {
      introductionOnly = false;
      const ownerName = publicProfile.ownerName?.trim().slice(0, 120);
      reply += ownerName
        ? `\n\nPublished business owner: ${ownerName}.`
        : `\n\nThe business has not published the owner's name yet.`;
    }

    // Prefer AI wording of the deterministic workflow outcome. The worker can
    // recover with this validated step if generation fails; it must never send
    // an unverified model answer or invent business facts to fill a gap.
    // Explicit MENU/START is a workflow request, not the exemption for a
    // single greeting. Its generated options must pass the verified AI worker
    // or an exact owner-published reply before leaving the application.
    const isExplicitMenuRequest = ['menu', 'portfolio:menu', 'start'].includes(
      normalized,
    );
    const isGreeting =
      introductionOnly || (intent === 'WELCOME' && !isExplicitMenuRequest);
    const savedAnswer = menu.evidence?.answer;
    const ownerFallback =
      assistantRow?.fallbackText &&
      assistantRow.fallbackText !== defaultBusinessAssistantText.fallbackText
        ? assistantRow.fallbackText
        : undefined;
    let replyToSend: string | undefined = reply;
    if (silentCourtesy) {
      replyToSend = undefined;
      portfolioAiSource = undefined;
      portfolioAiWorkflow = false;
    } else if (bookingConfirmationNoticeOnly) {
      replyToSend = undefined;
      portfolioAiSource = undefined;
      portfolioAiWorkflow = false;
    } else if (!isGreeting) {
      if (handoff) {
        // A stored handoff does not authorize a shipped canned acknowledgement.
        replyToSend = ownerFallback;
        portfolioOwnerHandoffSource = sourceMessageId;
      } else if (
        sourceMessageId &&
        !portfolioAiSource &&
        (aiForQuestion || workflowWithoutAi || isExplicitMenuRequest)
      ) {
        // Verified AI wording is preferred; a server-validated step must
        // survive an AI outage without converting the chat to HUMAN.
        portfolioAiSource = sourceMessageId;
        portfolioAiWorkflow = true;
      } else if (!portfolioAiSource) {
        if (intent === 'CUSTOM' && savedAnswer && reply === savedAnswer) {
          replyToSend = savedAnswer;
        } else {
          handoff = true;
          handoffReason = 'AI_FALLBACK';
          next = initial;
          replyToSend = ownerFallback;
          portfolioOwnerHandoffSource = sourceMessageId;
        }
      }
    }

    const handoffDueAt = portfolioHandoffDueAt(
      occurredAt,
      parsedAssistant.data?.responseTargetMinutes,
    );
    const reason = handoffReason ?? 'OWNER_REQUESTED';
    // Do not carry an offer across an unrelated assistant answer: a later
    // bare "yes" could otherwise authorize the wrong conversation goal.
    // An explicit meeting request remains possible at any time.
    const savedOffer =
      meetingOfferCreated && sourceMessageId && replyToSend
        ? {
            kind: 'MEETING_REQUEST' as const,
            sourceMessageId,
            expiresAt: new Date(
              occurredAt.getTime() + MEETING_OFFER_MS,
            ).toISOString(),
          }
        : undefined;
    const savedState: State = {
      ...next,
      ...(savedOffer ? { pendingOffer: savedOffer } : {}),
      ...(Object.keys(remembered).length ? { customerMemory: remembered } : {}),
      ...(deferredQuestion ? { answerQuestion: deferredQuestion } : {}),
      updatedAt: occurredAt.toISOString(),
    };
    if (!savedOffer) delete savedState.pendingOffer;
    if (!Object.keys(remembered).length) delete savedState.customerMemory;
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
          ...(reason === 'AI_FALLBACK'
            ? {
                aiEnabled: assistantRow?.aiEnabled === true,
                providerConfigured: isOpenRouterConfigured(),
                assistantConfigurationValid: parsedAssistant.success,
                hasVerifiedSource: Boolean(sourceMessageId),
              }
            : {}),
        },
        before: { botState: conversation.botState, mode: conversation.mode },
        clinicId: conversation.clinicId,
        entityId: conversation.id,
        entityType: 'CONVERSATION',
        requestId: currentRequestId(),
      });
    }
    return {
      ...(replyToSend
        ? { response: { type: 'TEXT' as const, text: replyToSend } }
        : {}),
      status: 'PROCESSED',
      ...(isGreeting ? { portfolioGreeting: true } : {}),
      ...(portfolioOwnerHandoffSource ? { portfolioOwnerHandoffSource } : {}),
      ...(portfolioAiSource
        ? {
            portfolioAiSource,
            portfolioAiSideQuestion,
            portfolioAiWorkflow,
            ...(recoverableWorkflow &&
            portfolioAiWorkflow &&
            !portfolioAiSideQuestion
              ? { portfolioWorkflowRecovery: true }
              : {}),
          }
        : {}),
    };
  }

  private async saveCustomerName(
    tx: Prisma.TransactionClient,
    conversation: Conversation,
    name: string,
  ): Promise<void> {
    const changed = await tx.patient.updateMany({
      where: {
        clinicId: conversation.clinicId,
        id: conversation.patientId,
        deletedAt: null,
        name: null,
      },
      data: { name },
    });
    if (changed.count === 1)
      await this.audit.record(tx, {
        action: 'CUSTOMER_NAME_COLLECTED',
        actorType: 'PATIENT',
        clinicId: conversation.clinicId,
        entityType: 'PATIENT',
        entityId: conversation.patientId,
        before: { name: null },
        after: { name },
        requestId: currentRequestId(),
      });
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
  ): Promise<{ text: string; notificationViaTemplate?: boolean }> {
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
          text: bookingChangeUnavailable,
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
      notificationViaTemplate:
        result.changed && (cancelling || result.meeting.status === 'CONFIRMED'),
    };
  }
}
