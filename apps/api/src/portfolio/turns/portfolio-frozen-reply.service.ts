import { containsInternalReplyReference } from './reply-text-sanitizer.js';
import { turnContextEvidence } from './turn-model-context.js';
import { deterministicGreeting } from './turn-reply-verification.js';
import {
  calendarOfferSchema,
  validateCalendarOffers,
} from './turn-calendar-offers.js';
import {
  bookingActionResultSchema,
  validateBookingActionResults,
} from './turn-booking-actions.js';
import {
  memoryActionResultSchema,
  validateMemoryActionResults,
} from './turn-memory-objective-actions.js';
import {
  availabilityReadSchema,
  validateAvailabilityReads,
} from './turn-availability.js';
import { Injectable } from '@nestjs/common';
import type { Prisma } from '@clinic/database';
import { z } from 'zod';
import { ContextBuilder } from './context-builder.js';
import { areTurnRevisionsEqual } from './turn-foundation.js';
import { DatabaseService } from '../../database/database.service.js';
import { lockTurnLane } from './turn-scope.js';
import { hasNewerCommittedReply } from './turn-reply-order.js';
import {
  deferredAcknowledgementPolicy,
  deferredAcknowledgementSchema,
} from './turn-deferred-acknowledgement.js';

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
  readResults: z.array(availabilityReadSchema).optional(),
  actionResults: z.array(bookingActionResultSchema).optional(),
  memoryActionResults: z.array(memoryActionResultSchema).optional(),
  approvedRecoveryVersion: z.number().int().positive().optional(),
  nonResolvingSpanIds: z.array(z.string()).min(1).optional(),
  verificationMode: z.literal('SERVER_GREETING').optional(),
  envelopes: z
    .array(
      z.strictObject({
        messageId: z.uuid(),
        text: z.string().min(1).max(4096),
        spanIds: z.array(z.string()).min(1),
        evidenceIds: z.array(z.string()).min(1),
        calendarOffers: z.array(calendarOfferSchema).max(208).optional(),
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
    // Never mutate independently verified text at dispatch. Reject leaked references.
    if (containsInternalReplyReference(text)) return false;
    const link = await tx.portfolioTurnEnvelope.findUnique({
      where: { clinicId_messageId: { clinicId, messageId } },
      include: { turn: true },
    });
    if (!link) return false;
    const scope = {
      clinicId,
      conversationId: link.conversationId,
      contactId: link.turn.contactId,
    };
    if (link.turn.status === 'DEFERRED') {
      const plan = deferredAcknowledgementSchema.safeParse(
        link.turn.frozenReplyPlan,
      );
      if (
        !plan.success ||
        plan.data.turnId !== link.turnId ||
        plan.data.messageId !== messageId ||
        plan.data.text !== text
      )
        return false;
      await lockTurnLane(tx, scope);
      const current = await deferredAcknowledgementPolicy(tx, scope, {
        turnId: link.turnId,
      });
      if (
        current?.text !== text ||
        current.automationRevision !== plan.data.automationRevision ||
        current.memoryEpoch !== plan.data.memoryEpoch ||
        current.configurationRevision !== plan.data.configurationRevision
      )
        return false;
      if (await hasNewerCommittedReply(tx, scope, link.turnId)) return false;
      const message = await tx.message.findFirst({
        where: {
          clinicId,
          conversationId: scope.conversationId,
          id: messageId,
          senderType: 'BOT',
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
      return (
        payload.success &&
        payload.data.portfolioTurnId === link.turnId &&
        payload.data.text === text &&
        message?.textBody === text &&
        (await tx.portfolioObligationEnvelope.count({
          where: { clinicId, messageId },
        })) === 0
      );
    }
    if (link.turn.status !== 'COMMITTED') return false;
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
    const reads = parsed.data.readResults ?? [];
    if (
      !envelopes.every((envelope) =>
        validateCalendarOffers(
          { clinicId, conversationId: link.conversationId },
          reads,
          envelope,
        ),
      )
    )
      return false;
    const actions = parsed.data.actionResults ?? [];
    const memoryActions = parsed.data.memoryActionResults ?? [];
    const allowPendingHandoff = memoryActions.some(
      (action) =>
        action.capability === 'REQUEST_OWNER' &&
        action.status === 'OWNER_NOTIFIED',
    );
    const lane = await tx.conversation.findFirst({
      where: {
        clinicId,
        id: link.conversationId,
        patientId: link.turn.contactId,
        ...(allowPendingHandoff
          ? {
              OR: [
                { mode: 'BOT' },
                {
                  mode: 'HUMAN',
                  takenOverAt: null,
                  handoffRequestedAt: { not: null },
                  handoffReason: 'OWNER_REQUESTED',
                },
              ],
            }
          : { mode: 'BOT' }),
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
      { allowPendingHandoff },
    );
    if (
      current.status !== 'READY' ||
      current.runtimePin?.engineVersion !== 2 ||
      current.runtimePin.phase !== 'ACTIVE'
    )
      return false;
    if (await hasNewerCommittedReply(tx, scope, link.turnId)) return false;
    if (!areTurnRevisionsEqual(parsed.data.revisions, current.revisions))
      return false;
    const stored = z
      .object({
        readResults: z.array(availabilityReadSchema).optional(),
        actionResults: z.array(bookingActionResultSchema).optional(),
        memoryActionResults: z.array(memoryActionResultSchema).optional(),
      })
      .safeParse(link.turn.segments);
    if (
      reads.length &&
      (!stored.success ||
        !stored.data.readResults ||
        reads.some(
          (read) =>
            !stored.data.readResults?.some(
              (item) => JSON.stringify(item) === JSON.stringify(read),
            ),
        ))
    )
      return false;
    if (
      actions.length &&
      (!stored.success ||
        !stored.data.actionResults ||
        actions.some(
          (action) =>
            !stored.data.actionResults?.some(
              (item) => JSON.stringify(item) === JSON.stringify(action),
            ),
        ))
    )
      return false;
    if (
      memoryActions.length &&
      (!stored.success ||
        !stored.data.memoryActionResults ||
        memoryActions.some(
          (action) =>
            !stored.data.memoryActionResults?.some(
              (item) => JSON.stringify(item) === JSON.stringify(action),
            ),
        ))
    )
      return false;
    if (
      !(await validateAvailabilityReads(
        this.database,
        tx,
        clinicId,
        link.turnId,
        reads,
        envelopes.flatMap((envelope) => envelope.calendarOffers ?? []),
      ))
    )
      return false;
    if (
      !(await validateBookingActionResults(tx, clinicId, link.turnId, actions))
    )
      return false;
    if (
      !(await validateMemoryActionResults(
        tx,
        clinicId,
        link.turnId,
        memoryActions,
      ))
    )
      return false;
    const nonResolving = parsed.data.nonResolvingSpanIds ?? [];
    if (
      nonResolving.length &&
      (parsed.data.approvedRecoveryVersion !== undefined ||
        parsed.data.verificationMode !== undefined)
    )
      return false;
    if (parsed.data.verificationMode === 'SERVER_GREETING') {
      const expected = deterministicGreeting(current);
      const envelope = envelopes.find((item) => item.messageId === messageId);
      if (!envelope) return false;
      if (
        !expected ||
        parsed.data.approvedRecoveryVersion !== undefined ||
        reads.length ||
        actions.length ||
        memoryActions.length ||
        parsed.data.envelopes.length !== 1 ||
        envelope.text !== expected.text ||
        JSON.stringify(envelope.spanIds) !== JSON.stringify(expected.spanIds) ||
        JSON.stringify(envelope.evidenceIds) !==
          JSON.stringify(expected.evidenceIds)
      )
        return false;
    }
    if (parsed.data.approvedRecoveryVersion !== undefined) {
      const recovery = current.approvedRecovery;
      if (
        parsed.data.nonResolvingSpanIds !== undefined ||
        recovery?.version !== parsed.data.approvedRecoveryVersion ||
        recovery.text !== text ||
        parsed.data.envelopes.length !== 1 ||
        reads.length ||
        actions.length ||
        memoryActions.length
      )
        return false;
      const [envelope] = envelopes;
      if (
        envelope.evidenceIds.length !== 1 ||
        envelope.evidenceIds[0] !==
          `approved-recovery:${clinicId}:${String(recovery.version)}`
      )
        return false;
      const obligations = await tx.responseObligation.findMany({
        where: {
          clinicId,
          conversationId: link.conversationId,
          sourceTurnId: link.turnId,
        },
        select: { sourceSpanId: true, state: true },
      });
      if (
        !current.inbound.every(
          (span) =>
            envelope.spanIds.includes(span.id) &&
            obligations.some(
              (item) => item.sourceSpanId === span.id && item.state === 'OPEN',
            ),
        )
      )
        return false;
      // A recovery acknowledgement is never a delivered answer to an obligation.
      return (
        (await tx.portfolioObligationEnvelope.count({
          where: { clinicId, messageId },
        })) === 0
      );
    }
    if (nonResolving.length) {
      if (
        new Set(nonResolving).size !== nonResolving.length ||
        nonResolving.some(
          (id) => !envelopes.some((item) => item.spanIds.includes(id)),
        )
      )
        return false;
      const pending = await tx.responseObligation.findMany({
        where: {
          clinicId,
          conversationId: link.conversationId,
          contactId: link.turn.contactId,
          sourceSpanId: { in: nonResolving },
          state: { in: ['OPEN', 'DELIVERY_FAILED_NEEDS_RECOVERY'] },
        },
        select: { sourceSpanId: true },
      });
      if (
        nonResolving.some(
          (id) => !pending.some((item) => item.sourceSpanId === id),
        )
      )
        return false;
      if (
        await tx.portfolioObligationEnvelope.count({
          where: {
            clinicId,
            messageId,
            obligation: { sourceSpanId: { in: nonResolving } },
          },
        })
      )
        return false;
    }
    const source = new Set([
      ...current.inbound.map((span) => span.id),
      ...current.obligations.map((item) => item.sourceSpanId),
    ]);
    const evidence = new Set([
      ...turnContextEvidence(current).keys(),
      ...reads.map((read) => read.evidenceId),
      ...actions.map((action) => action.evidenceId),
      ...memoryActions.map((action) => action.evidenceId),
    ]);
    return envelopes.every(
      (item) =>
        item.spanIds.every((id) => source.has(id)) &&
        item.evidenceIds.every((id) => evidence.has(id)),
    );
  }
}
