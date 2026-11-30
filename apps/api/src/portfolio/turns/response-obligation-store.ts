import type { Prisma } from '@clinic/database';

import { assertCurrentLease, type TurnLease } from './durable-turn-store.js';
import { buildTurnSpans } from './turn-foundation.js';
import { lockTurnLane, type TurnScope } from './turn-scope.js';

/** Caller owns the lane lock and current lease. Retries and terminal failures
 * retain the same idempotent source obligations in their fenced transaction. */
export async function ensureOpenTurnObligations(
  tx: Prisma.TransactionClient,
  scope: TurnScope,
  lease: TurnLease,
): Promise<void> {
  const turn = await tx.conversationTurn.findFirstOrThrow({
    where: { ...scope, id: lease.turnId },
    select: {
      inputs: {
        orderBy: { position: 'asc' },
        select: { message: { select: { id: true, textBody: true } } },
      },
    },
  });
  const spans = buildTurnSpans(
    turn.inputs.map(({ message }) => ({
      id: message.id,
      text: message.textBody ?? '',
    })),
  );
  if (!spans.length) throw new Error('TURN_NO_INPUTS');
  await tx.responseObligation.createMany({
    data: spans.map((span) => ({
      ...scope,
      sourceTurnId: lease.turnId,
      sourceSpanId: span.id,
      sourceMessageId: span.messageId,
      startUtf16: span.startUtf16,
      endUtf16: span.endUtf16,
      kind: 'UNRESOLVED_REQUEST',
      state: 'OPEN',
    })),
    skipDuplicates: true,
  });
}

/**
 * Safe terminal recovery for experimental turns that cannot be answered.
 * Every source span has a durable OPEN obligation, including non-text input.
 * Caller owns the transaction; no customer reply or external action here.
 */
export async function deferTurnWithObligations(
  tx: Prisma.TransactionClient,
  rawScope: TurnScope,
  lease: TurnLease,
  reason:
    | 'VERIFICATION_FAILED'
    | 'CONTEXT_BLOCKED'
    | 'MODEL_UNAVAILABLE'
    | 'ACTION_RECOVERY_REQUIRED'
    | 'REHEARSAL_NOT_AUTHORIZED',
): Promise<void> {
  if (
    ![
      'VERIFICATION_FAILED',
      'CONTEXT_BLOCKED',
      'MODEL_UNAVAILABLE',
      'ACTION_RECOVERY_REQUIRED',
      'REHEARSAL_NOT_AUTHORIZED',
    ].includes(reason)
  )
    throw new Error('TURN_DEFER_REASON_INVALID');
  const { scope } = await lockTurnLane(tx, rawScope);
  await assertCurrentLease(tx, scope, lease);
  await ensureOpenTurnObligations(tx, scope, lease);
  // Final conditional update uses database clock and fence. On any mismatch,
  // throw so the transaction rolls back newly staged obligations as well.
  const updated = await tx.$executeRaw`
    UPDATE conversation_turns SET status = 'DEFERRED', terminal_reason = ${reason},
      lease_owner = NULL, lease_claimed_at = NULL, lease_expires_at = NULL, updated_at = clock_timestamp()
    WHERE id = ${lease.turnId}::uuid AND clinic_id = ${scope.clinicId}::uuid
      AND conversation_id = ${scope.conversationId}::uuid AND contact_id = ${scope.contactId}::uuid
      AND status = 'CLAIMED' AND lease_owner = ${lease.workerId}
      AND lease_fence = ${lease.fence} AND lease_expires_at > clock_timestamp()
  `;
  if (updated !== 1) throw new Error('TURN_LEASE_LOST');
}
