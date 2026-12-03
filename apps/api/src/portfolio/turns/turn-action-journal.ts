import { createHash } from 'node:crypto';
import { z } from 'zod';
import type { Prisma } from '@clinic/database';
import { analysisSchema, type validateAnalysis } from './analysis-contract.js';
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
  bookingRequests: z
    .array(
      z.strictObject({
        segmentId: z.string().min(1),
        action: analysisSchema.shape.segments.element.shape.action.refine(
          (action) => stageCapabilities.booking.has(action.capability),
        ),
      }),
    )
    .optional(),
  availabilityRequests: z
    .array(
      z.strictObject({
        segmentId: z.string(),
        meetingTypeId: z.uuid(),
        date: z.iso.date(),
        preferredTime: z
          .string()
          .regex(/^(?:[01]\d|2[0-3]):[0-5]\d$/u)
          .optional(),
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

/** A fresh receipt may authorize only the exact previously reviewed booking
 * operations whose stage never committed. This is not replay authorization.
 * Callers must also validate the live committed memory results under the lane.
 */
export function isPendingBookingPlan(
  journal: z.infer<typeof actionJournalSchema>,
  analysis: ReturnType<typeof validateAnalysis>,
  context: Pick<ReadyTurnContext, 'revisions'>,
): boolean {
  const prior = journal.accepted.filter((segment) =>
    stageCapabilities.booking.has(segment.capability),
  );
  const requests = journal.bookingRequests;
  if (
    requests?.length !== prior.length ||
    new Set(requests.map(({ segmentId }) => segmentId)).size !== prior.length
  )
    return false;
  return Boolean(
    journal.stages.memory &&
    !journal.stages.booking &&
    journal.stages.memory.memoryEpoch === context.revisions.memoryEpoch &&
    prior.length > 0 &&
    prior.length === analysis.accepted.length &&
    new Set(analysis.accepted.map(({ id }) => id)).size === prior.length &&
    analysis.accepted.every((segment) => {
      const expected = prior.find(({ id }) => id === segment.id);
      return (
        expected &&
        stageCapabilities.booking.has(segment.action.capability) &&
        requests.some(
          (request) =>
            request.segmentId === segment.id &&
            digest(request.action) === expected.proposalDigest,
        ) &&
        digest(segment.spanIds) === digest(expected.spanIds) &&
        segment.kind === expected.kind &&
        digest(segment.evidenceRefs) === digest(expected.evidenceRefs) &&
        segment.action.capability === expected.capability &&
        digest(segment.action) === expected.proposalDigest &&
        !segment.spanIds.some((id) => analysis.unresolvedSpanIds.includes(id))
      );
    }),
  );
}

async function checkBookingSourceCurrency(
  tx: Prisma.TransactionClient,
  scope: TurnScope,
  turnId: string,
  requireAssignedAdmission: boolean,
): Promise<boolean> {
  const [proof] = await tx.$queryRaw<{ current: boolean }[]>`
    WITH source AS (
      SELECT m.provider_message_id, w.id AS receipt_id, w.received_at,
        a.turn_id AS admitted_turn, a.state AS admission_state,
        w.payload_json->>'type' AS event_type,
        w.payload_json->>'fromE164' AS sender,
        w.payload_json->>'phoneNumberId' AS channel,
        p.whatsapp_e164 AS expected_sender, c.whatsapp_phone_number_id AS expected_channel
      FROM conversation_turn_inputs i
      JOIN messages m ON m.clinic_id = i.clinic_id AND m.conversation_id = i.conversation_id AND m.id = i.message_id
      JOIN conversations c ON c.clinic_id = i.clinic_id AND c.id = i.conversation_id AND c.patient_id = ${scope.contactId}::uuid
      JOIN patients p ON p.clinic_id = c.clinic_id AND p.id = c.patient_id
      LEFT JOIN webhook_events w ON w.clinic_id = m.clinic_id AND w.provider = 'META' AND w.event_key = m.provider_message_id
      LEFT JOIN portfolio_turn_admissions a ON a.clinic_id = i.clinic_id AND a.conversation_id = i.conversation_id AND a.contact_id = p.id AND a.message_id = i.message_id AND a.engine_version = 2
      WHERE i.clinic_id = ${scope.clinicId}::uuid AND i.conversation_id = ${scope.conversationId}::uuid AND i.turn_id = ${turnId}::uuid
    )
    SELECT count(*) > 0
      AND (
        NOT ${requireAssignedAdmission}::boolean
        OR coalesce(bool_and(coalesce(receipt_id IS NOT NULL AND admitted_turn = ${turnId}::uuid AND admission_state = 'ASSIGNED'
          AND event_type = 'INBOUND_MESSAGE' AND sender = expected_sender AND channel = expected_channel, false)), false)
      )
      AND NOT EXISTS (
        SELECT 1 FROM webhook_events incoming
        JOIN patients p ON p.clinic_id = incoming.clinic_id AND p.id = ${scope.contactId}::uuid
        JOIN conversations c ON c.clinic_id = p.clinic_id AND c.patient_id = p.id AND c.id = ${scope.conversationId}::uuid
        WHERE incoming.clinic_id = ${scope.clinicId}::uuid AND incoming.provider = 'META'
          AND incoming.received_at >= (SELECT min(received_at) FROM source)
          AND incoming.payload_json->>'type' = 'INBOUND_MESSAGE'
          AND incoming.payload_json->>'fromE164' = p.whatsapp_e164
          AND incoming.payload_json->>'phoneNumberId' = c.whatsapp_phone_number_id
          AND NOT EXISTS (SELECT 1 FROM source WHERE provider_message_id = incoming.event_key)
          AND (
            ${requireAssignedAdmission}::boolean
            OR NOT EXISTS (
              SELECT 1 FROM messages m_old
              JOIN portfolio_turn_admissions a_old ON a_old.clinic_id = m_old.clinic_id
                AND a_old.conversation_id = m_old.conversation_id
                AND a_old.contact_id = p.id
                AND a_old.message_id = m_old.id
                AND a_old.engine_version = 2
              JOIN conversation_turns t_old ON t_old.id = a_old.turn_id
              JOIN conversation_turns t_cur ON t_cur.id = ${turnId}::uuid
              WHERE m_old.clinic_id = incoming.clinic_id
                AND m_old.conversation_id = c.id
                AND m_old.provider_message_id = incoming.event_key
                AND a_old.state = 'ASSIGNED'
                AND a_old.turn_id <> ${turnId}::uuid
                AND t_old.created_at <= t_cur.created_at
            )
          )
      ) AS current FROM source
  `;
  return proof?.current === true;
}

/** Caller holds the tenant/contact/conversation lane. A queued or processed
 * later input may change consent, even if its provider timestamp is older.
 * Equal receipt instants are ambiguous and block resumption as well.
 */
export async function pendingBookingSourceIsCurrent(
  tx: Prisma.TransactionClient,
  scope: TurnScope,
  turnId: string,
): Promise<boolean> {
  return checkBookingSourceCurrency(tx, scope, turnId, true);
}

/** Blocks single-pass booking mutations when a newer customer inbound message
 * arrived while the turn's model evaluation was still running.
 */
export async function bookingSourceHasNoNewerInbound(
  tx: Prisma.TransactionClient,
  scope: TurnScope,
  turnId: string,
): Promise<boolean> {
  return checkBookingSourceCurrency(tx, scope, turnId, false);
}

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
      (prior.planDigest !== planDigest &&
        !(
          stage === 'booking' && isPendingBookingPlan(prior, analysis, before)
        )) ||
      prior.sourceDigest !== sourceDigest ||
      digest(prior.sourceSpans) !==
        digest(
          before.inbound.map(({ id, messageId, startUtf16, endUtf16 }) => ({
            id,
            messageId,
            startUtf16,
            endUtf16,
          })),
        ))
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
      bookingRequests: analysis.accepted.flatMap((segment) =>
        stageCapabilities.booking.has(segment.action.capability)
          ? [{ segmentId: segment.id, action: segment.action }]
          : [],
      ),
      availabilityRequests: analysis.accepted.flatMap((segment) =>
        segment.action.capability === 'READ_AVAILABILITY'
          ? [
              {
                segmentId: segment.id,
                meetingTypeId: segment.action.input.meetingTypeRef,
                date: segment.action.input.date,
                ...(segment.action.input.preferredTime !== undefined
                  ? { preferredTime: segment.action.input.preferredTime }
                  : {}),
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
