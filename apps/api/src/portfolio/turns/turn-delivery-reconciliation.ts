import type { Prisma } from '@clinic/database';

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
