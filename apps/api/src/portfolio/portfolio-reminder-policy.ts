/** Phase 7 independent reminder planning rules; delivery stays with the existing WhatsApp outbound worker. */
export type PortfolioReminderMeeting = {
  status: string;
  startsAt: Date;
  updatedAt: Date;
};
export type PortfolioReminderPlan = {
  scheduledFor: Date;
  kind: 'DAY_BEFORE' | 'HOUR_BEFORE';
};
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
  if (meeting.status !== 'CONFIRMED' ||
      !Number.isFinite(meeting.startsAt.getTime()) ||
      meeting.startsAt.getTime() <= now.getTime()) return [];
  const offsets: readonly [PortfolioReminderPlan['kind'], number][] = [
    ['DAY_BEFORE', DAY],
    ['HOUR_BEFORE', HOUR],
  ];
  return offsets
    .map(([kind, offset]) => ({ kind, scheduledFor: new Date(meeting.startsAt.getTime() - offset) }))
    .filter((item) => item.scheduledFor.getTime() > now.getTime());
}
