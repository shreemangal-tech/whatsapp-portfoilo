import { z } from 'zod';
import type { DatabaseService } from '../../database/database.service.js';
import {
  collisionAvailabilityRequests,
  readAvailabilityRequests,
} from './turn-availability.js';
import { withTenantTransaction } from '../../database/tenant-transaction-context.js';
import {
  actionJournalSchema,
  actionJournalDigest,
  isPendingBookingPlan,
  pendingBookingSourceIsCurrent,
} from './turn-action-journal.js';
import {
  analysisSchema,
  validateAnalysis,
  type ResponseAnalysis,
} from './analysis-contract.js';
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
import {
  turnAnalysisReferences,
  type ReadyTurnContext,
} from './turn-model-context.js';

const storedSchema = z.object({
  actionJournal: actionJournalSchema,
  actionResults: z.array(bookingActionResultSchema).optional().default([]),
  memoryActionResults: z.array(memoryActionResultSchema).optional().default([]),
});

/** Reconstruct response evidence without restoring a mutation authorization
 * receipt or invoking a mutation executor. Only public calendar reads and their
 * turn snapshots may be refreshed. Stale/invalid bindings fail closed.
 */
export async function loadTurnActionRecovery(
  database: DatabaseService,
  scope: TurnScope,
  lease: TurnLease,
  expected: ReadyTurnContext,
) {
  const db = database.client;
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
    const bookingRequests = journal.bookingRequests;
    const bookIds = new Set<string>();
    for (const request of bookingRequests ?? []) {
      const segment = journal.accepted.find(
        ({ id }) => id === request.segmentId,
      );
      if (
        !segment ||
        bookIds.has(request.segmentId) ||
        segment.capability !== request.action.capability ||
        segment.proposalDigest !== actionJournalDigest(request.action)
      )
        return null;
      bookIds.add(request.segmentId);
    }
    const expectedBooking = journal.accepted.filter((segment) =>
      [
        'START_BOOKING',
        'CONFIRM_BOOKING',
        'CANCEL_BOOKING',
        'RESCHEDULE_BOOKING',
      ].includes(segment.capability),
    );
    if (bookingRequests && expectedBooking.length !== bookingRequests.length)
      return null;
    let pendingBooking: ReturnType<typeof validateAnalysis> | null = null;
    if (!journal.stages.booking && bookingRequests?.length) {
      if (!(await pendingBookingSourceIsCurrent(tx, scope, lease.turnId)))
        return null;
      const candidate = validateAnalysis(
        {
          segments: bookingRequests.map((request) => {
            const segment = journal.accepted.find(
              ({ id }) => id === request.segmentId,
            );
            return segment
              ? {
                  id: segment.id,
                  spanIds: segment.spanIds,
                  kind: segment.kind,
                  evidenceRefs: segment.evidenceRefs,
                  topic: 'Pending booking operation',
                  action: request.action,
                }
              : null;
          }),
        },
        turnAnalysisReferences(current),
      );
      if (isPendingBookingPlan(journal, candidate, current))
        pendingBooking = candidate;
    }
    const requests = journal.availabilityRequests ?? [];
    const readIds = new Set<string>();
    for (const request of requests) {
      const segment = journal.accepted.find(
        ({ id }) => id === request.segmentId,
      );
      if (!segment) return null;
      const action = {
        capability: 'READ_AVAILABILITY',
        input: {
          meetingTypeRef: request.meetingTypeId,
          date: request.date,
          ...(request.preferredTime !== undefined
            ? { preferredTime: request.preferredTime }
            : {}),
        },
      };
      if (
        readIds.has(request.segmentId) ||
        segment.capability !== 'READ_AVAILABILITY' ||
        segment.proposalDigest !== actionJournalDigest(action)
      )
        return null;
      readIds.add(request.segmentId);
    }
    // Never replay stored slot lists, including a formerly fresh read. Fetch
    // current public availability for the exact source-bound read arguments.
    const readResults = await readAvailabilityRequests(
      database,
      tx,
      scope,
      lease,
      current,
      pendingBooking
        ? []
        : [...requests, ...collisionAvailabilityRequests(actionResults)],
    );
    return {
      analysis,
      actionResults,
      memoryActionResults,
      readResults,
      pendingBooking,
    };
  });
}
