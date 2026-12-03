import { createHash } from 'node:crypto';
import type { AnalysisReferences } from './analysis-contract.js';
import { z } from 'zod';
import { portfolioAssistantIdentity } from '../portfolio-contact-introduction.js';
import { redactConversationContacts } from '../portfolio-context-privacy.js';
import type { ContextBuilder } from './context-builder.js';

export type ReadyTurnContext = Extract<
  Awaited<ReturnType<ContextBuilder['build']>>,
  { status: 'READY' }
>;

// Only the server-owned V2 workflow fields are needed for continuation.
// Legacy context JSON can contain stale facts and private intake details.
const workflowSchema = z.object({
  flow: z.literal('BUSINESS_WHATSAPP_V2'),
  stage: z.literal('SELECT_DATE'),
  meetingTypeId: z.uuid(),
  updatedAt: z.iso.datetime(),
});

export function projectWorkflow(
  raw: unknown,
  activeMeetingTypes: ReadonlySet<string>,
) {
  const parsed = workflowSchema.safeParse(raw);
  return parsed.success && activeMeetingTypes.has(parsed.data.meetingTypeId)
    ? parsed.data
    : null;
}

// Do not present a stale contact label as settled identity when structured
// memory contains a contradictory or unresolved customer name.
export function safeCustomerName(context: ReadyTurnContext): string | null {
  const name = context.customerIdentity.name;
  if (!name?.trim() || redactConversationContacts(name) !== name) return null;
  if (context.memoryConflicts.some((fact) => fact.field === 'customerName'))
    return null;
  const statedNames = context.customerFacts.filter(
    (fact) => fact.field === 'customerName',
  );
  if (
    statedNames.some((fact) => {
      const parsed = z.object({ text: z.string() }).safeParse(fact.value);
      return !parsed.success || parsed.data.text !== name;
    })
  )
    return null;
  return name;
}

/** Scoped customer facts may be recalled with their actual provenance. */
export function customerRecallEvidence(context: ReadyTurnContext) {
  const facts = context.customerFacts.flatMap((fact) => {
    if (fact.status !== 'ACTIVE') return [];
    if (
      fact.inquiryId &&
      !context.objectives.some((item) => item.id === fact.inquiryId)
    )
      return [];
    if (
      context.memoryConflicts.some(
        (item) =>
          item.inquiryId === fact.inquiryId && item.field === fact.field,
      )
    )
      return [];
    const expectedKind =
      fact.provenance === 'CUSTOMER_STATED'
        ? 'CUSTOMER_STATED_TEXT'
        : fact.provenance === 'OWNER_CONFIRMED'
          ? 'OWNER_CORRECTED_TEXT'
          : null;
    if (!expectedKind) return [];
    const value = z
      .object({ kind: z.literal(expectedKind), text: z.string() })
      .safeParse(fact.value);
    if (!value.success) return [];
    const text = redactConversationContacts(value.data.text);
    // Do not authorize a partly redacted contact value for disclosure.
    if (!text.trim() || text !== value.data.text) return [];
    return [
      {
        evidenceId: `customer-memory:${fact.id}:${String(fact.revision)}`,
        factId: fact.id,
        inquiryId: fact.inquiryId,
        field: fact.field,
        text,
        provenance: fact.provenance,
      },
    ];
  });
  const name = safeCustomerName(context);
  return [
    ...facts,
    ...(name
      ? [
          {
            evidenceId: 'customer-identity',
            factId: null,
            inquiryId: null,
            field: 'customerName',
            text: name,
            provenance: 'CONTACT_RECORD',
          },
        ]
      : []),
  ];
}

function meetingStatusEvidence(
  meeting: ReadyTurnContext['customerMeetings'][number],
) {
  const snapshot = JSON.stringify([
    meeting.id,
    meeting.meetingTypeId,
    meeting.status,
    meeting.startsAt,
    meeting.endsAt,
    meeting.timezone,
  ]);
  return (
    'meeting-status:' + createHash('sha256').update(snapshot).digest('hex')
  );
}

