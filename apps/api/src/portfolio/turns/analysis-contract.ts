import { z } from 'zod';
import { contactFields, objectiveFields } from './memory-policy.js';
import { resolveSourceQuote } from './source-quote-resolution.js';
import {
  planTurnActions,
  type ActionResourceReferences,
} from './turn-action-plan.js';

const reference = z.string().min(1).max(256);
export const preferredTimeSchema = z
  .string()
  .regex(/^(?:[01]\d|2[0-3]):[0-5]\d$/u);
const empty = z.strictObject({});
const memoryFieldEnum = z.enum([...contactFields, ...objectiveFields]);
const contactFieldSet = new Set<string>(contactFields);
const actionSchema = z.discriminatedUnion('capability', [
  z.strictObject({
    capability: z.literal('READ_AVAILABILITY'),
    input: z.strictObject({
      meetingTypeRef: reference,
      date: z.iso.date(),
      preferredTime: preferredTimeSchema.optional(),
    }),
  }),
  z.strictObject({
    capability: z.literal('START_BOOKING'),
    input: z.strictObject({ meetingTypeRef: reference }),
  }),
  z.strictObject({
    capability: z.literal('CONFIRM_BOOKING'),
    input: z.strictObject({
      slotRef: reference,
      confirmationSpanId: reference,
    }),
  }),
  z.strictObject({
    capability: z.literal('CANCEL_BOOKING'),
    input: z.strictObject({
      meetingRef: reference,
      confirmationSpanId: reference,
    }),
  }),
  z.strictObject({
    capability: z.literal('RESCHEDULE_BOOKING'),
    input: z.strictObject({
      meetingRef: reference,
      slotRef: reference,
      confirmationSpanId: reference,
    }),
  }),
  z.strictObject({
    capability: z.literal('CREATE_INQUIRY'),
    input: z.strictObject({
      sourceSpanId: reference,
      subject: z.string().trim().min(1).max(300),
    }),
  }),
  z.strictObject({
    capability: z.literal('UPDATE_INQUIRY'),
    input: z.strictObject({ objectiveRef: reference, sourceSpanId: reference }),
  }),
  z.strictObject({ capability: z.literal('REQUEST_OWNER'), input: empty }),
  z.strictObject({
    capability: z.literal('RECORD_MEMORY'),
    input: z.strictObject({
      field: memoryFieldEnum,
      inquiryRef: reference.optional(),
      objectiveSegmentRef: reference.optional(),
      sourceSpanId: reference,
      messageId: reference,
      startUtf16: z.number().int().min(0),
      endUtf16: z.number().int().min(1),
      quote: z.string().trim().min(1).max(300),
    }),
  }),
  z.strictObject({
    capability: z.literal('CORRECT_MEMORY'),
    input: z.strictObject({
      factRef: reference,
      sourceSpanId: reference,
      messageId: reference,
      startUtf16: z.number().int().min(0),
      endUtf16: z.number().int().min(1),
      quote: z.string().trim().min(1).max(300),
    }),
  }),
  z.strictObject({
    capability: z.literal('ERASE_MEMORY'),
    input: z.strictObject({
      factRef: reference,
      confirmationSpanId: reference,
    }),
  }),
  z.strictObject({
    capability: z.literal('ERASE_CONTACT_MEMORY'),
    input: z.strictObject({ confirmationSpanId: reference }),
  }),
  z.strictObject({ capability: z.literal('NO_ACTION'), input: empty }),
]);
export const analysisSchema = z.strictObject({
  segments: z.array(
    z.strictObject({
      id: reference,
      spanIds: z.array(reference).min(1),
      topic: z.string().trim().min(1).max(300),
      kind: z.enum([
        'QUESTION',
        'ACTION',
        'CORRECTION',
        'CLARIFICATION',
        'COURTESY',
        'OTHER',
      ]),
      evidenceRefs: z.array(reference),
      action: actionSchema,
    }),
  ),
});
export type Analysis = z.infer<typeof analysisSchema>;
/** Rendering-only intent ledger: deliberately lacks executable action inputs. */
export interface ResponseAnalysis {
  accepted: {
    id: string;
    spanIds: string[];
    kind: string;
    evidenceRefs: string[];
    action: { capability: string; input?: unknown };
    topic?: string;
  }[];
  unresolvedSpanIds: string[];
}

