import { Prisma, type PrismaClient } from '@clinic/database';

import { withTenantTransaction } from '../../database/tenant-transaction-context.js';
import { assertCurrentLease, type TurnLease } from './durable-turn-store.js';
import { validateMemorySource } from './memory-policy.js';
import { lockTurnLane, type TurnScope } from './turn-scope.js';

interface ObservedMemory {
  memoryEpoch: number;
  memoryRevision: number;
}
export type VerifiedMemoryMutation =
  { kind: 'ASSERTION' } | { kind: 'EXPLICIT_CORRECTION'; priorFactId: string };

/**
 * Transactional storage for a proposal that a trusted independent verifier
 * has already semantically approved. Not a model-facing or HTTP endpoint.
 * Its exact-source check alone cannot establish that a quote is a name,
 * budget, correction or other specific semantic field.
 */
export async function persistVerifiedMemory(
  tx: Prisma.TransactionClient,
  rawScope: TurnScope,
  lease: TurnLease,
  observed: ObservedMemory,
  verifiedProposal: unknown,
  mutation: VerifiedMemoryMutation = { kind: 'ASSERTION' },
) {
  // This mode is a trusted verifier/owner authorization, never model output.
  if (!['ASSERTION', 'EXPLICIT_CORRECTION'].includes(mutation.kind))
    throw new Error('MEMORY_MUTATION_INVALID');
  const { scope, lane } = await lockTurnLane(tx, rawScope);
  await assertCurrentLease(tx, scope, lease);
  if (
    lane.patient.memoryEpoch !== observed.memoryEpoch ||
    lane.patient.memoryRevision !== observed.memoryRevision
  )
    throw new Error('MEMORY_REVISION_CHANGED');
  // Conservative deny-all after a tombstone until scoped redaction and
  // explicit post-watermark re-disclosure have been integrated.
  if (
    await tx.customerMemoryTombstone.findFirst({
      where: { clinicId: scope.clinicId, contactId: scope.contactId },
      select: { id: true },
    })
  )
    throw new Error('MEMORY_REDISCLOSURE_POLICY_REQUIRED');
  const turn = await tx.conversationTurn.findFirstOrThrow({
    where: { ...scope, id: lease.turnId },
    select: {
      inputs: {
        select: {
          message: {
            select: {
              id: true,
              textBody: true,
              createdAt: true,
              messageType: true,
            },
          },
        },
      },
    },
  });
  const messages = turn.inputs.flatMap(({ message }) =>
    message.messageType === 'TEXT' && message.textBody !== null
      ? [
          {
            id: message.id,
            text: message.textBody,
            observedAt: message.createdAt,
          },
        ]
      : [],
  );
  const proposal = validateMemorySource(verifiedProposal, messages);
  if (
    proposal.inquiryId &&
    !(await tx.portfolioInquiry.findFirst({
      where: {
        clinicId: scope.clinicId,
        contactId: scope.contactId,
        id: proposal.inquiryId,
        status: { in: ['NEW', 'FOLLOW_UP'] },
      },
      select: { id: true },
    }))
  )
    throw new Error('MEMORY_OBJECTIVE_NOT_ACTIVE');
  const existing = await tx.customerMemoryFact.findFirst({
    where: {
      clinicId: scope.clinicId,
      contactId: scope.contactId,
      idempotencyKey: proposal.idempotencyKey,
    },
  });
  if (existing) return existing;
  const active = await tx.customerMemoryFact.findMany({
    where: {
      clinicId: scope.clinicId,
      contactId: scope.contactId,
      inquiryId: proposal.inquiryId,
      field: proposal.field,
      status: { in: ['ACTIVE', 'CONFLICT'] },
      memoryEpoch: observed.memoryEpoch,
    },
  });
  // Never treat a contradictory quote as permission to overwrite a fact.
  // Explicit correction must use a separately verified mutation handler.
  const same = active.find((fact) => {
    const value = fact.value;
    return (
      value !== null &&
      typeof value === 'object' &&
      !Array.isArray(value) &&
      value.kind === proposal.value.kind &&
      value.text === proposal.value.text
    );
  });
  if (mutation.kind === 'ASSERTION' && same) return same;
  if (
    mutation.kind === 'EXPLICIT_CORRECTION' &&
    !active.some((fact) => fact.id === mutation.priorFactId)
  )
    throw new Error('MEMORY_CORRECTION_TARGET_STALE');
  // Insert the new revision as a conflict first to respect the partial
  // unique ACTIVE singleton index until supersession is atomically committed.
  const status =
    mutation.kind === 'EXPLICIT_CORRECTION' ||
    (active.length && proposal.field !== 'requirement')
      ? 'CONFLICT'
      : 'ACTIVE';
  const revision = observed.memoryRevision + 1;
  const fact = await tx.customerMemoryFact.create({
    data: {
      ...scope,
      sourceTurnId: lease.turnId,
      inquiryId: proposal.inquiryId,
      field: proposal.field,
      value: proposal.value,
      provenance: 'CUSTOMER_STATED',
      sourceSpans: [
        {
          messageId: proposal.messageId,
          startUtf16: proposal.startUtf16,
          endUtf16: proposal.endUtf16,
        },
      ],
      observedAt: proposal.observedAt,
      status,
      revision,
      memoryEpoch: observed.memoryEpoch,
      idempotencyKey: proposal.idempotencyKey,
    },
  });
  let result = fact;
  if (mutation.kind === 'EXPLICIT_CORRECTION') {
    const targets =
      proposal.field === 'requirement'
        ? active.filter((item) => item.id === mutation.priorFactId)
        : active;
    const superseded = await tx.customerMemoryFact.updateMany({
      where: {
        clinicId: scope.clinicId,
        contactId: scope.contactId,
        id: { in: targets.map(({ id }) => id) },
        status: { in: ['ACTIVE', 'CONFLICT'] },
        memoryEpoch: observed.memoryEpoch,
      },
      data: { status: 'SUPERSEDED', supersededById: fact.id },
    });
    if (superseded.count !== targets.length)
      throw new Error('MEMORY_CORRECTION_TARGET_STALE');
    result = await tx.customerMemoryFact.update({
      where: { id: fact.id },
      data: { status: 'ACTIVE' },
    });
  }
  const updated = await tx.patient.updateMany({
    where: {
      clinicId: scope.clinicId,
      id: scope.contactId,
      deletedAt: null,
      memoryEpoch: observed.memoryEpoch,
      memoryRevision: observed.memoryRevision,
    },
    data: { memoryRevision: { increment: 1 } },
  });
  if (updated.count !== 1) throw new Error('MEMORY_REVISION_CHANGED');
  // A lease that expires during storage cannot commit stale work.
  await assertCurrentLease(tx, scope, lease);
  return result;
}

