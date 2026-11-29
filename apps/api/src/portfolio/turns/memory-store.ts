import { Prisma, type PrismaClient } from '@clinic/database';

import { createConversationContext } from '../../automation/conversation-state.js';
import { withTenantTransaction } from '../../database/tenant-transaction-context.js';
import { assertCurrentLease, type TurnLease } from './durable-turn-store.js';
import { validateMemorySource } from './memory-policy.js';
import { lockTurnLane, type TurnScope } from './turn-scope.js';
import {
  isSourceAfterErasure,
  loadSourceArrivals,
} from './source-chronology.js';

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
  const tombstones = await tx.customerMemoryTombstone.findMany({
    where: { clinicId: scope.clinicId, contactId: scope.contactId },
    select: { field: true, inquiryId: true, sourceWatermark: true },
  });
  if (tombstones.some((row) => row.field === null)) {
    throw new Error('MEMORY_REDISCLOSURE_POLICY_REQUIRED');
  }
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
              providerMessageId: true,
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
  const [clock] = await tx.$queryRaw<
    { now: Date }[]
  >`SELECT clock_timestamp() AS now`;
  if (!clock) throw new Error('MEMORY_CLOCK_UNAVAILABLE');
  const sourceMessage = turn.inputs.find(
    ({ message }) => message.id === proposal.messageId,
  )?.message;
  if (!sourceMessage) throw new Error('MEMORY_SOURCE_INVALID');
  const matchingTombstones = tombstones.filter(
    (row) =>
      row.field === '*' ||
      (row.field === proposal.field &&
        (row.inquiryId === null || row.inquiryId === proposal.inquiryId)),
  );
  const arrivals = matchingTombstones.length
    ? await loadSourceArrivals(tx, scope.clinicId, [sourceMessage])
    : new Map<string, Date>();
  if (
    matchingTombstones.some(
      (row) =>
        !isSourceAfterErasure(sourceMessage, row.sourceWatermark, arrivals),
    )
  ) {
    throw new Error('MEMORY_REDISCLOSURE_POLICY_REQUIRED');
  }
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
  if (existing) {
    if (
      existing.memoryEpoch !== observed.memoryEpoch ||
      !['ACTIVE', 'CONFLICT'].includes(existing.status) ||
      (existing.validUntil && existing.validUntil <= clock.now)
    )
      throw new Error('MEMORY_SOURCE_REPLAY_STALE');
    return existing;
  }
  const stored = await tx.customerMemoryFact.findMany({
    where: {
      clinicId: scope.clinicId,
      contactId: scope.contactId,
      inquiryId: proposal.inquiryId,
      field: proposal.field,
      status: { in: ['ACTIVE', 'CONFLICT'] },
      memoryEpoch: observed.memoryEpoch,
    },
  });
  const expired = stored.filter(
    (fact) => fact.validUntil && fact.validUntil <= clock.now,
  );
  const active = stored.filter(
    (fact) => !fact.validUntil || fact.validUntil > clock.now,
  );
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
  if (mutation.kind === 'ASSERTION' && same) {
    return same;
  }
  // A newly processed historical source cannot renew an already expired
  // singleton. Only a new, independently verified post-expiry statement can.
  if (
    mutation.kind === 'ASSERTION' &&
    proposal.field !== 'requirement' &&
    expired.some(
      (fact) => fact.validUntil && proposal.observedAt <= fact.validUntil,
    )
  )
    throw new Error('MEMORY_SOURCE_REPLAY_STALE');
  if (
    mutation.kind === 'EXPLICIT_CORRECTION' &&
    !active.some((fact) => fact.id === mutation.priorFactId)
  )
    throw new Error('MEMORY_CORRECTION_TARGET_STALE');
  // Insert the new revision as a conflict first to respect the partial
  // unique ACTIVE singleton index until supersession is atomically committed.
  const status =
    mutation.kind === 'EXPLICIT_CORRECTION' ||
    (stored.length && proposal.field !== 'requirement')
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
  if (
    mutation.kind === 'EXPLICIT_CORRECTION' ||
    (expired.length && proposal.field !== 'requirement')
  ) {
    const targets =
      mutation.kind === 'EXPLICIT_CORRECTION'
        ? proposal.field === 'requirement'
          ? active.filter((item) => item.id === mutation.priorFactId)
          : stored
        : expired;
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
    if (mutation.kind === 'EXPLICIT_CORRECTION' || active.length === 0)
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
    data: {
      memoryRevision: { increment: 1 },
      ...(proposal.field === 'customerName'
        ? { name: result.status === 'ACTIVE' ? proposal.value.text : null }
        : {}),
    },
  });
  if (updated.count !== 1) throw new Error('MEMORY_REVISION_CHANGED');
  // A lease that expires during storage cannot commit stale work.
  await assertCurrentLease(tx, scope, lease);
  return result;
}