/** Rendering only, after execution. Rejection never becomes action authority or fulfilment. */
export function withUnresolvedClarifications(
  analysis: ResponseAnalysis,
  eligibleSourceSpans: ReadonlySet<string>,
): ResponseAnalysis {
  const unresolved = [...new Set(analysis.unresolvedSpanIds)].filter((id) =>
    eligibleSourceSpans.has(id),
  );
  if (!unresolved.length) return analysis;
  const ids = new Set(analysis.accepted.map((segment) => segment.id));
  let sequence = 0;
  const clarifications: ResponseAnalysis['accepted'] = unresolved.map(
    (spanId) => {
      let id: string;
      do {
        id = `server-clarification-${String(sequence++)}`;
      } while (ids.has(id));
      ids.add(id);
      return {
        id,
        spanIds: [spanId],
        kind: 'CLARIFICATION',
        topic:
          'Clarify the unresolved request using its source and current evidence',
        evidenceRefs: ['assistant-identity'],
        action: { capability: 'NO_ACTION' },
      };
    },
  );
  return {
    accepted: [...analysis.accepted, ...clarifications],
    unresolvedSpanIds: analysis.unresolvedSpanIds,
  };
}
export interface AnalysisReferences extends ActionResourceReferences {
  spans: ReadonlySet<string>;
  evidence: ReadonlySet<string>;
  meetingTypes: ReadonlySet<string>;
  meetings: ReadonlySet<string>;
  slots: ReadonlySet<string>;
  objectives: ReadonlySet<string>;
  memoryFacts: ReadonlySet<string>;
  messages?: ReadonlySet<string>;
  /** Only newly admitted source spans may authorize a new action. */
  currentSpans?: ReadonlySet<string>;
  currentSourceRanges?: ReadonlyMap<
    string,
    { messageId: string; startUtf16: number; endUtf16: number; rawText: string }
  >;
}

/**
 * Runtime boundary for generic analyzer proposals. Structural validation
 * does not grant permissions, confirm customer intent or execute a tool.
 * Rejected/uncovered segments must become durable obligations.
 */
