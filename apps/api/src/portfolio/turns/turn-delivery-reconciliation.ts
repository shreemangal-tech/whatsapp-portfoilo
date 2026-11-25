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
    include: { obligations: true },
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
      if (
        links.length &&
        links.every((item) =>
          ['DELIVERED', 'READ'].includes(item.envelope.message.status),
        )
      ) {
        await tx.responseObligation.updateMany({
          where,
          data: {
            state: 'RESOLVED',
            resolutionEvidence: {
              kind: 'WHATSAPP_DELIVERY',
              messageIds: links.map((item) => item.messageId),
              providerMessageIds: links.map(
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
  for (const turnId of new Set([
    envelope.turnId,
    ...sources.map((item) => item.sourceTurnId),
  ])) {
    const remaining = await tx.responseObligation.count({
      where: {
        clinicId,
        conversationId: envelope.conversationId,
        sourceTurnId: turnId,
        state: { not: 'RESOLVED' },
      },
    });
    if (remaining === 0) {
      await tx.conversationTurn.updateMany({
        where: {
          clinicId,
          conversationId: envelope.conversationId,
          id: turnId,
          status: { in: ['COMMITTED', 'DEFERRED'] },
        },
        data: { status: 'COMPLETED', terminalReason: 'DELIVERY_CONFIRMED' },
      });
    }
  }
}
