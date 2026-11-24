export interface GroupCandidate {
  id: string;
  receivedAt: Date;
}
export interface GroupPolicy {
  quietMs: number;
  maxWaitMs: number;
  maxMessages: number;
}
export type GroupDecision =
  | { status: 'EMPTY' }
  | { status: 'WAIT'; readyAt: Date }
  | { status: 'READY'; messageIds: string[]; remainingMessageIds: string[] };

/**
 * Server arrival order; never uses message language or industry keywords.
 * A quiet gap, max wait or max group size closes the oldest group. Remaining
 * IDs stay eligible for the next turn instead of being silently truncated.
 */
export function selectReadyInputGroup(
  input: readonly GroupCandidate[],
  policy: GroupPolicy,
  now: Date,
): GroupDecision {
  if (
    !Number.isSafeInteger(policy.quietMs) ||
    policy.quietMs < 0 ||
    !Number.isSafeInteger(policy.maxWaitMs) ||
    policy.maxWaitMs < policy.quietMs ||
    !Number.isSafeInteger(policy.maxMessages) ||
    policy.maxMessages < 1 ||
    !Number.isFinite(now.getTime())
  )
    throw new Error('TURN_GROUP_POLICY_INVALID');
  const ordered = [...input].sort(
    (a, b) =>
      a.receivedAt.getTime() - b.receivedAt.getTime() ||
      (a.id < b.id ? -1 : a.id > b.id ? 1 : 0),
  );
  const seen = new Set<string>();
  for (const item of ordered) {
    if (
      !item.id ||
      seen.has(item.id) ||
      !Number.isFinite(item.receivedAt.getTime()) ||
      item.receivedAt > now
    )
      throw new Error('TURN_GROUP_INPUT_INVALID');
    seen.add(item.id);
  }
  const first = ordered[0];
  if (!first) return { status: 'EMPTY' };
  const selected = [first];
  for (const item of ordered.slice(1)) {
    const previous = selected[selected.length - 1] ?? first;
    if (
      selected.length >= policy.maxMessages ||
      item.receivedAt.getTime() - previous.receivedAt.getTime() >
        policy.quietMs ||
      item.receivedAt.getTime() - first.receivedAt.getTime() >= policy.maxWaitMs
    )
      break;
    selected.push(item);
  }
  const last = selected[selected.length - 1] ?? first;
  const readyAt = Math.min(
    last.receivedAt.getTime() + policy.quietMs,
    first.receivedAt.getTime() + policy.maxWaitMs,
  );
  if (
    selected.length === ordered.length &&
    selected.length < policy.maxMessages &&
    now.getTime() < readyAt
  )
    return { status: 'WAIT', readyAt: new Date(readyAt) };
  return {
    status: 'READY',
    messageIds: selected.map(({ id }) => id),
    remainingMessageIds: ordered.slice(selected.length).map(({ id }) => id),
  };
}
