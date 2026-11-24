/** Existing inquiry status is the only writable lifecycle. */
export interface ObjectiveCandidate {
  id: string;
  status: string;
  revision: number;
  updatedAt: Date;
}
export type ObjectiveChoice =
  | { kind: 'EXPLICIT_EXISTING'; id: string; revision: number }
  | { kind: 'EXPLICIT_NEW' }
  | { kind: 'AMBIGUOUS' };
export type ObjectiveDecision =
  | { kind: 'LINK'; id: string }
  | { kind: 'CREATE' }
  | { kind: 'CLARIFY' }
  | { kind: 'STALE_OR_CLOSED' };

/**
 * A classifier cannot choose a case by phone or recency alone. An explicit
 * new project or existing case reference requires independent validation
 * by the caller. No business keywords or model-selected tenant here.
 */
export function decideObjective(
  candidates: readonly ObjectiveCandidate[],
  choice: ObjectiveChoice,
  sourceObservedAt: Date,
): ObjectiveDecision {
  if (!Number.isFinite(sourceObservedAt.getTime()))
    throw new Error('OBJECTIVE_SOURCE_TIME_INVALID');
  const ids = new Set(candidates.map(({ id }) => id));
  if (ids.size !== candidates.length)
    throw new Error('OBJECTIVE_DUPLICATE_CANDIDATE');
  if (choice.kind === 'AMBIGUOUS') return { kind: 'CLARIFY' };
  if (choice.kind === 'EXPLICIT_NEW') {
    // A delayed analyzer must not create a replacement for a case the
    // owner closed after the source message was recorded.
    if (
      candidates.some(
        (candidate) =>
          !['NEW', 'FOLLOW_UP'].includes(candidate.status) &&
          candidate.updatedAt > sourceObservedAt,
      )
    )
      return { kind: 'STALE_OR_CLOSED' };
    return { kind: 'CREATE' };
  }
  const target = candidates.find(({ id }) => id === choice.id);
  if (
    !target ||
    !['NEW', 'FOLLOW_UP'].includes(target.status) ||
    target.revision !== choice.revision ||
    target.updatedAt > sourceObservedAt
  )
    return { kind: 'STALE_OR_CLOSED' };
  return { kind: 'LINK', id: target.id };
}
