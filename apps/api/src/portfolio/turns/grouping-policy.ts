export interface GroupCandidate {
  id: string;
  receivedAt: Date;
  // Media is owner-handled; never let it suppress a neighboring text request.
  inputKind?: 'TEXT' | 'MEDIA';
}
export interface GroupPolicy {
  quietMs: number;
  maxWaitMs: number;
  maxMessages: number;
}
export function resolveTurnGroupPolicy(
  env: Readonly<Record<string, string | undefined>>,
): Readonly<GroupPolicy> {
  const readMs = (key: string, fallback: number): number => {
    const raw = env[key]?.trim();
    if (!raw) return fallback;
    const value = Number(raw);
    if (!Number.isSafeInteger(value) || value < 1)
      throw new Error('TURN_GROUP_POLICY_INVALID');
    return value;
  };
  const quietMs = readMs('PORTFOLIO_TURN_QUIET_MS', 3000);
  const maxWaitMs = readMs('PORTFOLIO_TURN_MAX_WAIT_MS', 10000);
  if (maxWaitMs < quietMs) throw new Error('TURN_GROUP_POLICY_INVALID');
  return { quietMs, maxWaitMs, maxMessages: 15 };
}

export const PORTFOLIO_TURN_GROUP_POLICY: Readonly<GroupPolicy> =
  resolveTurnGroupPolicy(process.env);

export type GroupDecision =
  | { status: 'EMPTY' }
  | { status: 'WAIT'; readyAt: Date }
  | { status: 'READY'; messageIds: string[]; remainingMessageIds: string[] };

export class TurnGroupInputError extends Error {
  readonly diagnostic: {
    reason: string;
    receivedAt: string | null;
    observedAt: string;
    aheadByMs: number | null;
  };
  constructor(
    reason:
      | 'INVALID_ID'
      | 'DUPLICATE_ID'
      | 'INVALID_RECEIVED_AT'
      | 'RECEIVED_AFTER_CLOCK',
    receivedAt: Date,
    now: Date,
  ) {
    super('TURN_GROUP_INPUT_INVALID');
    this.name = 'TurnGroupInputError';
    const validTime = Number.isFinite(receivedAt.getTime());
    // No source ID, customer text, provider payload or credential in diagnostics.
    this.diagnostic = {
      reason,
      receivedAt: validTime ? receivedAt.toISOString() : null,
      observedAt: now.toISOString(),
      aheadByMs: validTime ? receivedAt.getTime() - now.getTime() : null,
    };
  }
}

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
    if (!item.id)
      throw new TurnGroupInputError('INVALID_ID', item.receivedAt, now);
    if (seen.has(item.id))
      throw new TurnGroupInputError('DUPLICATE_ID', item.receivedAt, now);
    if (!Number.isFinite(item.receivedAt.getTime()))
      throw new TurnGroupInputError(
        'INVALID_RECEIVED_AT',
        item.receivedAt,
        now,
      );
    if (item.receivedAt > now)
      throw new TurnGroupInputError(
        'RECEIVED_AFTER_CLOCK',
        item.receivedAt,
        now,
      );
    seen.add(item.id);
  }
  const first = ordered[0];
  if (!first) return { status: 'EMPTY' };
  const selected = [first];
  for (const item of ordered.slice(1)) {
    const previous = selected[selected.length - 1] ?? first;
    if (
      (item.inputKind ?? 'TEXT') !== (first.inputKind ?? 'TEXT') ||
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
