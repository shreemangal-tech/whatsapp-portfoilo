import { z } from 'zod';
import { contactFields, objectiveFields } from './memory-policy.js';

const reference = z.string().min(1).max(256);
const empty = z.strictObject({});
const memoryFieldEnum = z.enum([...contactFields, ...objectiveFields]);
const contactFieldSet = new Set<string>(contactFields);
const actionSchema = z.discriminatedUnion('capability', [
  z.strictObject({
    capability: z.literal('READ_AVAILABILITY'),
    input: z.strictObject({ meetingTypeRef: reference, date: z.iso.date() }),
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
      messageId: reference.optional(),
      startUtf16: z.number().int().min(0).optional(),
      endUtf16: z.number().int().min(1).optional(),
      quote: z.string().trim().min(1).max(300).optional(),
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
export interface AnalysisReferences {
  spans: ReadonlySet<string>;
  evidence: ReadonlySet<string>;
  meetingTypes: ReadonlySet<string>;
  meetings: ReadonlySet<string>;
  slots: ReadonlySet<string>;
  objectives: ReadonlySet<string>;
  memoryFacts: ReadonlySet<string>;
  messages?: ReadonlySet<string>;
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
  const spanCounts = new Map<string, number>();
  const createInquiryIds = new Set<string>();
  for (const segment of parsed.data.segments) {
    segmentCounts.set(segment.id, (segmentCounts.get(segment.id) ?? 0) + 1);
    for (const spanId of segment.spanIds)
      spanCounts.set(spanId, (spanCounts.get(spanId) ?? 0) + 1);
    if (segment.action.capability === 'CREATE_INQUIRY')
      createInquiryIds.add(segment.id);
  }
  const accepted = parsed.data.segments.filter((segment) => {
    if (
      segmentCounts.get(segment.id) !== 1 ||
      segment.spanIds.some(
        (id) => !known.spans.has(id) || spanCounts.get(id) !== 1,
      ) ||
      segment.evidenceRefs.some((id) => !known.evidence.has(id))
    )
      return false;
    const action = segment.action;
    const anchored = (id: string) => segment.spanIds.includes(id);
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
          action.input.endUtf16 > action.input.startUtf16 &&
          scopeValid
        );
      }
      case 'CORRECT_MEMORY':
        return (
          known.memoryFacts.has(action.input.factRef) &&
          anchored(action.input.sourceSpanId) &&
          (action.input.messageId === undefined ||
            !known.messages ||
            known.messages.has(action.input.messageId))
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
  const covered = new Set(accepted.flatMap(({ spanIds }) => spanIds));
  return {
    accepted,
    unresolvedSpanIds: [...known.spans].filter((id) => !covered.has(id)),
  };
}
