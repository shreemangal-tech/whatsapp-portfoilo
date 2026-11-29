import type { Prisma } from '@clinic/database';
import { committedReplyPlanSchema } from './portfolio-frozen-reply.service.js';
import {
  bookingActionResultSchema,
  validateBookingActionResults,
} from './turn-booking-actions.js';

const ACTION_REPLY_COVERED = 'ACTION_REPLY_ACKNOWLEDGED';

/** Read committed relational provenance, never a model claim or payload marker alone. */
async function coveredMeetingNotices(
  tx: Prisma.TransactionClient,
  clinicId: string,
  messageId: string,
) {
  const link = await tx.portfolioTurnEnvelope.findUnique({
    where: { clinicId_messageId: { clinicId, messageId } },
    include: { turn: true, message: true },
  });
  if (link?.message.senderType !== 'BOT') return [];
  const plan = committedReplyPlanSchema.safeParse(link.turn.frozenReplyPlan);
  if (!plan.success || plan.data.turnId !== link.turnId) return [];
  if (!['COMMITTED', 'COMPLETED'].includes(link.turn.status)) return [];
  const segments = link.turn.segments;
  const storedActions = bookingActionResultSchema
    .array()
    .safeParse(
      segments && typeof segments === 'object' && !Array.isArray(segments)
        ? segments.actionResults
        : undefined,
    );
  if (!storedActions.success) return [];
  const envelopes = plan.data.envelopes.filter(
    (item) => item.messageId === messageId,
  );
  const envelope = envelopes[0];
  const payload = link.message.structuredPayloadJson;
  if (
    envelopes.length !== 1 ||
    envelope?.text !== link.message.textBody ||
    !payload ||
    typeof payload !== 'object' ||
    Array.isArray(payload) ||
    payload.type !== 'TEXT' ||
    payload.text !== envelope.text ||
    payload.portfolioTurnId !== link.turnId
  )
    return [];
  const patient = await tx.patient.findFirst({
    where: { clinicId, id: link.turn.contactId, deletedAt: null },
    select: { whatsappE164: true, memoryEpoch: true },
  });
  if (patient?.memoryEpoch !== plan.data.revisions.memoryEpoch) return [];
  const covered: { meetingId: string; kind: string }[] = [];
  for (const action of plan.data.actionResults ?? []) {
    const kind = action.status === 'RESCHEDULED' ? 'CONFIRMED' : action.status;
    if (
      !action.meetingId ||
      !['CONFIRMED', 'CANCELLED'].includes(kind) ||
      !envelope.evidenceIds.includes(action.evidenceId) ||
      !storedActions.data.some(
        (stored) => JSON.stringify(stored) === JSON.stringify(action),
      ) ||
      !(await validateBookingActionResults(tx, clinicId, link.turnId, [action]))
    )
      continue;
    const meeting = await tx.portfolioMeeting.findFirst({
      where: {
        clinicId,
        id: action.meetingId,
        customerPhone: patient.whatsappE164,
      },
      select: { id: true },
    });
    if (meeting) covered.push({ meetingId: meeting.id, kind });
  }
  return covered;
}

async function actionReplyState(
  tx: Prisma.TransactionClient,
  clinicId: string,
  meetingId: string,
  kind: string,
): Promise<'ACKNOWLEDGED' | 'PENDING' | null> {
  if (!['CONFIRMED', 'CANCELLED'].includes(kind)) return null;
  const links = await tx.portfolioTurnEnvelope.findMany({
    where: {
      clinicId,
      turn: {
        frozenReplyPlan: {
          path: ['actionResults'],
          array_contains: [{ meetingId }],
        },
      },
      message: {
        senderType: 'BOT',
        direction: 'OUTBOUND',
        status: { in: ['QUEUED', 'SENT', 'DELIVERED', 'READ'] },
      },
    },
    include: { message: true },
  });
  let pending = false;
  for (const link of links) {
    const covered = await coveredMeetingNotices(tx, clinicId, link.messageId);
    if (
      !covered.some(
        (item) => item.meetingId === meetingId && item.kind === kind,
      )
    )
      continue;
    if (
      link.message.providerMessageId &&
      ['SENT', 'DELIVERED', 'READ'].includes(link.message.status) &&
      link.message.outboundSendState === 'ACKNOWLEDGED'
    )
      return 'ACKNOWLEDGED';
    pending = true;
  }
  return pending ? 'PENDING' : null;
}

