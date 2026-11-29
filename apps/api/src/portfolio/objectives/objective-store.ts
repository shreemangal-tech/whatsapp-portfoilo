import type { Prisma, PrismaClient } from '@clinic/database';
import { z } from 'zod';

import { withTenantTransaction } from '../../database/tenant-transaction-context.js';
import {
  assertCurrentLease,
  type TurnLease,
} from '../turns/durable-turn-store.js';
import { buildTurnSpans } from '../turns/turn-foundation.js';
import { lockTurnLane, type TurnScope } from '../turns/turn-scope.js';
import { decideObjective } from './objective-policy.js';
import {
  isSourceAfterErasure,
  loadSourceArrivals,
} from '../turns/source-chronology.js';

const selectionSchema = z.discriminatedUnion('kind', [
  z.strictObject({
    kind: z.literal('EXPLICIT_EXISTING'),
    id: z.uuid(),
    revision: z.number().int().nonnegative(),
  }),
  z.strictObject({ kind: z.literal('EXPLICIT_NEW') }),
  z.strictObject({ kind: z.literal('AMBIGUOUS') }),
]);
const observationSchema = z.strictObject({
  automationRevision: z.number().int().nonnegative(),
  memoryEpoch: z.number().int().nonnegative(),
  memoryRevision: z.number().int().nonnegative(),
  sourceSpanId: z.string().regex(/^[a-f0-9]{64}$/),
  subject: z.string().trim().min(1).max(300).optional(),
  choice: selectionSchema,
  // Compare the complete scoped case set, including closed cases.
  cases: z.array(
    z.strictObject({
      id: z.uuid(),
      revision: z.number().int().nonnegative(),
      updatedAt: z.iso.datetime(),
    }),
  ),
});

export class ObjectiveStore {
  constructor(private readonly db: PrismaClient) {}

  async apply(rawScope: TurnScope, lease: TurnLease, rawObservation: unknown) {
    return withTenantTransaction(this.db, rawScope.clinicId, (tx) =>
      this.applyInTransaction(tx, rawScope, lease, rawObservation),
    );
  }

