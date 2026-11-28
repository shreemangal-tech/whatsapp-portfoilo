import { createHash } from 'node:crypto';
import { z } from 'zod';
import type { validateAnalysis } from './analysis-contract.js';
import { assertAuthorizedActionPlan } from './turn-action-authorization.js';
import type { TurnLease } from './durable-turn-store.js';
import type { ReadyTurnContext } from './turn-model-context.js';
import type { TurnScope } from './turn-scope.js';

const stageSchema = z.strictObject({
  resultEvidenceIds: z.array(z.string().min(1)),
  memoryEpoch: z.number().int().nonnegative(),
  revisionDigest: z.string().length(64),
  fence: z.string(),
});
export const actionJournalSchema = z.strictObject({
  version: z.literal(1),
  scope: z.strictObject({
    clinicId: z.uuid(),
    contactId: z.uuid(),
    conversationId: z.uuid(),
    turnId: z.uuid(),
  }),
  planDigest: z.string().length(64),
  sourceDigest: z.string().length(64),
  sourceSpans: z.array(
    z.strictObject({
      id: z.string(),
      messageId: z.uuid(),
      startUtf16: z.number().int().nonnegative(),
      endUtf16: z.number().int().nonnegative(),
    }),
  ),
  accepted: z.array(
    z.strictObject({
      id: z.string(),
      spanIds: z.array(z.string()),
      kind: z.string(),
      evidenceRefs: z.array(z.string()),
      capability: z.string(),
      proposalDigest: z.string().length(64),
    }),
  ),
  unresolvedSpanIds: z.array(z.string()),
  availabilityRequests: z
    .array(
      z.strictObject({
        segmentId: z.string(),
        meetingTypeId: z.uuid(),
        date: z.iso.date(),
      }),
    )
    .optional(),
  stages: z.strictObject({
    booking: stageSchema.optional(),
    memory: stageSchema.optional(),
  }),
});

const digest = (value: unknown) =>
  createHash('sha256').update(JSON.stringify(value)).digest('hex');
export const actionJournalDigest = digest;

const stageCapabilities = {
  booking: new Set([
    'START_BOOKING',
    'CONFIRM_BOOKING',
    'CANCEL_BOOKING',
    'RESCHEDULE_BOOKING',
  ]),
  memory: new Set([
    'CREATE_INQUIRY',
    'UPDATE_INQUIRY',
    'RECORD_MEMORY',
    'CORRECT_MEMORY',
    'ERASE_MEMORY',
    'ERASE_CONTACT_MEMORY',
    'REQUEST_OWNER',
  ]),
};

/** Transaction-local journal construction, never execution or send authority.
 * Store the reviewed source ledger without duplicating raw text, quotes, names,
 * or subjects. Actual results remain in the same transaction's result arrays.
 */
export function journalActionStage(
  priorSegments: unknown,
  scope: TurnScope,
  lease: TurnLease,
  analysis: ReturnType<typeof validateAnalysis>,
  before: Pick<ReadyTurnContext, 'turnId' | 'revisions' | 'inbound'>,
  after: Pick<ReadyTurnContext, 'turnId' | 'revisions' | 'inbound'>,
  stage: 'booking' | 'memory',
  results: readonly {
    evidenceId: string;
    segmentId: string;
    turnId: string;
    capability: string;
  }[],
) {
  assertAuthorizedActionPlan(analysis, scope, lease);
  if (
    before.turnId !== lease.turnId ||
    after.turnId !== lease.turnId ||
    before.revisions.leaseFence !== lease.fence.toString() ||
    after.revisions.leaseFence !== lease.fence.toString()
  )
    throw new Error('TURN_JOURNAL_SCOPE_MISMATCH');
  const binding = {
    clinicId: scope.clinicId,
    contactId: scope.contactId,
    conversationId: scope.conversationId,
    turnId: lease.turnId,
  };
  const planDigest = digest(analysis);
  const sourceDigest = digest(before.inbound);
  if (sourceDigest !== digest(after.inbound))
    throw new Error('TURN_JOURNAL_SOURCE_CHANGED');
  const prior =
    typeof priorSegments === 'object' &&
    priorSegments !== null &&
    !Array.isArray(priorSegments) &&
    'actionJournal' in priorSegments
      ? actionJournalSchema.parse(priorSegments.actionJournal)
      : null;
  if (
    prior &&
    (digest(prior.scope) !== digest(binding) ||
      prior.planDigest !== planDigest ||
      prior.sourceDigest !== sourceDigest)
  )
    throw new Error('TURN_JOURNAL_PLAN_CHANGED');
  if (prior?.stages[stage]) throw new Error('TURN_ACTION_RECOVERY_REQUIRED');
  const seen = new Set<string>();
  for (const result of results) {
    const segment = analysis.accepted.find(
      (item) => item.id === result.segmentId,
    );
    if (!segment) throw new Error('TURN_JOURNAL_RESULT_MISMATCH');
    if (
      result.turnId !== lease.turnId ||
      !stageCapabilities[stage].has(result.capability) ||
      segment.action.capability !== result.capability ||
      seen.has(result.segmentId)
    )
      throw new Error('TURN_JOURNAL_RESULT_MISMATCH');
    seen.add(result.segmentId);
  }
  const expected = analysis.accepted.filter((segment) =>
    stageCapabilities[stage].has(segment.action.capability),
  );
  if (
    expected.length === 0 ||
    expected.length !== seen.size ||
    expected.some((segment) => !seen.has(segment.id))
  )
    throw new Error('TURN_JOURNAL_RESULTS_INCOMPLETE');
  return actionJournalSchema.parse({
    ...(prior ?? {
      version: 1,
      scope: binding,
      planDigest,
      sourceDigest,
      sourceSpans: before.inbound.map(
        ({ id, messageId, startUtf16, endUtf16 }) => ({
          id,
          messageId,
          startUtf16,
          endUtf16,
        }),
      ),
      accepted: analysis.accepted.map((segment) => ({
        id: segment.id,
        spanIds: segment.spanIds,
        kind: segment.kind,
        evidenceRefs: segment.evidenceRefs,
        capability: segment.action.capability,
        proposalDigest: digest(segment.action),
      })),
      unresolvedSpanIds: analysis.unresolvedSpanIds,
      availabilityRequests: analysis.accepted.flatMap((segment) =>
        segment.action.capability === 'READ_AVAILABILITY'
          ? [
              {
                segmentId: segment.id,
                meetingTypeId: segment.action.input.meetingTypeRef,
                date: segment.action.input.date,
              },
            ]
          : [],
      ),
    }),
    stages: {
      ...prior?.stages,
      [stage]: {
        resultEvidenceIds: results.map(({ evidenceId }) => evidenceId),
        memoryEpoch: after.revisions.memoryEpoch,
        revisionDigest: digest(after.revisions),
        fence: lease.fence.toString(),
      },
    },
  });
}