/** Shared evidence registry for analysis, literal checks and frozen delivery. */
export function turnContextEvidence(context: ReadyTurnContext) {
  const profile = context.businessIdentity.profile;
  const evidence = new Map<string, string>(
    context.publishedFacts.map((fact) => [
      fact.id,
      `${fact.question}\n${fact.answer}`,
    ]),
  );
  evidence.set(
    'business-profile',
    [
      context.businessIdentity.name,
      profile?.ownerName,
      profile?.category,
      profile?.description,
      profile?.website,
      profile?.address,
      context.businessIdentity.publishedPhone,
      context.businessIdentity.publishedEmail,
      context.businessIdentity.timezone,
    ]
      .filter((value) => typeof value === 'string')
      .join('\n'),
  );
  evidence.set(
    portfolioAssistantIdentity.evidenceId,
    `${portfolioAssistantIdentity.name}\n${portfolioAssistantIdentity.role}`,
  );
  for (const fact of customerRecallEvidence(context)) {
    evidence.set(fact.evidenceId, fact.text);
  }
  for (const meeting of context.customerMeetings) {
    evidence.set(
      meetingStatusEvidence(meeting),
      JSON.stringify({
        status: meeting.status,
        localDate: meeting.localDate,
        localStart: meeting.localStart,
        localEnd: meeting.localEnd,
        timezone: meeting.timezone,
      }),
    );
  }
  return evidence;
}

/** Dialogue is already tenant-scoped, chronological and privacy-redacted. */
export function unansweredPreviousInboundId(
  dialogue: readonly {
    id: string;
    direction: string;
    deferredAcknowledgement?: boolean;
  }[],
): string | null {
  const last = dialogue.findLast((message) => !message.deferredAcknowledgement);
  return last?.direction === 'INBOUND' ? last.id : null;
}