/** Serialize with notice staging/claiming. A pending/uncertain primary is not a failed send. */
export async function deferNoticeToActionReply(
  tx: Prisma.TransactionClient,
  clinicId: string,
  noticeId: string,
): Promise<boolean> {
  await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtextextended(${noticeId}, 0))::text`;
  const notice = await tx.portfolioMeetingNotice.findFirst({
    where: { clinicId, id: noticeId, status: { in: ['PENDING', 'QUEUED'] } },
  });
  if (!notice) return false;
  const state = await actionReplyState(
    tx,
    clinicId,
    notice.meetingId,
    notice.kind,
  );
  if (!state) return false;
  if (state === 'ACKNOWLEDGED') {
    // A utility already handed to the provider cannot be recalled or replayed.
    if (notice.messageId) {
      const cancelled = await tx.message.updateMany({
        where: {
          clinicId,
          id: notice.messageId,
          status: 'QUEUED',
          outboundSendState: 'NOT_STARTED',
          providerMessageId: null,
        },
        data: {
          status: 'FAILED',
          outboundSendState: 'REJECTED',
          failureCode: ACTION_REPLY_COVERED,
        },
      });
      if (!cancelled.count) return true;
    }
    await tx.portfolioMeetingNotice.update({
      where: { id: noticeId },
      data: { status: 'CANCELLED', lastError: ACTION_REPLY_COVERED },
    });
  } else {
    await tx.portfolioMeetingNotice.update({
      where: { id: noticeId },
      data: { nextAttemptAt: new Date(Date.now() + 60_000) },
    });
  }
  return true;
}

/** The natural reply must not race a utility that has already crossed the send boundary. */
export async function hasCompetingMeetingNotice(
  tx: Prisma.TransactionClient,
  clinicId: string,
  messageId: string,
): Promise<boolean> {
  for (const action of await coveredMeetingNotices(tx, clinicId, messageId)) {
    const notice = await tx.portfolioMeetingNotice.findUnique({
      where: { clinicId_meetingId_kind: { clinicId, ...action } },
    });
    if (!notice?.messageId) continue;
    await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtextextended(${notice.id}, 0))::text`;
    const utility = await tx.message.findFirst({
      where: { clinicId, id: notice.messageId },
    });
    if (
      utility &&
      utility.status !== 'FAILED' &&
      (utility.providerMessageId !== null ||
        ['SENDING', 'UNCERTAIN', 'ACKNOWLEDGED'].includes(
          utility.outboundSendState,
        ))
    )
      return true;
  }
  return false;
}

