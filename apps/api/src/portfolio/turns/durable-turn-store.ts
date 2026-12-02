import type { Prisma, PrismaClient } from '@clinic/database';
import { z } from 'zod';

import { withTenantTransaction } from '../../database/tenant-transaction-context.js';
import { lockTurnLane, type TurnScope } from './turn-scope.js';
import { selectReadyInputGroup, type GroupPolicy } from './grouping-policy.js';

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

  async stageAdmittedGroupInTransaction(
    tx: Prisma.TransactionClient,
    raw: TurnScope,
    policy: GroupPolicy,
  ) {
    const { scope } = await lockTurnLane(tx, raw);
    await tx.$queryRaw`SELECT clinic_id FROM portfolio_automation_runtimes WHERE clinic_id = ${scope.clinicId}::uuid FOR SHARE`;
    const runtime = await tx.portfolioAutomationRuntime.findUnique({
      where: { clinicId: scope.clinicId },
    });
    if (runtime?.engineVersion !== 2 || runtime.phase !== 'ACTIVE')
      return { status: 'PAUSED' as const };
    const candidates = await tx.portfolioTurnAdmission.findMany({
      where: { ...scope, engineVersion: 2, state: 'PENDING', turnId: null },
      orderBy: [{ createdAt: 'asc' }, { messageId: 'asc' }],
      take: 100,
      select: { messageId: true },
    });
    const result = await this.stageReadyGroupInTransaction(
      tx,
      scope,
      candidates.map(({ messageId }) => messageId),
      policy,
    );
    if (result.status !== 'READY') return result;
    const assigned = await tx.portfolioTurnAdmission.updateMany({
      where: {
        ...scope,
        engineVersion: 2,
        state: 'PENDING',
        turnId: null,
        messageId: { in: result.messageIds },
      },
      data: { state: 'ASSIGNED', turnId: result.turnId, reason: null },
    });
    if (assigned.count !== result.messageIds.length)
      throw new Error('TURN_ADMISSION_CHANGED');
    return result;
  }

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
        if (
          !first ||
          linked.length !== messageIds.length ||
          linked.some((input) => input.turnId !== first)
        )
          throw new Error('TURN_GROUP_ALREADY_PARTIALLY_ASSIGNED');
        const original = await tx.conversationTurnInput.findMany({
          where: {
            clinicId: scope.clinicId,
            conversationId: scope.conversationId,
            turnId: first,
          },
          orderBy: { position: 'asc' },
          select: { messageId: true },
        });
        if (
          original.length !== messageIds.length ||
          original.some((input, index) => input.messageId !== messageIds[index])
        )
          throw new Error('TURN_GROUP_REPLAY_MISMATCH');
        return { turnId: first, replayed: true };
      }
      const turn = await tx.conversationTurn.create({
        data: scope,
        select: { id: true },
      });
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

  /**
   * Select from explicit V2-eligible candidates supplied by a trusted ingress
   * router. Never scan all historical V1 messages. Claiming membership and
   * selecting the group happen under the same lane transaction.
   */
  async stageReadyGroup(
    raw: TurnScope,
    candidates: readonly string[],
    policy: GroupPolicy,
  ) {
    return withTenantTransaction(this.db, raw.clinicId, (tx) =>
      this.stageReadyGroupInTransaction(tx, raw, candidates, policy),
    );
  }

  /** Trusted ingress can atomically attach admission ownership in this transaction. */
  async stageReadyGroupInTransaction(
    tx: Prisma.TransactionClient,
    raw: TurnScope,
    candidates: readonly string[],
    policy: GroupPolicy,
  ) {
    const ids = z.array(z.uuid()).parse(candidates);
    if (new Set(ids).size !== ids.length)
      throw new Error('TURN_DUPLICATE_INPUT');
    const { scope } = await lockTurnLane(tx, raw);
    const messages = await tx.message.findMany({
      where: {
        clinicId: scope.clinicId,
        conversationId: scope.conversationId,
        direction: 'INBOUND',
        id: { in: ids },
      },
      select: {
        id: true,
        providerMessageId: true,
        createdAt: true,
        messageType: true,
        textBody: true,
      },
    });
    if (messages.length !== ids.length)
      throw new Error('TURN_INPUT_SCOPE_MISMATCH');
    const assigned = new Set(
      (
        await tx.conversationTurnInput.findMany({
          where: { clinicId: scope.clinicId, messageId: { in: ids } },
          select: { messageId: true },
        })
      ).map(({ messageId }) => messageId),
    );
    const pending = messages.filter(({ id }) => !assigned.has(id));
    const providerIds = pending.flatMap(({ providerMessageId }) =>
      providerMessageId ? [providerMessageId] : [],
    );
    const arrival = new Map(
      (
        await tx.webhookEvent.findMany({
          where: {
            clinicId: scope.clinicId,
            provider: 'META',
            eventKey: { in: providerIds },
          },
          select: { eventKey: true, receivedAt: true },
        })
      ).map(({ eventKey, receivedAt }) => [eventKey, receivedAt]),
    );
    // Match the persisted arrival timestamp precision; do not relax strict
    // rejection of genuinely future input timestamps.
    const [clock] = await tx.$queryRaw<
      { now: Date }[]
    >`SELECT clock_timestamp()::timestamptz(3) AS now`;
    if (!clock) throw new Error('TURN_GROUP_CLOCK_UNAVAILABLE');
    const decision = selectReadyInputGroup(
      pending.map((message) => {
        const receivedAt = message.providerMessageId
          ? arrival.get(message.providerMessageId)
          : message.createdAt;
        if (!receivedAt) throw new Error('TURN_INPUT_ARRIVAL_UNAVAILABLE');
        return {
          id: message.id,
          receivedAt,
          inputKind:
            message.messageType === 'TEXT' && message.textBody !== null
              ? ('TEXT' as const)
              : ('MEDIA' as const),
        };
      }),
      policy,
      clock.now,
    );
    if (decision.status !== 'READY') return decision;
    const turn = await tx.conversationTurn.create({
      data: scope,
      select: { id: true },
    });
    await tx.conversationTurnInput.createMany({
      data: decision.messageIds.map((messageId, position) => ({
        clinicId: scope.clinicId,
        conversationId: scope.conversationId,
        turnId: turn.id,
        messageId,
        position,
      })),
    });
    return { ...decision, turnId: turn.id };
  }

  async claim(
    raw: TurnScope,
    workerId: string,
    durationMs: number,
    admittedOnly = false,
  ): Promise<TurnLease | null> {
    const lease = leaseSchema.parse({ workerId, durationMs });
    return withTenantTransaction(this.db, raw.clinicId, async (tx) => {
      const { scope } = await lockTurnLane(tx, raw);
      if (admittedOnly) {
        await tx.$queryRaw`SELECT clinic_id FROM portfolio_automation_runtimes WHERE clinic_id = ${scope.clinicId}::uuid FOR SHARE`;
        const runtime = await tx.portfolioAutomationRuntime.findUnique({
          where: { clinicId: scope.clinicId },
        });
        if (runtime?.engineVersion !== 2 || runtime.phase !== 'ACTIVE')
          return null;
      }
      // Prefer an existing claim, even when expired. Never jump ahead of it.
      // Database clock, not worker clock, controls lease expiry.
      const [head] = await tx.$queryRaw<{ id: string }[]>`
        SELECT t.id FROM conversation_turns t
        LEFT JOIN LATERAL (
          SELECT COALESCE(receipt.received_at, m.created_at) AS received_at, m.id
          FROM conversation_turn_inputs i
          JOIN messages m ON m.clinic_id = i.clinic_id
            AND m.conversation_id = i.conversation_id AND m.id = i.message_id
          LEFT JOIN webhook_events receipt ON receipt.clinic_id = m.clinic_id
            AND receipt.provider = 'META' AND receipt.event_key = m.provider_message_id
          WHERE i.clinic_id = t.clinic_id AND i.conversation_id = t.conversation_id AND i.turn_id = t.id
          ORDER BY received_at ASC, m.id ASC LIMIT 1
        ) first_input ON true
        WHERE t.clinic_id = ${scope.clinicId}::uuid
          AND t.conversation_id = ${scope.conversationId}::uuid
          AND t.contact_id = ${scope.contactId}::uuid
          AND t.status IN ('CLAIMED', 'PENDING')
          AND (${!admittedOnly} OR EXISTS (
            SELECT 1 FROM portfolio_turn_admissions admission
            WHERE admission.clinic_id = t.clinic_id
              AND admission.conversation_id = t.conversation_id
              AND admission.contact_id = t.contact_id
              AND admission.turn_id = t.id
              AND admission.engine_version = 2 AND admission.state = 'ASSIGNED'
          ))
        ORDER BY CASE WHEN t.status = 'CLAIMED' THEN 0 ELSE 1 END,
          first_input.received_at ASC NULLS LAST, first_input.id ASC NULLS LAST,
          t.created_at, t.id
        LIMIT 1 FOR UPDATE OF t
      `;
      if (!head) return null;
      const [claimed] = await tx.$queryRaw<
        { id: string; lease_fence: bigint; lease_expires_at: Date }[]
      >`
        UPDATE conversation_turns
        SET status = 'CLAIMED', lease_owner = ${lease.workerId},
          lease_claimed_at = clock_timestamp(),
          lease_expires_at = clock_timestamp() + ${lease.durationMs}::int * interval '1 millisecond',
          lease_fence = lease_fence + 1, updated_at = clock_timestamp()
        WHERE id = ${head.id}::uuid AND clinic_id = ${scope.clinicId}::uuid
          AND conversation_id = ${scope.conversationId}::uuid AND contact_id = ${scope.contactId}::uuid
          AND ((status = 'PENDING' AND (
            replan_count = 0 OR updated_at + CASE replan_count
              WHEN 1 THEN interval '10 seconds'
              WHEN 2 THEN interval '30 seconds'
              ELSE interval '65 seconds'
            END <= clock_timestamp()
          )) OR (status = 'CLAIMED' AND lease_expires_at <= clock_timestamp()))
        RETURNING id, lease_fence, lease_expires_at
      `;
      return claimed
        ? {
            turnId: claimed.id,
            workerId: lease.workerId,
            fence: claimed.lease_fence,
            expiresAt: claimed.lease_expires_at,
          }
        : null;
    });
  }
  /** Renewal never changes ownership/fence or extends past the claim's cap. */
  async renew(
    raw: TurnScope,
    current: TurnLease,
    durationMs: number,
  ): Promise<TurnLease | null> {
    const requested = leaseSchema.parse({
      workerId: current.workerId,
      durationMs,
    });
    return withTenantTransaction(this.db, raw.clinicId, async (tx) => {
      const { scope } = await lockTurnLane(tx, raw);
      const [renewed] = await tx.$queryRaw<{ lease_expires_at: Date }[]>`
        UPDATE conversation_turns
        SET lease_expires_at = GREATEST(lease_expires_at, LEAST(
          clock_timestamp() + ${requested.durationMs}::int * interval '1 millisecond',
          lease_claimed_at + interval '120 seconds'
        )), updated_at = clock_timestamp()
        WHERE id = ${current.turnId}::uuid AND clinic_id = ${scope.clinicId}::uuid
          AND conversation_id = ${scope.conversationId}::uuid AND contact_id = ${scope.contactId}::uuid
          AND status = 'CLAIMED' AND lease_owner = ${current.workerId}
          AND lease_fence = ${current.fence} AND lease_expires_at > clock_timestamp()
          AND lease_claimed_at + interval '120 seconds' > clock_timestamp()
        RETURNING lease_expires_at
      `;
      return renewed
        ? { ...current, expiresAt: renewed.lease_expires_at }
        : null;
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
