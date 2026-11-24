import type { Prisma, PrismaClient } from '@clinic/database';

import { withTenantTransaction } from '../../src/database/tenant-transaction-context.js';
import { ContextBuilder } from '../../src/portfolio/turns/context-builder.js';
import {
  assertCurrentLease,
  type TurnLease,
} from '../../src/portfolio/turns/durable-turn-store.js';
import {
  sealRehearsal,
  verifyRehearsalSeal,
  type RehearsalSeal,
} from '../../src/portfolio/turns/rehearsal-seal.js';
import { deferTurnWithObligations } from '../../src/portfolio/turns/response-obligation-store.js';
import {
  evaluateShadowPlan,
  type ShadowPorts,
  type ShadowInput,
} from '../../src/portfolio/turns/shadow-plan.js';
import { isTurnRevisionCurrent } from '../../src/portfolio/turns/turn-foundation.js';
import type { TurnScope } from '../../src/portfolio/turns/turn-scope.js';

/** This module is test-only; no production imports or provider credential path. */
async function requireFixtureDatabase(tx: Prisma.TransactionClient) {
  const [row] = await tx.$queryRaw<
    { name: string }[]
  >`SELECT current_database() AS name`;
  if (process.env.NODE_ENV !== 'test' || !row?.name.endsWith('_test'))
    throw new Error('REHEARSAL_REQUIRES_TEST_DATABASE');
}

/**
 * One cohesive rehearsal: scoped read -> model ports outside DB transaction
 * -> fresh snapshot and fence -> atomic sealed plan + all outstanding obligations.
 * This deliberately never stages a WhatsApp Message or resolves an obligation.
 */
export async function rehearseClaimedTurn(
  db: PrismaClient,
  scope: TurnScope,
  lease: TurnLease,
  ports: ShadowPorts,
  locale: string,
  signal: AbortSignal,
) {
  const builder = new ContextBuilder(db);
  const snapshot = await withTenantTransaction(
    db,
    scope.clinicId,
    async (tx) => {
      await requireFixtureDatabase(tx);
      return builder.buildInTransaction(tx, scope, lease);
    },
  );
  if (snapshot.status !== 'READY') {
    await withTenantTransaction(db, scope.clinicId, async (tx) => {
      await requireFixtureDatabase(tx);
      await deferTurnWithObligations(tx, scope, lease, 'CONTEXT_BLOCKED');
    });
    return { status: 'DEFERRED' as const, reason: snapshot.reason };
  }
  // Only synthetic fixture content; real customer snapshots are not approved
  // for external model use. The narrower evidence subset is deliberate.
  const input: ShadowInput = {
    turnId: lease.turnId,
    revisions: snapshot.revisions,
    spans: snapshot.inbound,
    evidence: snapshot.publishedFacts.map((fact) => ({
      id: fact.id,
      scope: 'PUBLISHED_BUSINESS',
      text: fact.answer,
    })),
    locale,
  };
  const evaluated = await evaluateShadowPlan(input, ports, signal);
  const plan = sealRehearsal({
    turnId: lease.turnId,
    revisions: snapshot.revisions,
    sourceSpanIds: snapshot.inbound.map(({ id }) => id),
    candidates: evaluated.units.flatMap((unit) =>
      unit.disposition === 'ANSWER'
        ? [
            {
              spanIds: unit.spanIds,
              evidenceIds: unit.evidenceIds,
              text: unit.text,
            },
          ]
        : [],
    ),
    deadlineAt: lease.expiresAt.toISOString(),
  });
  await persistRehearsal(db, scope, lease, plan);
  return {
    status: 'DEFERRED' as const,
    reason: 'REHEARSAL_NOT_AUTHORIZED',
    plan,
  };
}

export async function persistRehearsal(
  db: PrismaClient,
  scope: TurnScope,
  lease: TurnLease,
  rawPlan: RehearsalSeal,
): Promise<void> {
  const plan = structuredClone(rawPlan);
  if (!verifyRehearsalSeal(plan) || plan.turnId !== lease.turnId)
    throw new Error('REHEARSAL_SEAL_INVALID');
  await withTenantTransaction(db, scope.clinicId, async (tx) => {
    await requireFixtureDatabase(tx);
    const current = await new ContextBuilder(db).buildInTransaction(
      tx,
      scope,
      lease,
    );
    const [clock] = await tx.$queryRaw<
      { now: Date }[]
    >`SELECT clock_timestamp() AS now`;
    if (
      !clock ||
      current.status !== 'READY' ||
      !isTurnRevisionCurrent(
        plan.revisions,
        current.revisions,
        lease.expiresAt,
        clock.now,
      ) ||
      Date.parse(plan.deadlineAt) <= clock.now.getTime()
    )
      throw new Error('REHEARSAL_STALE');
    const ids = current.inbound.map(({ id }) => id);
    if (
      ids.length !== plan.sourceSpanIds.length ||
      ids.some((id, index) => id !== plan.sourceSpanIds[index])
    )
      throw new Error('REHEARSAL_INPUT_CHANGED');
    const knownEvidence = new Set(current.publishedFacts.map(({ id }) => id));
    if (
      plan.candidates.some((candidate) =>
        candidate.evidenceIds.some((id) => !knownEvidence.has(id)),
      )
    )
      throw new Error('REHEARSAL_EVIDENCE_CHANGED');
    await assertCurrentLease(tx, scope, lease);
    const saved = await tx.conversationTurn.updateMany({
      where: {
        ...scope,
        id: lease.turnId,
        status: 'CLAIMED',
        leaseFence: lease.fence,
        leaseOwner: lease.workerId,
      },
      data: { frozenReplyPlan: plan as unknown as Prisma.InputJsonValue },
    });
    if (saved.count !== 1) throw new Error('TURN_LEASE_LOST');
    await deferTurnWithObligations(
      tx,
      scope,
      lease,
      'REHEARSAL_NOT_AUTHORIZED',
    );
  });
}
