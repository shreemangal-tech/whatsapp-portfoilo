import type { Prisma } from '@clinic/database';
import { planPortfolioReminders } from './portfolio-reminder-policy.js';

interface Meeting {
  id: string;
  clinicId: string;
  status: string;
  startsAt: Date;
  updatedAt: Date;
}

/** Persist the work in the *same transaction* that changes the booking. */
export async function recordPortfolioMeetingTransition(
  tx: Prisma.TransactionClient,
  meeting: Meeting,
  options: {
    customerAlreadyNotified?: boolean;
    suppressCancellationNotice?: boolean;
  } = {},
): Promise<void> {
  if (meeting.status === 'CONFIRMED') {
    // A customer confirmation is durable unless the verified caller has
    // explicitly established an equivalent delivery. Portfolio WhatsApp now
    // uses approved Meta utility templates rather than a canned bot notice.
    if (!options.customerAlreadyNotified) {
      await tx.portfolioMeetingNotice.create({
        data: {
          clinicId: meeting.clinicId,
          meetingId: meeting.id,
          kind: 'CONFIRMED',
          scheduledFor: new Date(),
          nextAttemptAt: new Date(),
        },
      });
    }
    for (const reminder of planPortfolioReminders(meeting, new Date())) {
      await tx.portfolioMeetingNotice.create({
        data: {
          clinicId: meeting.clinicId,
          meetingId: meeting.id,
          kind: reminder.kind,
          scheduledFor: reminder.scheduledFor,
          nextAttemptAt: reminder.scheduledFor,
        },
      });
    }
    return;
  }
  if (meeting.status !== 'REJECTED' && meeting.status !== 'CANCELLED') return;

  // A decision invalidates unsent reminders and unsent confirmation notices.
  // Messages already claimed by Meta cannot be recalled retroactively.
  await tx.portfolioMeetingNotice.updateMany({
    where: {
      clinicId: meeting.clinicId,
      meetingId: meeting.id,
      status: { in: ['PENDING', 'MANUAL_REQUIRED', 'FAILED'] },
      kind: { in: ['CONFIRMED', 'DAY_BEFORE', 'HOUR_BEFORE'] },
    },
    data: { status: 'CANCELLED' },
  });
  // A message staged in PostgreSQL but not claimed by the outbound worker can
  // still be suppressed. Never change a message already in flight or sent.
  const staged = await tx.portfolioMeetingNotice.findMany({
    where: {
      clinicId: meeting.clinicId,
      meetingId: meeting.id,
      status: 'QUEUED',
      messageId: { not: null },
      kind: { in: ['CONFIRMED', 'DAY_BEFORE', 'HOUR_BEFORE'] },
    },
  });
  for (const notice of staged) {
    if (!notice.messageId) continue;
    const stopped = await tx.message.updateMany({
      where: {
        clinicId: meeting.clinicId,
        id: notice.messageId,
        status: 'QUEUED',
        outboundSendState: 'NOT_STARTED',
      },
      data: { status: 'FAILED', failureCode: 'BUSINESS_MEETING_CHANGED' },
    });
    if (stopped.count) {
      await tx.portfolioMeetingNotice.update({
        where: { id: notice.id },
        data: { status: 'CANCELLED' },
      });
    }
  }
  if (options.suppressCancellationNotice || options.customerAlreadyNotified)
    return;
  await tx.portfolioMeetingNotice.create({
    data: {
      clinicId: meeting.clinicId,
      meetingId: meeting.id,
      kind: meeting.status,
      scheduledFor: new Date(),
      nextAttemptAt: new Date(),
    },
  });
}
