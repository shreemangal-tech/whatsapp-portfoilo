import { z } from 'zod';
import type { Analysis, validateAnalysis } from './analysis-contract.js';
import type { TurnScope } from './turn-scope.js';
import type { TurnLease } from './durable-turn-store.js';
import { redactConversationContacts } from '../portfolio-context-privacy.js';

type ValidatedAnalysis = ReturnType<typeof validateAnalysis>;
type Segment = Analysis['segments'][number];

// Process-local receipt for the exact validated, reviewed plan. Never supplied
// by a provider or persisted as a replayable authorization token.
const authorizedPlans = new WeakMap<ValidatedAnalysis, string>();

function receiptKey(
  analysis: ValidatedAnalysis,
  scope: TurnScope,
  lease: TurnLease,
): string {
  return JSON.stringify([
    scope.clinicId,
    scope.contactId,
    scope.conversationId,
    lease.turnId,
    lease.workerId,
    lease.fence.toString(),
    analysis,
  ]);
}

export const actionAuthorizationSchema = z.strictObject({
  decisions: z.array(
    z.strictObject({
      segmentId: z.string().min(1).max(256),
      authorized: z.boolean(),
    }),
  ),
});

export function requiresActionAuthorization(segment: Segment): boolean {
  return !['NO_ACTION', 'READ_AVAILABILITY'].includes(
    segment.action.capability,
  );
}

/** Structural intake fast path. The caller supplies a validated plan and the
 * current server-owned spans. Corrective/destructive actions always need
 * independent semantic authorization. */
export function canAuthorizeIntakeLocally(
  segment: Segment,
  currentSpans: ReadonlySet<string>,
): boolean {
  return (
    [
      'START_BOOKING',
      'RECORD_MEMORY',
      'CREATE_INQUIRY',
      'UPDATE_INQUIRY',
    ].includes(segment.action.capability) &&
    segment.spanIds.length > 0 &&
    segment.spanIds.every((id) => currentSpans.has(id)) &&
    safeActionProposal(segment)
  );
}

/** Model-generated quotes and subjects can contain identifiers. Do not send
 * a raw proposal that would reintroduce a redacted customer contact value.
 */
export function safeActionProposal(segment: Segment): boolean {
  // Only free text fields, not opaque reference IDs or dates.
  const input = segment.action.input;
  return [
    segment.topic,
    'quote' in input ? input.quote : undefined,
    'subject' in input ? input.subject : undefined,
  ].every(
    (value) =>
      typeof value !== 'string' || redactConversationContacts(value) === value,
  );
}

/**
 * The verifier may approve only exact proposals supplied by the server.
 * A missing/duplicate/unknown decision fails closed. Propagate rejection to
 * shared source groups and dependent memory actions to retain their obligations.
 */
export function applyActionAuthorization(
  analysis: ValidatedAnalysis,
  raw: unknown,
  scope: TurnScope,
  lease: TurnLease,
): ValidatedAnalysis {
  const mutations = analysis.accepted.filter(requiresActionAuthorization);
  if (!mutations.length) return analysis;
  const ids = new Set(mutations.map((segment) => segment.id));
  const verdict = actionAuthorizationSchema.safeParse(raw);
  const decisions = new Map<string, boolean>();
  let valid = verdict.success;
  if (verdict.success) {
    for (const decision of verdict.data.decisions) {
      if (!ids.has(decision.segmentId) || decisions.has(decision.segmentId)) {
        valid = false;
        break;
      }
      decisions.set(decision.segmentId, decision.authorized);
    }
    if (decisions.size !== ids.size) valid = false;
  }
  const rejected = new Set(
    mutations
      .filter(
        (segment) =>
          !valid || !decisions.get(segment.id) || !safeActionProposal(segment),
      )
      .map((segment) => segment.id),
  );
  const unresolved = new Set(analysis.unresolvedSpanIds);
  for (const segment of analysis.accepted) {
    if (rejected.has(segment.id)) {
      for (const span of segment.spanIds) unresolved.add(span);
    }
  }
  let changed = true;
  while (changed) {
    changed = false;
    for (const segment of analysis.accepted) {
      if (rejected.has(segment.id)) continue;
      const action = segment.action;
      if (
        segment.spanIds.some((span) => unresolved.has(span)) ||
        (action.capability === 'RECORD_MEMORY' &&
          action.input.objectiveSegmentRef !== undefined &&
          rejected.has(action.input.objectiveSegmentRef))
      ) {
        rejected.add(segment.id);
        for (const span of segment.spanIds) unresolved.add(span);
        changed = true;
      }
    }
  }
  const reviewed = {
    accepted: analysis.accepted.filter((segment) => !rejected.has(segment.id)),
    unresolvedSpanIds: [...unresolved],
  };
  authorizedPlans.set(reviewed, receiptKey(reviewed, scope, lease));
  return reviewed;
}

/** Internal executors must receive the exact reviewed plan, not a raw proposal. */
export function assertAuthorizedActionPlan(
  analysis: ValidatedAnalysis,
  scope: TurnScope,
  lease: TurnLease,
): void {
  if (
    analysis.accepted.some(requiresActionAuthorization) &&
    authorizedPlans.get(analysis) !== receiptKey(analysis, scope, lease)
  )
    throw new Error('TURN_ACTION_AUTHORIZATION_REQUIRED');
}

/** A completed mutation stage is never replayed with a newly generated plan.
 * The processor reconciles persisted results and keeps unfinished spans open.
 */
export function hasStoredActionResults(
  raw: unknown,
  stage?: 'actionResults' | 'memoryActionResults',
): boolean {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw))
    return false;
  const record = raw as Record<string, unknown>;
  const journal = record.actionJournal;
  const stages =
    journal &&
    typeof journal === 'object' &&
    !Array.isArray(journal) &&
    'stages' in journal
      ? journal.stages
      : null;
  if (stages && typeof stages === 'object' && !Array.isArray(stages)) {
    const committed =
      stage === 'actionResults'
        ? ['booking']
        : stage === 'memoryActionResults'
          ? ['memory']
          : ['booking', 'memory'];
    // Even a malformed/missing result array cannot erase the committed cursor.
    // The strict recovery loader must validate its actual results; never replan.
    if (committed.some((key) => Object.hasOwn(stages, key))) return true;
  }
  const keys = stage ? [stage] : ['actionResults', 'memoryActionResults'];
  return keys.some((key) => {
    if (!Object.hasOwn(record, key)) return false;
    const value = record[key];
    return !Array.isArray(value) || value.length > 0;
  });
}