async function reconcileActionReplyNotices(
  tx: Prisma.TransactionClient,
  clinicId: string,
  messageId: string,
  status: string,
): Promise<void> {
  if (!['SENT', 'DELIVERED', 'READ', 'FAILED'].includes(status)) return;
  for (const action of await coveredMeetingNotices(tx, clinicId, messageId)) {
    if (status === 'FAILED') {
      await tx.portfolioMeetingNotice.createMany({
        data: [
          {
            clinicId,
            ...action,
            scheduledFor: new Date(),
            nextAttemptAt: new Date(),
          },
        ],
        skipDuplicates: true,
      });
    }
    const notice = await tx.portfolioMeetingNotice.findUnique({
      where: { clinicId_meetingId_kind: { clinicId, ...action } },
    });
    if (!notice) continue;
    if (status !== 'FAILED') {
      await deferNoticeToActionReply(tx, clinicId, notice.id);
    } else if (
      notice.status === 'CANCELLED' &&
      notice.lastError === ACTION_REPLY_COVERED
    ) {
      await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtextextended(${notice.id}, 0))::text`;
      if (await actionReplyState(tx, clinicId, action.meetingId, action.kind))
        continue;
      if (notice.messageId) {
        const reset = await tx.message.updateMany({
          where: {
            clinicId,
            id: notice.messageId,
            status: 'FAILED',
            outboundSendState: 'REJECTED',
            providerMessageId: null,
            failureCode: ACTION_REPLY_COVERED,
          },
          data: {
            status: 'QUEUED',
            outboundSendState: 'NOT_STARTED',
            failureCode: null,
          },
        });
        if (!reset.count) continue;
      }
      await tx.portfolioMeetingNotice.updateMany({
        where: {
          clinicId,
          id: notice.id,
          status: 'CANCELLED',
          lastError: ACTION_REPLY_COVERED,
        },
        data: {
          status: notice.messageId ? 'QUEUED' : 'PENDING',
          lastError: null,
          nextAttemptAt: new Date(),
        },
      });
    }
  }
}

/** Invoked inside the existing locked, monotonic receipt transaction. */
export async function reconcileTurnDelivery(
  tx: Prisma.TransactionClient,
  clinicId: string,
  messageId: string,
  status: string,
): Promise<void> {
  const envelope = await tx.portfolioTurnEnvelope.findUnique({
    where: { clinicId_messageId: { clinicId, messageId } },
    include: { obligations: { orderBy: { obligationId: 'asc' } } },
  });
  if (!envelope) return;
  await reconcileActionReplyNotices(tx, clinicId, messageId, status);
  for (const link of envelope.obligations) {
    await tx.$queryRaw`SELECT id FROM response_obligations WHERE clinic_id = ${clinicId}::uuid AND id = ${link.obligationId}::uuid FOR UPDATE`;
    const where = {
      clinicId,
      conversationId: envelope.conversationId,
      id: link.obligationId,
      state: {
        in: ['PLANNED', 'DISPATCHED', 'DELIVERY_FAILED_NEEDS_RECOVERY'],
      },
    };
    if (status === 'FAILED') {
      await tx.responseObligation.updateMany({
        where,
        data: {
          state: 'DELIVERY_FAILED_NEEDS_RECOVERY',
          resolutionEvidence: { kind: 'WHATSAPP_DELIVERY_FAILURE', messageId },
        },
      });
    } else if (status === 'SENT') {
      await tx.responseObligation.updateMany({
        where: { ...where, state: 'PLANNED' },
        data: { state: 'DISPATCHED' },
      });
    } else if (status === 'DELIVERED' || status === 'READ') {
      const links = await tx.portfolioObligationEnvelope.findMany({
        where: { clinicId, obligationId: link.obligationId },
        include: { envelope: { include: { message: true } } },
      });
      // A later verified recovery is a new complete reply attempt. Retain
      // failed attempt links for audit, but require all fragments of one
      // attempt rather than delivery of every historical failed envelope.
      const attempts = new Map<string, typeof links>();
      for (const item of links) {
        const attempt = attempts.get(item.envelope.turnId) ?? [];
        attempt.push(item);
        attempts.set(item.envelope.turnId, attempt);
      }
      const delivered = [...attempts.values()].find((attempt) =>
        attempt.every((item) =>
          ['DELIVERED', 'READ'].includes(item.envelope.message.status),
        ),
      );
      if (delivered) {
        await tx.responseObligation.updateMany({
          where,
          data: {
            state: 'RESOLVED',
            resolutionEvidence: {
              kind: 'WHATSAPP_DELIVERY',
              messageIds: delivered.map((item) => item.messageId),
              providerMessageIds: delivered.map(
                (item) => item.envelope.message.providerMessageId,
              ),
            },
          },
        });
      }
    }
  }
  if (status !== 'DELIVERED' && status !== 'READ') return;
  const sources = await tx.responseObligation.findMany({
    where: {
      clinicId,
      id: { in: envelope.obligations.map((item) => item.obligationId) },
    },
    select: { sourceTurnId: true },
  });
  await completeResolvedTurns(
    tx,
    clinicId,
    envelope.conversationId,
    [envelope.turnId, ...sources.map((item) => item.sourceTurnId)],
    'DELIVERY_CONFIRMED',
  );
}

/** Caller serializes obligation mutations; completion never authorizes a send. */
export async function completeResolvedTurns(
  tx: Prisma.TransactionClient,
  clinicId: string,
  conversationId: string,
  turnIds: readonly string[],
  terminalReason: 'DELIVERY_CONFIRMED' | 'OWNER_CONFIRMED_DELIVERED_REPLY',
): Promise<void> {
  for (const turnId of [...new Set(turnIds)].sort()) {
    const remaining = await tx.responseObligation.count({
      where: {
        clinicId,
        conversationId,
        sourceTurnId: turnId,
        state: { not: 'RESOLVED' },
      },
    });
    if (remaining === 0) {
      await tx.conversationTurn.updateMany({
        where: {
          clinicId,
          conversationId,
          id: turnId,
          status: { in: ['COMMITTED', 'DEFERRED'] },
        },
        data: { status: 'COMPLETED', terminalReason },
      });
    }
  }
}
