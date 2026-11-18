export type InboxFilter = 'all' | 'bot_active' | 'needs_staff';

export function earlierMessagesQuery(
  messages: readonly { createdAt: string; id: string }[],
  limit: number,
): string | null {
  const boundary = messages[0];
  if (boundary === undefined) return null;
  return new URLSearchParams({
    before: boundary.createdAt,
    beforeId: boundary.id,
    limit: String(limit),
  }).toString();
}

export function mergeEarlierMessages<T extends { id: string }>(
  current: readonly T[],
  earlier: readonly T[],
): T[] {
  const existingIds = new Set(current.map(({ id }) => id));
  return [...earlier.filter(({ id }) => !existingIds.has(id)), ...current];
}

export function buildInboxQuery(search: string, filter: InboxFilter): string {
  const params = new URLSearchParams();
  const trimmedSearch = search.trim();
  if (trimmedSearch !== '') params.set('search', trimmedSearch);
  if (filter === 'needs_staff') params.set('handoffOnly', 'true');
  if (filter === 'bot_active') params.set('mode', 'BOT');
  return params.toString();
}

export function nextInboxSelection(
  currentId: string,
  conversations: { id: string }[],
): string {
  if (currentId !== '') return currentId;
  return conversations[0]?.id ?? '';
}

export function needsStaffAttention(input: {
  handoffRequestedAt: string | null;
  mode: 'BOT' | 'HUMAN';
  takenOverAt: string | null;
}): boolean {
  return (
    input.mode === 'HUMAN' &&
    input.handoffRequestedAt !== null &&
    input.takenOverAt === null
  );
}

export function isHandoffOverdue(
  conversation: Parameters<typeof needsStaffAttention>[0] & {
    handoffDueAt?: string | null | undefined;
  },
  nowMs: number,
): boolean {
  return (
    needsStaffAttention(conversation) &&
    conversation.handoffDueAt != null &&
    Date.parse(conversation.handoffDueAt) <= nowMs
  );
}

export function handoffWaitLabel(
  requestedAt: string | null,
  nowMs: number,
): string | null {
  if (!requestedAt) return null;
  const timestamp = Date.parse(requestedAt);
  if (!Number.isFinite(timestamp)) return null;
  const minutes = Math.max(0, Math.floor((nowMs - timestamp) / 60_000));
  if (minutes === 0) return 'Awaiting owner less than a minute';
  const hours = Math.floor(minutes / 60);
  const days = Math.floor(hours / 24);
  if (days > 0)
    return `Awaiting owner ${String(days)} ${days === 1 ? 'day' : 'days'}`;
  if (hours > 0) return `Awaiting owner ${String(hours)} hr`;
  return `Awaiting owner ${String(minutes)} min`;
}

export function nextLiveRetryDelay(
  attempt: number,
  randomValue = Math.random(),
): number {
  const safeAttempt = Math.max(0, Math.min(attempt, 8));
  const base = Math.min(1_000 * 2 ** safeAttempt, 15_000);
  const clampedRandom = Math.max(0, Math.min(randomValue, 1));
  const jitter = Math.floor(base * 0.2 * clampedRandom);
  return base + jitter;
}

export function isNearThreadBottom(
  metrics: { clientHeight: number; scrollHeight: number; scrollTop: number },
  threshold = 96,
): boolean {
  return (
    metrics.scrollHeight - metrics.scrollTop - metrics.clientHeight <= threshold
  );
}

export function relativeConversationTime(
  value: string | null,
  nowMs = Date.now(),
): string {
  if (value === null) return '';
  const timestamp = new Date(value).getTime();
  if (!Number.isFinite(timestamp)) return '';
  const minutes = Math.max(0, Math.floor((nowMs - timestamp) / 60_000));
  if (minutes < 1) return 'now';
  if (minutes < 60) return `${String(minutes)}m`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${String(hours)}h`;
  const days = Math.floor(hours / 24);
  if (days < 7) return `${String(days)}d`;
  return new Intl.DateTimeFormat(undefined, {
    day: 'numeric',
    month: 'short',
  }).format(new Date(timestamp));
}

export function conversationStateLabel(input: {
  handoffRequestedAt: string | null;
  mode: 'BOT' | 'HUMAN';
  takenOverAt: string | null;
}): 'Bot active' | 'Needs staff' | 'Staff handling' {
  if (input.mode === 'BOT') return 'Bot active';
  return needsStaffAttention(input) ? 'Needs staff' : 'Staff handling';
}

export function humanizeTemplateName(name: string): string {
  const words = name
    .trim()
    .replaceAll('_', ' ')
    .replaceAll('-', ' ')
    .split(/\s+/)
    .filter(Boolean);
  if (words.length === 0) return 'Approved starting message';
  return words
    .map((word) => `${word.slice(0, 1).toUpperCase()}${word.slice(1)}`)
    .join(' ');
}
