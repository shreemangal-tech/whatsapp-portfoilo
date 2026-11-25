import { Injectable } from '@nestjs/common';
import type { Prisma } from '@clinic/database';
import { z } from 'zod';
import { ContextBuilder } from './context-builder.js';
import { areTurnRevisionsEqual } from './turn-foundation.js';
import { DatabaseService } from '../../database/database.service.js';

export const committedReplyPlanSchema = z.strictObject({
  schemaVersion: z.literal(1),
  provenance: z.literal('PORTFOLIO_COMMITTED_REPLY'),
  deliveryAuthorized: z.literal(true),
  turnId: z.uuid(),
  revisions: z.strictObject({
    automationRevision: z.number().int(),
    memoryEpoch: z.number().int(),
    memoryRevision: z.number().int(),
    knowledgeHash: z.string(),
    configRevision: z.string(),
    workflowRevision: z.string(),
    entityRevisions: z.record(z.string(), z.string()),
    leaseFence: z.string(),
  }),
  envelopes: z
    .array(
      z.strictObject({
        messageId: z.uuid(),
        text: z.string().min(1).max(4096),
        spanIds: z.array(z.string()).min(1),
        evidenceIds: z.array(z.string()).min(1),
      }),
    )
    .min(1),
});

/** Requires committed relational provenance; a digest or model verdict is insufficient. */
@Injectable()
export class PortfolioFrozenReplyService {
  constructor(private readonly database: DatabaseService) {}
  async validateInTransaction(
    tx: Prisma.TransactionClient,
    clinicId: string,
    messageId: string,
    text: string,
  ): Promise<boolean> {
    const link = await tx.portfolioTurnEnvelope.findUnique({
      where: { clinicId_messageId: { clinicId, messageId } },
      include: { turn: true },
    });
    if (link?.turn.status !== 'COMMITTED') return false;
    const parsed = committedReplyPlanSchema.safeParse(
      link.turn.frozenReplyPlan,
    );
    if (!parsed.success || parsed.data.turnId !== link.turnId) return false;
    const envelopes = parsed.data.envelopes.filter(
      (item) => item.messageId === messageId,
    );
    if (envelopes.length !== 1 || envelopes[0]?.text !== text) return false;
    const message = await tx.message.findFirst({
      where: {
        clinicId,
        conversationId: link.conversationId,
        id: messageId,
        direction: 'OUTBOUND',
      },
      select: { textBody: true, structuredPayloadJson: true },
    });
    const payload = z
      .object({
        type: z.literal('TEXT'),
        text: z.string(),
        portfolioTurnId: z.uuid(),
      })
      .safeParse(message?.structuredPayloadJson);
    if (
      !payload.success ||
      payload.data.portfolioTurnId !== link.turnId ||
      payload.data.text !== text ||
      message?.textBody !== text
    )
      return false;
    const lane = await tx.conversation.findFirst({
      where: {
        clinicId,
        id: link.conversationId,
        patientId: link.turn.contactId,
        mode: 'BOT',
        patient: { deletedAt: null },
        clinic: { status: 'ACTIVE', deletedAt: null },
      },
      select: { id: true },
    });
    if (!lane) return false;
    const current = await new ContextBuilder(
      this.database.client,
    ).buildCommittedInTransaction(
      tx,
      {
        clinicId,
        conversationId: link.conversationId,
        contactId: link.turn.contactId,
      },
      link.turnId,
    );
    if (
      current.status !== 'READY' ||
      current.runtimePin?.engineVersion !== 2 ||
      current.runtimePin.phase !== 'ACTIVE'
    )
      return false;
    if (!areTurnRevisionsEqual(parsed.data.revisions, current.revisions))
      return false;
    const source = new Set([
      ...current.inbound.map((span) => span.id),
      ...current.obligations.map((item) => item.sourceSpanId),
    ]);
    const evidence = new Set([
      ...current.publishedFacts.map((fact) => fact.id),
      'business-profile',
    ]);
    return envelopes.every(
      (item) =>
        item.spanIds.every((id) => source.has(id)) &&
        item.evidenceIds.every((id) => evidence.has(id)),
    );
  }
}
