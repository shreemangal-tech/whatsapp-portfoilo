import type { Prisma } from '@clinic/database';
import type { ResponseAnalysis } from './analysis-contract.js';
import type { BookingActionResult } from './turn-booking-actions.js';
import type { MemoryActionResult } from './turn-memory-objective-actions.js';
import type { PortfolioAiCallOutcome } from '../portfolio-ai-budget.js';
import { assertCurrentLease, type TurnLease } from './durable-turn-store.js';
import { hasStoredActionResults } from './turn-action-authorization.js';
import { lockTurnLane, type TurnScope } from './turn-scope.js';
import { ensureOpenTurnObligations } from './response-obligation-store.js';

export type TurnFailureReason =
  | 'deadline'
  | 'provider_error'
  | 'rate_limited'
  | 'generation_unusable'
  | 'verification_unusable'
  | 'internal_error';

export class TurnModelFailure extends Error {
  constructor(
    readonly reason: TurnFailureReason,
    readonly retryable: boolean,
  ) {
    super('TURN_MODEL_FAILURE');
  }
}

/** Classify transient provider failures at any stage. The durable retry gate
 * separately prevents replay of committed actions or staged delivery. */
export function classifyTurnFailure(
  stage: string | undefined,
  outcome: PortfolioAiCallOutcome | undefined,
  _analysisReceived: boolean,
  aborted: boolean,
): TurnModelFailure {
  const verification = stage?.includes('verification') ?? false;
  const reason: TurnFailureReason =
    aborted || outcome === 'timeout'
      ? 'deadline'
      : outcome === 'rate_limited'
        ? 'rate_limited'
        : outcome === 'transport_error' || outcome === 'provider_rejected'
          ? 'provider_error'
          : outcome === 'invalid_response' || outcome === 'response_received'
            ? verification
              ? 'verification_unusable'
              : 'generation_unusable'
            : 'internal_error';
  return new TurnModelFailure(
    reason,
    aborted ||
      outcome === 'transport_error' ||
      outcome === 'timeout' ||
      outcome === 'rate_limited',
  );
}

export function mayRetryTurn(
  replanCount: number,
  segments: unknown,
  envelopeCount: number,
): boolean {
  // This operational bound is not a business rule or response template.
  return (
    replanCount >= 0 &&
    replanCount < 3 &&
    !hasStoredActionResults(segments) &&
    envelopeCount === 0
  );
}

/** Release only the current fenced turn. The normal scanner claims it again,
 * rebuilds context and obtains a fresh, fully metered AI reservation.
 */
export async function requeueTransientTurn(
  tx: Prisma.TransactionClient,
  rawScope: TurnScope,
  lease: TurnLease,
): Promise<boolean> {
  const { scope } = await lockTurnLane(tx, rawScope);
  await assertCurrentLease(tx, scope, lease);
  const turn = await tx.conversationTurn.findFirstOrThrow({
    where: { ...scope, id: lease.turnId },
    select: {
      replanCount: true,
      segments: true,
      _count: { select: { envelopes: true } },
    },
  });
  if (!mayRetryTurn(turn.replanCount, turn.segments, turn._count.envelopes))
    return false;
  // A pause is authoritative; a retry must never activate a runtime.
  const runtime = await tx.portfolioAutomationRuntime.findUnique({
    where: { clinicId: scope.clinicId },
    select: { engineVersion: true, phase: true },
  });
  if (runtime?.engineVersion !== 2 || runtime.phase !== 'ACTIVE') return false;
  await ensureOpenTurnObligations(tx, scope, lease);
  const updated = await tx.$executeRaw`
    UPDATE conversation_turns
    SET status = 'PENDING', terminal_reason = NULL,
      replan_count = replan_count + 1, lease_owner = NULL,
      lease_claimed_at = NULL, lease_expires_at = NULL,
      updated_at = clock_timestamp()
    WHERE id = ${lease.turnId}::uuid AND clinic_id = ${scope.clinicId}::uuid
      AND conversation_id = ${scope.conversationId}::uuid AND contact_id = ${scope.contactId}::uuid
      AND status = 'CLAIMED' AND lease_owner = ${lease.workerId} AND lease_fence = ${lease.fence}
      AND lease_expires_at > clock_timestamp() AND replan_count < 3
  `;
  if (updated !== 1) throw new Error('TURN_LEASE_LOST');
  return true;
}

/** Do not repeat an identical approved acknowledgement while its earlier
 * request remains unresolved and delivery was acknowledged or is uncertain.
 * A known failed/not-started send does not suppress a later acknowledgement.
 */
export async function alreadyAcknowledgedRecovery(
  tx: Prisma.TransactionClient,
  scope: TurnScope,
  turnId: string,
  version: number,
): Promise<boolean> {
  const previous = await tx.portfolioTurnEnvelope.findFirst({
    where: {
      clinicId: scope.clinicId,
      conversationId: scope.conversationId,
      turnId: { not: turnId },
      turn: {
        contactId: scope.contactId,
        frozenReplyPlan: { path: ['approvedRecoveryVersion'], equals: version },
        obligations: { some: { state: { not: 'RESOLVED' } } },
      },
      message: {
        OR: [
          { status: { in: ['SENT', 'DELIVERED', 'READ'] } },
          { outboundSendState: { in: ['SENDING', 'UNCERTAIN'] } },
          { status: { not: 'FAILED' }, outboundSendState: 'ACKNOWLEDGED' },
        ],
      },
    },
    select: { messageId: true },
  });
  return previous !== null;
}

type ActionOutcome = Pick<
  BookingActionResult | MemoryActionResult,
  'segmentId' | 'capability' | 'status'
>;
const incompleteActionStatuses = new Set<ActionOutcome['status']>([
  'READY',
  'NEEDS_CUSTOMER_NAME',
  'SLOT_UNAVAILABLE',
  'POLICY_BLOCKED',
  'NOT_FOUND',
  'AMBIGUOUS_OBJECTIVE',
  'MEMORY_CONFLICT',
  'REJECTED',
]);

/** Clarification or an incomplete action is progress, not a fulfilled request.
 * One incomplete intent keeps a compound source open even if others succeeded.
 * Result status comes from the actual executor, never the generator's wording.
 * The semantic verifier
 * must still accept the exact text; a generator label grants no send bypass.
 */
export function nonResolvingSpans(
  segments: readonly ResponseAnalysis['accepted'][number][],
  units: readonly { spanIds: readonly string[] }[],
  results: readonly ActionOutcome[] = [],
): string[] {
  return [...new Set(units.flatMap((unit) => unit.spanIds))].filter((span) => {
    const related = segments.filter((segment) =>
      segment.spanIds.includes(span),
    );
    return related.some(
      (segment) =>
        (segment.kind === 'CLARIFICATION' &&
          segment.action.capability === 'NO_ACTION') ||
        results.some(
          (result) =>
            result.segmentId === segment.id &&
            result.capability === segment.action.capability &&
            incompleteActionStatuses.has(result.status),
        ),
    );
  });
}