  async applyInTransaction(
    tx: Prisma.TransactionClient,
    rawScope: TurnScope,
    lease: TurnLease,
    rawObservation: unknown,
  ) {
    const observation = observationSchema.parse(rawObservation);
    const { scope, lane } = await lockTurnLane(tx, rawScope);
    await assertCurrentLease(tx, scope, lease);
    if (
      lane.automationRevision !== observation.automationRevision ||
      lane.patient.memoryEpoch !== observation.memoryEpoch ||
      lane.patient.memoryRevision !== observation.memoryRevision
    )
      throw new Error('OBJECTIVE_CONTEXT_STALE');
    const tombstones = await tx.customerMemoryTombstone.findMany({
      where: { clinicId: scope.clinicId, contactId: scope.contactId },
      select: { field: true, sourceWatermark: true },
    });
    if (tombstones.some((row) => row.field === null)) {
      throw new Error('OBJECTIVE_MEMORY_REDACTION_REQUIRED');
    }

    const turn = await tx.conversationTurn.findFirstOrThrow({
      where: { ...scope, id: lease.turnId },
      select: {
        inputs: {
          orderBy: { position: 'asc' },
          select: {
            message: {
              select: {
                id: true,
                textBody: true,
                messageType: true,
                createdAt: true,
                providerMessageId: true,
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
    const span = buildTurnSpans(messages).find(
      ({ id }) => id === observation.sourceSpanId,
    );
    const source = messages.find(({ id }) => id === span?.messageId);
    if (!span || !source || !span.rawText.trim())
      throw new Error('OBJECTIVE_SOURCE_INVALID');
    const sourceMessage = turn.inputs.find(
      ({ message }) => message.id === source.id,
    )?.message;
    if (!sourceMessage) throw new Error('OBJECTIVE_SOURCE_INVALID');
    const arrivals = tombstones.length
      ? await loadSourceArrivals(tx, scope.clinicId, [sourceMessage])
      : new Map<string, Date>();
    if (
      tombstones.some(
        (row) =>
          !isSourceAfterErasure(sourceMessage, row.sourceWatermark, arrivals),
      )
    )
      throw new Error('OBJECTIVE_MEMORY_REDACTION_REQUIRED');

    const prior = await tx.portfolioObjectiveEvidence.findFirst({
      where: { ...scope, sourceTurnId: lease.turnId, sourceSpanId: span.id },
      select: { inquiryId: true },
    });
    if (prior) {
      if (
        observation.choice.kind === 'AMBIGUOUS' ||
        (observation.choice.kind === 'EXPLICIT_EXISTING' &&
          observation.choice.id !== prior.inquiryId)
      )
        throw new Error('OBJECTIVE_SOURCE_ALREADY_ASSIGNED');
      return { kind: 'REPLAY' as const, inquiryId: prior.inquiryId };
    }

    const cases = await tx.portfolioInquiry.findMany({
      where: { clinicId: scope.clinicId, contactId: scope.contactId },
      select: {
        id: true,
        status: true,
        revision: true,
        updatedAt: true,
        lastMessageAt: true,
      },
      orderBy: { id: 'asc' },
    });
    const observed = new Map(observation.cases.map((item) => [item.id, item]));
    if (
      observed.size !== observation.cases.length ||
      observed.size !== cases.length ||
      cases.some((item) => {
        const previous = observed.get(item.id);
        return (
          previous?.revision !== item.revision ||
          previous.updatedAt !== item.updatedAt.toISOString()
        );
      })
    )
      throw new Error('OBJECTIVE_CASE_SET_STALE');
    const decision = decideObjective(
      cases,
      observation.choice,
      source.observedAt,
    );
    if (decision.kind === 'CLARIFY' || decision.kind === 'STALE_OR_CLOSED')
      return decision;

    let inquiryId: string;
    if (decision.kind === 'CREATE') {
      const patient = await tx.patient.findFirstOrThrow({
        where: {
          clinicId: scope.clinicId,
          id: scope.contactId,
          deletedAt: null,
        },
        select: { whatsappE164: true },
      });
      // Do not invent a name or title. The evidence is the original text;
      // the current legacy subject length is preserved.
      const subject = observation.subject?.trim() ?? span.rawText.trim();
      if (subject.length > 500)
        throw new Error('OBJECTIVE_TITLE_REQUIRES_REVIEW');
      const created = await tx.portfolioInquiry.create({
        data: {
          clinicId: scope.clinicId,
          contactId: scope.contactId,
          conversationId: scope.conversationId,
          customerPhone: patient.whatsappE164,
          sourceKind: 'AI',
          subject,
          status: 'NEW',
          lastMessageAt: source.observedAt,
        },
        select: { id: true },
      });
      inquiryId = created.id;
    } else {
      const target = cases.find(({ id }) => id === decision.id);
      if (!target) throw new Error('OBJECTIVE_CASE_SET_STALE');
      const result = await tx.portfolioInquiry.updateMany({
        where: {
          clinicId: scope.clinicId,
          contactId: scope.contactId,
          id: target.id,
          status: { in: ['NEW', 'FOLLOW_UP'] },
          revision: target.revision,
          updatedAt: target.updatedAt,
        },
        data: {
          revision: { increment: 1 },
          lastMessageAt:
            target.lastMessageAt && target.lastMessageAt > source.observedAt
              ? target.lastMessageAt
              : source.observedAt,
        },
      });
      if (result.count !== 1) throw new Error('OBJECTIVE_CASE_SET_STALE');
      inquiryId = target.id;
    }
    await tx.portfolioObjectiveEvidence.create({
      data: {
        ...scope,
        inquiryId,
        sourceTurnId: lease.turnId,
        sourceMessageId: span.messageId,
        sourceSpanId: span.id,
        startUtf16: span.startUtf16,
        endUtf16: span.endUtf16,
        observedAt: source.observedAt,
      },
    });
    await assertCurrentLease(tx, scope, lease);
    return { kind: decision.kind, inquiryId };
  }
}
