import type { Prisma, PrismaClient } from '@clinic/database';
import { z } from 'zod';

import { withTenantTransaction } from '../../database/tenant-transaction-context.js';
import { lockTurnLane, type TurnScope } from './turn-scope.js';

const messageIdsSchema = z.array(z.uuid()).min(1);
const leaseSchema = z.strictObject({
  workerId: z.string().trim().min(1).max(128),
  durationMs: z.number().int().min(1000).max(120_000),
});
export interface TurnLease {
  turnId: string;
  workerId: string;
  fence: bigint;
  expiresAt: Date;
}

/**
 * P1 staging repository. No scheduling, provider calls or V1/V2 switch here.
 * The caller supplies the ordered, durably persisted inbound IDs selected by
 * the verified ingress grouping policy. Replays must match the whole group.
 */
export class DurableTurnStore {
  constructor(private readonly db: PrismaClient) {}

  async stage(raw: TurnScope, rawMessageIds: readonly string[]) {
    const messageIds = messageIdsSchema.parse(rawMessageIds);
    if (new Set(messageIds).size !== messageIds.length)
      throw new Error('TURN_DUPLICATE_INPUT');
    return withTenantTransaction(this.db, raw.clinicId, async (tx) => {
      const { scope } = await lockTurnLane(tx, raw);
      const messages = await tx.message.findMany({
        where: {
          clinicId: scope.clinicId,
          conversationId: scope.conversationId,
          direction: 'INBOUND',
          id: { in: messageIds },
        },
        select: { id: true },
      });
      if (messages.length !== messageIds.length)
        throw new Error('TURN_INPUT_SCOPE_MISMATCH');
      const linked = await tx.conversationTurnInput.findMany({
        where: { clinicId: scope.clinicId, messageId: { in: messageIds } },
        select: { turnId: true },
      });
      if (linked.length) {
        const first = linked[0]?.turnId;
        if (!first || linked.length !== messageIds.length ||
          linked.some((input) => input.turnId !== first))
          throw new Error('TURN_GROUP_ALREADY_PARTIALLY_ASSIGNED');
        const original = await tx.conversationTurnInput.findMany({
          where: { clinicId: scope.clinicId, conversationId: scope.conversationId, turnId: first },
          orderBy: { position: 'asc' },
          select: { messageId: true },
        });
        if (original.length !== messageIds.length ||
          original.some((input, index) => input.messageId !== messageIds[index]))
          throw new Error('TURN_GROUP_REPLAY_MISMATCH');
        return { turnId: first, replayed: true };
      }
      const turn = await tx.conversationTurn.create({ data: scope, select: { id: true } });
      await tx.conversationTurnInput.createMany({
        data: messageIds.map((messageId, position) => ({
          clinicId: scope.clinicId,
          conversationId: scope.conversationId,
          turnId: turn.id,
          messageId,
          position,
        })),
      });
      return { turnId: turn.id, replayed: false };
    });
  }

  async claim(raw: TurnScope, workerId: string, durationMs: number): Promise<TurnLease | null> {
    const lease = leaseSchema.parse({ workerId, durationMs });
    return withTenantTransaction(this.db, raw.clinicId, async (tx) => {
      const { scope } = await lockTurnLane(tx, raw);
      // Prefer an existing claim, even when expired. Never jump ahead of it.
      // Database clock, not worker clock, controls lease expiry.
      const [head] = await tx.$queryRaw<{ id: string }[]>`
        SELECT id FROM conversation_turns
        WHERE clinic_id = ${scope.clinicId}::uuid
          AND conversation_id = ${scope.conversationId}::uuid
          AND contact_id = ${scope.contactId}::uuid
          AND status IN ('CLAIMED', 'PENDING')
        ORDER BY CASE WHEN status = 'CLAIMED' THEN 0 ELSE 1 END, created_at, id
        LIMIT 1 FOR UPDATE
      `;
      if (!head) return null;
      const [claimed] = await tx.$queryRaw<{ id: string; lease_fence: bigint; lease_expires_at: Date }[]>`
        UPDATE conversation_turns
        SET status = 'CLAIMED', lease_owner = ${lease.workerId},
          lease_expires_at = clock_timestamp() + ${lease.durationMs} * interval '1 millisecond',
          lease_fence = lease_fence + 1, updated_at = clock_timestamp()
        WHERE id = ${head.id}::uuid AND clinic_id = ${scope.clinicId}::uuid
          AND conversation_id = ${scope.conversationId}::uuid AND contact_id = ${scope.contactId}::uuid
          AND (status = 'PENDING' OR (status = 'CLAIMED' AND lease_expires_at <= clock_timestamp()))
        RETURNING id, lease_fence, lease_expires_at
      `;
      return claimed ? {
        turnId: claimed.id,
        workerId: lease.workerId,
        fence: claimed.lease_fence,
        expiresAt: claimed.lease_expires_at,
      } : null;
    });
  }
}

/** Caller holds the lane locks. Final writes must recheck this fence and epoch. */
export async function assertCurrentLease(
  tx: Prisma.TransactionClient,
  scope: TurnScope,
  lease: TurnLease,
): Promise<void> {
  const [row] = await tx.$queryRaw<{ id: string }[]>`
    SELECT id FROM conversation_turns
    WHERE id = ${lease.turnId}::uuid AND clinic_id = ${scope.clinicId}::uuid
      AND conversation_id = ${scope.conversationId}::uuid AND contact_id = ${scope.contactId}::uuid
      AND status = 'CLAIMED' AND lease_owner = ${lease.workerId}
      AND lease_fence = ${lease.fence} AND lease_expires_at > clock_timestamp()
    FOR UPDATE
  `;
  if (!row) throw new Error('TURN_LEASE_LOST');
}