export function projectTurnModelContext(context: ReadyTurnContext) {
  const timezone = context.bookingConfiguration.timezone;
  const dateParts = new Intl.DateTimeFormat('en-CA', {
    timeZone: timezone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(context.observedAt);
  const part = (type: string) =>
    dateParts.find((entry) => entry.type === type)?.value ?? '';
  const recentIds = new Set(
    context.recentDialogue.map((message) => message.id),
  );
  const historicalEvidence =
    context.historicalEvidence.status === 'READY'
      ? {
          ...context.historicalEvidence,
          matches: context.historicalEvidence.matches.filter(
            (message) => !recentIds.has(message.id),
          ),
        }
      : context.historicalEvidence;
  const rawWorkflow = projectWorkflow(
    context.workflow,
    new Set(context.bookingConfiguration.meetingTypes.map((type) => type.id)),
  );
  const rawTimestamp = rawWorkflow
    ? Date.parse(rawWorkflow.updatedAt)
    : Number.NaN;
  const latestOfferTimestamp = context.latestOfferSentAt
    ? Date.parse(context.latestOfferSentAt)
    : Number.NaN;
  const offerTimestamp = context.activeOffer
    ? Date.parse(context.activeOffer.offeredAt)
    : Number.NaN;
  const hasNewerSelectDate =
    rawWorkflow !== null &&
    (!Number.isFinite(latestOfferTimestamp) ||
      rawTimestamp > latestOfferTimestamp);
  const activeSlotSet = new Set(context.activeOffer?.slotRefs ?? []);
  const activeOfferedSlots = context.offeredSlots.filter((slot) =>
    activeSlotSet.has(slot.slotRef),
  );
  const pendingMeetings = context.customerMeetings.filter(
    (meeting) => meeting.status === 'PENDING',
  );
  const workflow = hasNewerSelectDate
    ? rawWorkflow
    : context.activeOffer &&
        activeOfferedSlots.length > 0 &&
        (!Number.isFinite(rawTimestamp) || offerTimestamp >= rawTimestamp)
      ? {
          flow: 'BUSINESS_WHATSAPP_V2' as const,
          stage: 'AWAITING_SLOT_CONFIRMATION' as const,
          offeredSlotCount: activeOfferedSlots.length,
          meetingTypeIds: [
            ...new Set(activeOfferedSlots.map((slot) => slot.meetingTypeId)),
          ],
          activeSlotRefs: activeOfferedSlots.map((slot) => slot.slotRef),
          updatedAt: context.activeOffer.offeredAt,
        }
      : pendingMeetings.length > 0
        ? {
            flow: 'BUSINESS_WHATSAPP_V2' as const,
            stage: 'PENDING_OWNER_APPROVAL' as const,
            pendingMeetingCount: pendingMeetings.length,
            meetingTypeIds: [
              ...new Set(
                pendingMeetings.map((meeting) => meeting.meetingTypeId),
              ),
            ],
            ...(rawWorkflow ? { updatedAt: rawWorkflow.updatedAt } : {}),
          }
        : null;
  const redactedByMessage = new Map(
    context.redactedInbound.map((message) => [message.id, message.text]),
  );
  const rawByMessage = new Map<string, string>();
  for (const span of context.inbound) {
    rawByMessage.set(
      span.messageId,
      (rawByMessage.get(span.messageId) ?? '') + span.rawText,
    );
  }
  return {
    assistantIdentity: portfolioAssistantIdentity,
    businessIdentity: context.businessIdentity,
    clock: {
      observedAt: context.observedAt.toISOString(),
      timezone,
      localDate: `${part('year')}-${part('month')}-${part('day')}`,
      localTime: new Intl.DateTimeFormat('en-GB', {
        timeZone: timezone,
        hour: '2-digit',
        minute: '2-digit',
        hourCycle: 'h23',
      }).format(context.observedAt),
    },
    publishedFacts: context.publishedFacts,
    bookingConfiguration: context.bookingConfiguration,
    customerIdentity: {
      ...context.customerIdentity,
      name: safeCustomerName(context),
    },
    customerMeetings: context.customerMeetings.map((meeting) => ({
      ...meeting,
      evidenceId: meetingStatusEvidence(meeting),
    })),
    offeredSlots: context.offeredSlots,
    behavioralRules: context.behavioralRules,
    spans: context.inbound.map((span) => {
      const source = redactedByMessage.get(span.messageId);
      // Do not derive a substring from shifted redaction offsets. If the
      // whole message changed, keep the redacted currentInputs as context.
      const rawSource = rawByMessage.get(span.messageId);
      return {
        id: span.id,
        messageId: span.messageId,
        startUtf16: span.startUtf16,
        endUtf16: span.endUtf16,
        text: source === rawSource ? span.rawText : null,
      };
    }),
    currentInputs: context.redactedInbound,
    customerFacts: context.customerFacts.map((fact) => ({
      id: fact.id,
      factRef: fact.id,
      inquiryId: fact.inquiryId,
      field: fact.field,
      provenance: fact.provenance,
      observedAt: fact.observedAt,
      revision: fact.revision,
      valueText: redactConversationContacts(JSON.stringify(fact.value)),
      sourceSpans: fact.sourceSpans,
    })),
    customerRecallEvidence: customerRecallEvidence(context),
    memoryConflicts: context.memoryConflicts.map((fact) => ({
      id: fact.id,
      factRef: fact.id,
      inquiryId: fact.inquiryId,
      field: fact.field,
      provenance: fact.provenance,
      observedAt: fact.observedAt,
      revision: fact.revision,
      valueText: redactConversationContacts(JSON.stringify(fact.value)),
    })),
    objectives: context.objectives.map((objective) => ({
      ...objective,
      subject:
        context.rawSourceWatermark &&
        objective.createdAt <= context.rawSourceWatermark
          ? '[memory-redacted objective]'
          : redactConversationContacts(objective.subject),
    })),
    obligations: context.obligations,
    recentDialogue: context.recentDialogue,
    unansweredPreviousInboundId: unansweredPreviousInboundId(
      context.recentDialogue,
    ),
    historicalEvidence,
    workflowText: JSON.stringify(workflow),
    warnings: context.warnings,
  };
}

export const TURN_MODEL_CONTEXT_MAX_BYTES = 128_000;

type ProjectedContext = ReturnType<typeof projectTurnModelContext>;

/** Fit complete stage payloads while preserving all mandatory fields and
 * the ranked prefix of optional history. Never mutate the input snapshot.
 */
export function fitTurnModelContext<T extends ProjectedContext>(
  context: T,
  maxBytes = TURN_MODEL_CONTEXT_MAX_BYTES,
): T | null {
  const size = (value: T) => Buffer.byteLength(JSON.stringify(value), 'utf8');
  if (size(context) <= maxBytes) return context;
  let fitted = context;
  const history = context.historicalEvidence;
  if (history.status === 'READY') {
    // Preserve highest-ranked historical evidence first.
    let low = 0;
    let high = history.matches.length;
    let best: T = {
      ...context,
      historicalEvidence: { ...history, matches: [] },
    };
    while (low <= high) {
      const middle = Math.floor((low + high) / 2);
      const candidate = {
        ...context,
        historicalEvidence: {
          ...history,
          matches: history.matches.slice(0, middle),
        },
      };
      if (size(candidate) <= maxBytes) {
        best = candidate;
        low = middle + 1;
      } else high = middle - 1;
    }
    fitted = best;
  }
  if (size(fitted) <= maxBytes) return fitted;
  // Retain at least eight recent inbound messages and their subsequent replies.
  while (
    fitted.recentDialogue.filter((message) => message.direction === 'INBOUND')
      .length > 8 &&
    size(fitted) > maxBytes
  )
    fitted = { ...fitted, recentDialogue: fitted.recentDialogue.slice(1) };
  // Never trim published facts already referenced by a plan or draft.
  const protectedIds = new Set<string>();
  const extra = fitted as T & {
    analysis?: unknown;
    validatedAnalysis?: unknown;
    draft?: unknown;
    informationalDraft?: unknown;
    proposedActions?: unknown;
  };
  const referenced = JSON.stringify([
    extra.analysis,
    extra.validatedAnalysis,
    extra.draft,
    extra.informationalDraft,
    extra.proposedActions,
  ]);
  for (const fact of fitted.publishedFacts)
    if (referenced.includes(JSON.stringify(fact.id))) protectedIds.add(fact.id);
  const query = [
    ...fitted.currentInputs,
    ...fitted.recentDialogue.filter(
      (message) => message.direction === 'INBOUND',
    ),
  ]
    .map((message) => message.text)
    .join(' ')
    .toLowerCase();
  const words = new Set(query.match(/[\p{L}\p{N}]{3,}/gu) ?? []);
  const ranked = fitted.publishedFacts
    .map((fact, index) => ({
      fact,
      index,
      score: (
        fact.question.toLowerCase().match(/[\p{L}\p{N}]{3,}/gu) ?? []
      ).filter((word) => words.has(word)).length,
    }))
    .sort((a, b) => a.score - b.score || b.index - a.index);
  for (const { fact } of ranked) {
    if (size(fitted) <= maxBytes) break;
    if (!protectedIds.has(fact.id))
      fitted = {
        ...fitted,
        publishedFacts: fitted.publishedFacts.filter(
          (item) => item.id !== fact.id,
        ),
      };
  }
  // An exceptionally large mandatory payload cannot be sent safely.
  return size(fitted) <= maxBytes ? fitted : null;
}

/** Prefer a compact optional-context budget; preserve mandatory evidence up to the hard ceiling. */
export function fitCompactTurnModelContext<T extends ProjectedContext>(
  context: T,
): T | null {
  return fitTurnModelContext(context, 48_000) ?? fitTurnModelContext(context);
}

/** Current server-owned structural/resource references; never a model authority. */
export function turnAnalysisReferences(
  context: ReadyTurnContext,
  evidence?: ReadonlySet<string>,
): AnalysisReferences {
  return {
    spans: new Set([
      ...context.inbound.map((span) => span.id),
      ...context.obligations
        .filter((item) =>
          ['OPEN', 'DELIVERY_FAILED_NEEDS_RECOVERY'].includes(item.state),
        )
        .map((item) => item.sourceSpanId),
    ]),
    messages: new Set(context.inbound.map((span) => span.messageId)),
    currentSpans: new Set(context.inbound.map((span) => span.id)),
    currentSourceRanges: new Map(
      context.inbound.map((span) => [span.id, span]),
    ),
    evidence: evidence ?? new Set(turnContextEvidence(context).keys()),
    meetingTypes: new Set(
      context.bookingConfiguration.meetingTypes.map((type) => type.id),
    ),
    meetings: new Set(context.customerMeetings.map((meeting) => meeting.id)),
    slots: new Set(context.offeredSlots.map((slot) => slot.slotRef)),
    objectives: new Set(context.objectives.map((objective) => objective.id)),
    memoryFacts: new Set([
      ...context.customerFacts.map((fact) => fact.id),
      ...context.memoryConflicts.map((fact) => fact.id),
    ]),
    memoryTargets: new Map(
      [...context.customerFacts, ...context.memoryConflicts].map((fact) => [
        fact.id,
        { field: fact.field, inquiryId: fact.inquiryId },
      ]),
    ),
    slotIntervals: new Map(
      context.offeredSlots.flatMap((slot) => {
        const type = context.bookingConfiguration.meetingTypes.find(
          (item) => item.id === slot.meetingTypeId,
        );
        if (!type) return [];
        const start = Date.parse(slot.startsAt);
        return [
          [
            slot.slotRef,
            {
              startsAt:
                start -
                (context.bookingConfiguration.policy?.bufferBeforeMinutes ??
                  0) *
                  60_000,
              endsAt:
                start +
                (type.durationMinutes +
                  (context.bookingConfiguration.policy?.bufferAfterMinutes ??
                    0)) *
                  60_000,
            },
          ],
        ];
      }),
    ),
  };
}
