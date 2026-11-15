/** Phase 7 independent reminder planning rules; delivery stays with the existing WhatsApp outbound worker. */
export interface PortfolioReminderMeeting {
  status: string;
  startsAt: Date;
  updatedAt: Date;
}
export interface PortfolioReminderPlan {
  scheduledFor: Date;
  kind: 'DAY_BEFORE' | 'HOUR_BEFORE';
}
const DAY = 86_400_000;
const HOUR = 3_600_000;

/**
 * Only confirmed future meetings qualify.
 * Workers must re-read status immediately before dispatch and use a durable
 * (tenant, meeting, reminder-kind) idempotency key to prevent duplicate sends.
 */
export function planPortfolioReminders(
  meeting: PortfolioReminderMeeting,
  now: Date,
): PortfolioReminderPlan[] {
  if (
    meeting.status !== 'CONFIRMED' ||
    !Number.isFinite(meeting.startsAt.getTime()) ||
    meeting.startsAt.getTime() <= now.getTime()
  )
    return [];
  const offsets: readonly [PortfolioReminderPlan['kind'], number][] = [
    ['DAY_BEFORE', DAY],
    ['HOUR_BEFORE', HOUR],
  ];
  return offsets
    .map(([kind, offset]) => ({
      kind,
      scheduledFor: new Date(meeting.startsAt.getTime() - offset),
    }))
    .filter((item) => item.scheduledFor.getTime() > now.getTime());
}

export function isPortfolioReminder(kind: string): boolean {
  return kind === 'DAY_BEFORE' || kind === 'HOUR_BEFORE';
}

export function isPortfolioNoticeCurrent(
  kind: string,
  meeting: { status: string; startsAt: Date },
  now: Date,
  scheduledFor: Date,
): boolean {
  if (isPortfolioReminder(kind)) {
    const graceMs = kind === 'DAY_BEFORE' ? HOUR : 15 * 60_000;
    return (
      meeting.status === 'CONFIRMED' &&
      meeting.startsAt > now &&
      now.getTime() <= scheduledFor.getTime() + graceMs
    );
  }
  return (
    meeting.status === kind && (kind !== 'CONFIRMED' || meeting.startsAt > now)
  );
}
