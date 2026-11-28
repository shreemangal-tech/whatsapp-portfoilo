import { z } from 'zod';
import type { PrismaClient } from '@clinic/database';
import { withTenantTransaction } from '../../database/tenant-transaction-context.js';
import {
  actionJournalSchema,
  actionJournalDigest,
} from './turn-action-journal.js';
import { analysisSchema, type ResponseAnalysis } from './analysis-contract.js';
import { ContextBuilder } from './context-builder.js';
import {
  bookingActionResultSchema,
  validateBookingActionResults,
} from './turn-booking-actions.js';
import {
  memoryActionResultSchema,
  validateMemoryActionResults,
} from './turn-memory-objective-actions.js';
import { areTurnRevisionsEqual } from './turn-foundation.js';
import type { TurnScope } from './turn-scope.js';
import type { TurnLease } from './durable-turn-store.js';
import type { ReadyTurnContext } from './turn-model-context.js';

const storedSchema = z.object({
  actionJournal: actionJournalSchema,
  actionResults: z.array(bookingActionResultSchema).optional().default([]),
  memoryActionResults: z.array(memoryActionResultSchema).optional().default([]),
});

/** Read-only recovery evidence. This never restores a mutation authorization
 * receipt or invokes an executor. Stale/legacy/incomplete bindings fail closed.
 */
export async function loadTurnActionRecovery(
  db: PrismaClient,
  scope: TurnScope,
  lease: TurnLease,
  expected: ReadyTurnContext,
) {
  return withTenantTransaction(db, scope.clinicId, async (tx) => {
    const current = await new ContextBuilder(db).buildInTransaction(
      tx,
      scope,
      lease,
    );
    if (
      current.status !== 'READY' ||
      current.runtimePin?.engineVersion !== 2 ||
      current.runtimePin.phase !== 'ACTIVE' ||
      !areTurnRevisionsEqual(expected.revisions, current.revisions)
    )
      return null;
    const turn = await tx.conversationTurn.findFirstOrThrow({
      where: { ...scope, id: lease.turnId },
      select: { segments: true },
    });
    const parsed = storedSchema.safeParse(turn.segments);
    if (!parsed.success) return null;
    const {
      actionJournal: journal,
      actionResults,
      memoryActionResults,
    } = parsed.data;
    const binding = {
      clinicId: scope.clinicId,
      contactId: scope.contactId,
      conversationId: scope.conversationId,
      turnId: lease.turnId,
    };
    if (
      actionJournalDigest(journal.scope) !== actionJournalDigest(binding) ||
      journal.sourceDigest !== actionJournalDigest(current.inbound)
    )
      return null;
    const sourceSpans = current.inbound.map(
      ({ id, messageId, startUtf16, endUtf16 }) => ({
        id,
        messageId,
        startUtf16,
        endUtf16,
      }),
    );
    if (
      actionJournalDigest(journal.sourceSpans) !==
      actionJournalDigest(sourceSpans)
    )
      return null;
    const knownSpans = new Set([
      ...current.inbound.map(({ id }) => id),
      ...current.obligations.map(({ sourceSpanId }) => sourceSpanId),
    ]);
    const capabilities = new Set<string>(
      analysisSchema.shape.segments.element.shape.action.options.map(
        (option) => option.shape.capability.value,
      ),
    );
    const ids = new Set<string>();
    const analysis: ResponseAnalysis = {
      accepted: [],
      unresolvedSpanIds: journal.unresolvedSpanIds,
    };
    for (const segment of journal.accepted) {
      if (
        ids.has(segment.id) ||
        !segment.spanIds.length ||
        segment.spanIds.some((id) => !knownSpans.has(id)) ||
        !capabilities.has(segment.capability) ||
        !analysisSchema.shape.segments.element.shape.kind.safeParse(
          segment.kind,
        ).success
      )
        return null;
      ids.add(segment.id);
      analysis.accepted.push({
        id: segment.id,
        spanIds: segment.spanIds,
        kind: segment.kind,
        evidenceRefs: segment.evidenceRefs,
        action: { capability: segment.capability },
      });
    }
    if (journal.unresolvedSpanIds.some((id) => !knownSpans.has(id)))
      return null;
    for (const [stage, results] of [
      ['booking', actionResults],
      ['memory', memoryActionResults],
    ] as const) {
      const recorded = journal.stages[stage];
      if (!recorded) {
        if (results.length) return null;
        continue;
      }
      if (
        recorded.memoryEpoch !== current.revisions.memoryEpoch ||
        recorded.resultEvidenceIds.length !== results.length ||
        new Set(recorded.resultEvidenceIds).size !== results.length
      )
        return null;
      for (const result of results) {
        const segment = journal.accepted.find(
          ({ id }) => id === result.segmentId,
        );
        if (!segment) return null;
        if (
          result.turnId !== lease.turnId ||
          segment.capability !== result.capability ||
          !recorded.resultEvidenceIds.includes(result.evidenceId)
        )
          return null;
      }
    }
    if (!actionResults.length && !memoryActionResults.length) return null;
    if (
      !(await validateBookingActionResults(
        tx,
        scope.clinicId,
        lease.turnId,
        actionResults,
      )) ||
      !(await validateMemoryActionResults(
        tx,
        scope.clinicId,
        lease.turnId,
        memoryActionResults,
      ))
    )
      return null;
    return { analysis, actionResults, memoryActionResults };
  });
}