export interface EraseMemoryOptions {
  factId?: string;
  field?: string;
  inquiryId?: string | null;
  legacyFullRetraction?: boolean;
}

export async function eraseContactMemoryInTransaction(
  tx: Prisma.TransactionClient,
  clinicId: string,
  contactId: string,
  actorKind: 'OWNER' | 'CUSTOMER',
  options: EraseMemoryOptions = {},
) {
  if (!['OWNER', 'CUSTOMER'].includes(actorKind))
    throw new Error('MEMORY_ACTOR_INVALID');
  await tx.$queryRaw`SELECT id FROM clinics WHERE id = ${clinicId}::uuid FOR UPDATE`;
  await tx.$queryRaw`SELECT id FROM patients WHERE clinic_id = ${clinicId}::uuid AND id = ${contactId}::uuid FOR UPDATE`;
  const contact = await tx.patient.findFirstOrThrow({
    where: { clinicId, id: contactId, deletedAt: null },
    select: {
      memoryEpoch: true,
      memoryRevision: true,
      whatsappE164: true,
    },
  });
  const [clock] = await tx.$queryRaw<
    { now: Date }[]
  >`SELECT clock_timestamp() AS now`;
  if (!clock) throw new Error('MEMORY_CLOCK_UNAVAILABLE');
  const epoch = contact.memoryEpoch + 1;

  let targetFact: {
    id: string;
    field: string;
    inquiryId: string | null;
  } | null = null;
  if (options.factId) {
    targetFact = await tx.customerMemoryFact.findFirst({
      where: {
        clinicId,
        contactId,
        id: options.factId,
        memoryEpoch: contact.memoryEpoch,
        status: { in: ['ACTIVE', 'CONFLICT'] },
      },
      select: { id: true, field: true, inquiryId: true },
    });
    if (!targetFact) throw new Error('MEMORY_ERASURE_TARGET_STALE');
    if (
      (options.field !== undefined && options.field !== targetFact.field) ||
      (options.inquiryId !== undefined &&
        options.inquiryId !== targetFact.inquiryId)
    )
      throw new Error('MEMORY_ERASURE_SCOPE_INVALID');
  }

  if (
    options.inquiryId &&
    (!options.field || options.field === '*') &&
    !targetFact
  )
    throw new Error('MEMORY_ERASURE_SCOPE_INVALID');
  const effectiveField = options.legacyFullRetraction
    ? null
    : (targetFact?.field ?? options.field ?? '*');
  const effectiveInquiryId = options.legacyFullRetraction
    ? null
    : targetFact
      ? targetFact.inquiryId
      : (options.inquiryId ?? null);
  if (
    effectiveInquiryId &&
    !(await tx.portfolioInquiry.findFirst({
      where: { clinicId, contactId, id: effectiveInquiryId },
      select: { id: true },
    }))
  )
    throw new Error('MEMORY_ERASURE_SCOPE_INVALID');
  const fullContactErase = effectiveField === null || effectiveField === '*';
  const clearsCustomerName =
    fullContactErase || effectiveField === 'customerName';

  await tx.patient.update({
    where: { clinicId_id: { clinicId, id: contactId } },
    data: {
      memoryEpoch: epoch,
      memoryRevision: { increment: 1 },
      ...(clearsCustomerName ? { name: null } : {}),
    },
  });

  await tx.customerMemoryTombstone.create({
    data: {
      clinicId,
      contactId,
      field: effectiveField,
      inquiryId: effectiveInquiryId,
      sourceWatermark: clock.now,
      memoryEpoch: epoch,
      actorKind,
    },
  });

  // Singleton values and their superseded versions share one semantic field.
  // For additive requirements, erase only the selected fact and its ancestors.
  let factFilter: Prisma.CustomerMemoryFactWhereInput;
  if (targetFact?.field === 'requirement') {
    const rows = await tx.customerMemoryFact.findMany({
      where: {
        clinicId,
        contactId,
        field: targetFact.field,
        inquiryId: targetFact.inquiryId,
      },
      select: { id: true, supersededById: true },
    });
    const ids = new Set([targetFact.id]);
    let changed = true;
    while (changed) {
      changed = false;
      for (const row of rows) {
        if (
          row.supersededById &&
          ids.has(row.supersededById) &&
          !ids.has(row.id)
        ) {
          ids.add(row.id);
          changed = true;
        }
      }
    }
    factFilter = { clinicId, contactId, id: { in: [...ids] } };
  } else if (effectiveField && effectiveField !== '*') {
    factFilter = {
      clinicId,
      contactId,
      field: effectiveField,
      ...(targetFact || effectiveInquiryId !== null
        ? { inquiryId: effectiveInquiryId }
        : {}),
    };
  } else {
    factFilter = { clinicId, contactId };
  }

  await tx.customerMemoryFact.updateMany({
    where: factFilter,
    data: {
      status: 'RETRACTED',
      value: Prisma.DbNull,
      sourceSpans: [],
      supersededById: null,
    },
  });

  if (!fullContactErase) {
    // Advance surviving unaffected facts so the bumped memoryEpoch fences
    // stale async writers without deleting unrelated remembered facts.
    await tx.customerMemoryFact.updateMany({
      where: {
        clinicId,
        contactId,
        status: { in: ['ACTIVE', 'CONFLICT'] },
      },
      data: { memoryEpoch: epoch },
    });
  }

  if (
    fullContactErase ||
    effectiveField === 'customerName' ||
    effectiveField === 'businessName' ||
    effectiveField === 'requirement' ||
    effectiveField === 'serviceInterest'
  ) {
    await tx.conversation.updateMany({
      where: { clinicId, patientId: contactId },
      data: {
        botContextJson: createConversationContext(clock.now),
        automationRevision: { increment: 1 },
      },
    });
  }

  const inquiryMatch: Prisma.PortfolioInquiryWhereInput = {
    clinicId,
    OR: [
      { contactId },
      ...(contact.whatsappE164
        ? [{ customerPhone: contact.whatsappE164 }]
        : []),
    ],
    ...(effectiveInquiryId ? { id: effectiveInquiryId } : {}),
  };
  if (fullContactErase) {
    await tx.portfolioInquiry.updateMany({
      where: inquiryMatch,
      data: {
        customerName: null,
        aiPurpose: null,
        aiSummary: null,
        aiNextAction: null,
        aiUrgency: null,
        aiConfidence: null,
        aiEvidenceMessageIds: Prisma.DbNull,
        aiAnalyzedAt: null,
        revision: { increment: 1 },
      },
    });
  } else if (clearsCustomerName) {
    await tx.portfolioInquiry.updateMany({
      where: inquiryMatch,
      data: {
        customerName: null,
        revision: { increment: 1 },
      },
    });
  }

  if (options.legacyFullRetraction) {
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
  }

  return {
    epoch,
    sourceWatermark: clock.now,
    field: effectiveField,
    inquiryId: effectiveInquiryId,
    clearedCustomerName: clearsCustomerName,
    scope: options.legacyFullRetraction
      ? ('P1_STAGED_MEMORY_ONLY' as const)
      : effectiveField === '*'
        ? ('CONTACT_ERASURE' as const)
        : ('FIELD_ERASURE' as const),
  };
}

export async function eraseContactMemory(
  db: PrismaClient,
  clinicId: string,
  contactId: string,
  actorKind: 'OWNER' | 'CUSTOMER',
  options: EraseMemoryOptions = {},
) {
  return withTenantTransaction(db, clinicId, (tx) =>
    eraseContactMemoryInTransaction(
      tx,
      clinicId,
      contactId,
      actorKind,
      options,
    ),
  );
}

/**
 * Pilot-only contact-wide retraction, preserving existing P1/P2 retraction
 * fence behavior alongside scoped erasure.
 */
export async function retractStagedContactMemory(
  db: PrismaClient,
  clinicId: string,
  contactId: string,
  actorKind: 'OWNER' | 'CUSTOMER',
) {
  return eraseContactMemory(db, clinicId, contactId, actorKind, {
    legacyFullRetraction: true,
  });
}