/**
 * Pilot-only contact-wide retraction, not a complete legal erasure workflow.
 * The authenticated owner/subject authorization must occur before calling.
 * No live handler calls this. Existing chat, V1 context, caches, provider
 * records and committed sends require separate migration/erasure handling.
 */
export async function retractStagedContactMemory(
  db: PrismaClient,
  clinicId: string,
  contactId: string,
  actorKind: 'OWNER' | 'CUSTOMER',
) {
  if (!['OWNER', 'CUSTOMER'].includes(actorKind))
    throw new Error('MEMORY_ACTOR_INVALID');
  return withTenantTransaction(db, clinicId, async (tx) => {
    await tx.$queryRaw`SELECT id FROM clinics WHERE id = ${clinicId}::uuid FOR UPDATE`;
    await tx.$queryRaw`SELECT id FROM patients WHERE clinic_id = ${clinicId}::uuid AND id = ${contactId}::uuid FOR UPDATE`;
    const contact = await tx.patient.findFirstOrThrow({
      where: { clinicId, id: contactId, deletedAt: null },
      select: { memoryEpoch: true, memoryRevision: true },
    });
    const [clock] = await tx.$queryRaw<
      { now: Date }[]
    >`SELECT clock_timestamp() AS now`;
    if (!clock) throw new Error('MEMORY_CLOCK_UNAVAILABLE');
    const epoch = contact.memoryEpoch + 1;
    await tx.patient.update({
      where: { clinicId_id: { clinicId, id: contactId } },
      data: { memoryEpoch: epoch, memoryRevision: { increment: 1 } },
    });
    await tx.customerMemoryTombstone.create({
      data: {
        clinicId,
        contactId,
        sourceWatermark: clock.now,
        memoryEpoch: epoch,
        actorKind,
      },
    });
    await tx.customerMemoryFact.updateMany({
      where: { clinicId, contactId },
      data: {
        status: 'RETRACTED',
        value: Prisma.DbNull,
        sourceSpans: [],
        supersededById: null,
      },
    });
    await tx.responseObligation.updateMany({
      where: {
        clinicId,
        contactId,
        resolutionEvidence: { not: Prisma.DbNull },
      },
      data: { resolutionEvidence: { retracted: true } },
    });
    await tx.conversationTurn.updateMany({
      where: { clinicId, contactId },
      data: {
        frozenReplyPlan: Prisma.DbNull,
        segments: Prisma.DbNull,
        observedRevisions: Prisma.DbNull,
      },
    });
    await tx.conversationTurn.updateMany({
      where: { clinicId, contactId, status: { in: ['PENDING', 'CLAIMED'] } },
      data: {
        status: 'SUPERSEDED',
        terminalReason: 'MEMORY_RETRACTION',
        leaseOwner: null,
        leaseClaimedAt: null,
        leaseExpiresAt: null,
      },
    });
    return {
      epoch,
      sourceWatermark: clock.now,
      scope: 'P1_STAGED_MEMORY_ONLY' as const,
    };
  });
}
