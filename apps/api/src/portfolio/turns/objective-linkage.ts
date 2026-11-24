import type { Prisma } from '@clinic/database';
import { z } from 'zod';

import { assertCurrentLease, type TurnLease } from './durable-turn-store.js';
import { lockTurnLane, type TurnScope } from './turn-scope.js';

/**
 * Minimal evidence-backed linkage of an existing inquiry, not a second CRM.
 * A phone-number match alone cannot establish stable identity. This helper
 * is for trusted staged work; it never opens/reopens a case automatically.
 */
export async function linkExistingInquiry(
  tx: Prisma.TransactionClient,
  raw: TurnScope,
  lease: TurnLease,
  rawInquiryId: string,
  rawSourceMessageId: string,
) {
  const inquiryId = z.uuid().parse(rawInquiryId);
  const sourceMessageId = z.uuid().parse(rawSourceMessageId);
  const { scope } = await lockTurnLane(tx, raw);
  await assertCurrentLease(tx, scope, lease);
  const source = await tx.message.findFirst({
    where: {
      clinicId: scope.clinicId,
      conversationId: scope.conversationId,
      id: sourceMessageId,
      direction: 'INBOUND',
    },
    select: { providerMessageId: true },
  });
  if (!source?.providerMessageId)
    throw new Error('OBJECTIVE_SOURCE_NOT_VERIFIED');
  const event = await tx.portfolioInquiryEvent.findUnique({
    where: {
      clinicId_sourceMessageId: {
        clinicId: scope.clinicId,
        sourceMessageId: source.providerMessageId,
      },
    },
    select: { inquiryId: true },
  });
  if (event?.inquiryId !== inquiryId)
    throw new Error('OBJECTIVE_SOURCE_NOT_VERIFIED');
  const inquiry = await tx.portfolioInquiry.findFirst({
    where: { clinicId: scope.clinicId, id: inquiryId },
    select: { contactId: true, conversationId: true, revision: true },
  });
  if (
    !inquiry ||
    (inquiry.contactId !== null && inquiry.contactId !== scope.contactId) ||
    (inquiry.conversationId !== null &&
      inquiry.conversationId !== scope.conversationId)
  )
    throw new Error('OBJECTIVE_CONTACT_MISMATCH');
  if (
    inquiry.contactId === scope.contactId &&
    inquiry.conversationId === scope.conversationId
  )
    return { inquiryId, revision: inquiry.revision };
  const updated = await tx.portfolioInquiry.updateMany({
    where: {
      clinicId: scope.clinicId,
      id: inquiryId,
      revision: inquiry.revision,
      contactId: inquiry.contactId,
      conversationId: inquiry.conversationId,
    },
    data: {
      contactId: scope.contactId,
      conversationId: scope.conversationId,
      revision: { increment: 1 },
    },
  });
  if (updated.count !== 1) throw new Error('OBJECTIVE_REVISION_CHANGED');
  await assertCurrentLease(tx, scope, lease);
  return { inquiryId, revision: inquiry.revision + 1 };
}