export function validateAnalysis(raw: unknown, known: AnalysisReferences) {
  const parsed = analysisSchema.safeParse(raw);
  if (!parsed.success)
    return { accepted: [], unresolvedSpanIds: [...known.spans] };
  const segmentCounts = new Map<string, number>();
  const spanSegments = new Map<string, Analysis['segments']>();
  const createInquiryIds = new Set<string>();
  for (const segment of parsed.data.segments) {
    segmentCounts.set(segment.id, (segmentCounts.get(segment.id) ?? 0) + 1);
    for (const spanId of new Set(segment.spanIds)) {
      const group = spanSegments.get(spanId) ?? [];
      group.push(segment);
      spanSegments.set(spanId, group);
    }
    if (segment.action.capability === 'CREATE_INQUIRY')
      createInquiryIds.add(segment.id);
  }
  const locallyValid = parsed.data.segments.filter((segment) => {
    if (
      segmentCounts.get(segment.id) !== 1 ||
      new Set(segment.spanIds).size !== segment.spanIds.length ||
      segment.spanIds.some((id) => !known.spans.has(id)) ||
      segment.evidenceRefs.some((id) => !known.evidence.has(id))
    )
      return false;
    const action = segment.action;
    const anchored = (id: string) =>
      segment.spanIds.includes(id) &&
      (!known.currentSpans || known.currentSpans.has(id));
    if (
      action.capability !== 'NO_ACTION' &&
      known.currentSpans &&
      segment.spanIds.some((id) => !known.currentSpans?.has(id))
    )
      return false;
    if (
      (action.capability === 'RECORD_MEMORY' ||
        action.capability === 'CORRECT_MEMORY') &&
      known.currentSourceRanges
    ) {
      const input = action.input;
      const source = known.currentSourceRanges.get(input.sourceSpanId);
      if (!source || !anchored(input.sourceSpanId)) return false;
      const resolved = resolveSourceQuote(
        input.quote,
        input.messageId,
        source,
        { startUtf16: input.startUtf16, endUtf16: input.endUtf16 },
      );
      if (!resolved) return false;
      // Zod parsed a separate proposal object. Normalize before semantic review;
      // never alter the raw response, source, quote, field or authorization.
      input.startUtf16 = resolved.startUtf16;
      input.endUtf16 = resolved.endUtf16;
    }
    const matchesSource = (input: {
      sourceSpanId: string;
      messageId?: string | undefined;
      startUtf16?: number | undefined;
      endUtf16?: number | undefined;
      quote?: string | undefined;
    }) => {
      if (!known.currentSourceRanges) return true;
      const source = known.currentSourceRanges.get(input.sourceSpanId);
      if (!source) return false;
      if (input.messageId !== undefined && input.messageId !== source.messageId)
        return false;
      if (
        input.startUtf16 === undefined &&
        input.endUtf16 === undefined &&
        input.quote === undefined
      )
        return true;
      if (
        input.startUtf16 === undefined ||
        input.endUtf16 === undefined ||
        input.quote === undefined
      )
        return false;
      return (
        input.startUtf16 >= source.startUtf16 &&
        input.endUtf16 <= source.endUtf16 &&
        input.endUtf16 > input.startUtf16 &&
        source.rawText.slice(
          input.startUtf16 - source.startUtf16,
          input.endUtf16 - source.startUtf16,
        ) === input.quote
      );
    };
    switch (action.capability) {
      case 'READ_AVAILABILITY':
      case 'START_BOOKING':
        return known.meetingTypes.has(action.input.meetingTypeRef);
      case 'CONFIRM_BOOKING':
        return (
          known.slots.has(action.input.slotRef) &&
          anchored(action.input.confirmationSpanId)
        );
      case 'CANCEL_BOOKING':
        return (
          known.meetings.has(action.input.meetingRef) &&
          anchored(action.input.confirmationSpanId)
        );
      case 'RESCHEDULE_BOOKING':
        return (
          known.meetings.has(action.input.meetingRef) &&
          known.slots.has(action.input.slotRef) &&
          anchored(action.input.confirmationSpanId)
        );
      case 'CREATE_INQUIRY':
        return anchored(action.input.sourceSpanId);
      case 'UPDATE_INQUIRY':
        return (
          known.objectives.has(action.input.objectiveRef) &&
          anchored(action.input.sourceSpanId)
        );
      case 'RECORD_MEMORY': {
        const isContact = contactFieldSet.has(action.input.field);
        const messageKnown =
          !known.messages || known.messages.has(action.input.messageId);
        const scopeValid = isContact
          ? action.input.inquiryRef === undefined &&
            action.input.objectiveSegmentRef === undefined
          : (action.input.inquiryRef !== undefined &&
              action.input.objectiveSegmentRef === undefined &&
              known.objectives.has(action.input.inquiryRef)) ||
            (action.input.objectiveSegmentRef !== undefined &&
              action.input.inquiryRef === undefined &&
              createInquiryIds.has(action.input.objectiveSegmentRef));
        return (
          anchored(action.input.sourceSpanId) &&
          messageKnown &&
          matchesSource(action.input) &&
          action.input.endUtf16 > action.input.startUtf16 &&
          scopeValid
        );
      }
      case 'CORRECT_MEMORY':
        return (
          known.memoryFacts.has(action.input.factRef) &&
          anchored(action.input.sourceSpanId) &&
          matchesSource(action.input) &&
          action.input.endUtf16 > action.input.startUtf16 &&
          (!known.messages || known.messages.has(action.input.messageId))
        );
      case 'ERASE_MEMORY':
        return (
          known.memoryFacts.has(action.input.factRef) &&
          anchored(action.input.confirmationSpanId)
        );
      case 'ERASE_CONTACT_MEMORY':
        return anchored(action.input.confirmationSpanId);
      case 'REQUEST_OWNER':
      case 'NO_ACTION':
        return true;
    }
  });
  // A model may identify several independent intents within one indivisible
  // source span. The durable ledger still resolves that span only once.
  // Shared groups cover the same complete source set. Typed resource conflicts
  // and dependencies, not a one-mutation limit, determine executable proposals.
  const planned = planTurnActions(locallyValid, known);
  const validIds = new Set(planned.ordered.map((segment) => segment.id));
  for (const group of spanSegments.values()) {
    if (group.length < 2) continue;
    const first = group[0];
    if (!first) continue;
    const canonicalSpans = JSON.stringify([...first.spanIds].sort());
    const reads = new Set<string>();
    let informational = 0;
    let safe = group.every(
      (segment) =>
        validIds.has(segment.id) &&
        JSON.stringify([...segment.spanIds].sort()) === canonicalSpans,
    );
    for (const segment of group) {
      const action = segment.action;
      if (action.capability === 'NO_ACTION') informational++;
      else if (action.capability === 'READ_AVAILABILITY') {
        const key = JSON.stringify([
          action.input.meetingTypeRef,
          action.input.date,
          action.input.preferredTime,
        ]);
        if (reads.has(key)) safe = false;
        reads.add(key);
      }
    }
    if (!safe || informational > 1) {
      for (const segment of group) validIds.delete(segment.id);
    }
  }
  // Reject dependent memory proposals if their parent inquiry was rejected.
  // Propagate invalidation to the entire shared group until no changes remain.
  let changed = true;
  while (changed) {
    changed = false;
    for (const segment of locallyValid) {
      if (!validIds.has(segment.id)) continue;
      const action = segment.action;
      const missingParent =
        action.capability === 'RECORD_MEMORY' &&
        action.input.objectiveSegmentRef !== undefined &&
        !validIds.has(action.input.objectiveSegmentRef);
      const incompleteGroup = segment.spanIds.some((id) =>
        spanSegments.get(id)?.some((member) => !validIds.has(member.id)),
      );
      if (missingParent || incompleteGroup) {
        validIds.delete(segment.id);
        changed = true;
      }
    }
  }
  // Resolve typed dependencies and execution phases with one stable graph.
  const accepted = locallyValid.filter((segment) => validIds.has(segment.id));
  const ordered = planTurnActions(accepted, known).ordered;
  const covered = new Set(ordered.flatMap(({ spanIds }) => spanIds));
  return {
    accepted: ordered,
    unresolvedSpanIds: [...known.spans].filter((id) => !covered.has(id)),
  };
}

/** Every proposed intent touching a span must have a corresponding result
 * before that span can be included in a deliverable unit. Informational
 * claims still require the independent semantic verifier.
 */
export function unitCoversIntentSegments(
  segments: readonly ResponseAnalysis['accepted'][number][],
  unit: { spanIds: readonly string[]; evidenceIds: readonly string[] },
  actionEvidence: readonly { segmentId: string; evidenceId: string }[],
): boolean {
  return unit.spanIds.every((spanId) => {
    const related = segments.filter((segment) =>
      segment.spanIds.includes(spanId),
    );
    return (
      related.length > 0 &&
      (related.length === 1 ||
        related.every((segment) =>
          segment.spanIds.every((id) => unit.spanIds.includes(id)),
        )) &&
      related.every(
        (segment) =>
          segment.action.capability === 'NO_ACTION' ||
          actionEvidence.some(
            (result) =>
              result.segmentId === segment.id &&
              unit.evidenceIds.includes(result.evidenceId),
          ),
      )
    );
  });
}
