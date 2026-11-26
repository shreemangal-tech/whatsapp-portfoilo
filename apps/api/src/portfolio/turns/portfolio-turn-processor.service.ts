import { validateAvailabilityReads } from './turn-availability.js';
import { OutboundMessageService } from '../../whatsapp/outbound/outbound-message.service.js';
import { committedReplyPlanSchema } from './portfolio-frozen-reply.service.js';
import { PortfolioTurnModelService } from './portfolio-turn-model.service.js';
import { randomUUID } from 'node:crypto';
import { Injectable } from '@nestjs/common';
import { DatabaseService } from '../../database/database.service.js';
import { withTenantTransaction } from '../../database/tenant-transaction-context.js';
import { ContextBuilder } from './context-builder.js';
import { DurableTurnStore, assertCurrentLease } from './durable-turn-store.js';
import { deferTurnWithObligations } from './response-obligation-store.js';
import { lockTurnLane, type TurnScope } from './turn-scope.js';
import { isTurnRevisionCurrent } from './turn-foundation.js';

/** Runtime preparation and accountable recovery; not answer authorization. */
@Injectable()
export class PortfolioTurnProcessorService {
  private readonly workerId = `portfolio-turn-${randomUUID()}`;
  constructor(
    private readonly database: DatabaseService,
    private readonly models: PortfolioTurnModelService,
    private readonly outbound: OutboundMessageService,
  ) {}
  async processNext(scope: TurnScope): Promise<void> {
    const lease = await new DurableTurnStore(this.database.client).claim(
      scope,
      this.workerId,
      60_000,
      true,
    );
    if (!lease) return;
    const context = await new ContextBuilder(this.database.client).build(
      scope,
      lease,
    );
    const proposal =
      context.status === 'READY'
        ? await this.models.evaluate(scope, context, lease).catch(() => null)
        : null;
    const readResults = proposal
      ? proposal.readResults.filter((read) =>
          proposal.candidates.some((unit) =>
            unit.evidenceIds.includes(read.evidenceId),
          ),
        )
      : [];
    const job = await withTenantTransaction(
      this.database.client,
      scope.clinicId,
      async (tx) => {
        await lockTurnLane(tx, scope);
        await assertCurrentLease(tx, scope, lease);
        const current = await new ContextBuilder(
          this.database.client,
        ).buildInTransaction(tx, scope, lease);
        const fresh =
          context.status === 'READY' &&
          current.status === 'READY' &&
          isTurnRevisionCurrent(
            context.revisions,
            current.revisions,
            lease.expiresAt,
            current.observedAt,
          ) &&
          (await validateAvailabilityReads(
            this.database,
            tx,
            scope.clinicId,
            lease.turnId,
            readResults,
          ));
        if (fresh) {
          await tx.conversationTurn.update({
            where: { id: lease.turnId },
            data: {
              observedRevisions: context.revisions,
              ...(proposal ? { segments: proposal } : {}),
            },
          });
        }
        const candidates = proposal?.candidates ?? [];
        const recovery =
          fresh && candidates.length === 0 ? current.approvedRecovery : null;
        if (fresh && (candidates.length > 0 || recovery)) {
          const answered = new Set(candidates.flatMap((unit) => unit.spanIds));
          await tx.responseObligation.createMany({
            data: context.inbound.map((span) => ({
              ...scope,
              sourceTurnId: lease.turnId,
              sourceSpanId: span.id,
              sourceMessageId: span.messageId,
              startUtf16: span.startUtf16,
              endUtf16: span.endUtf16,
              kind: 'CUSTOMER_REQUEST',
              state: answered.has(span.id) ? 'PLANNED' : 'OPEN',
            })),
            skipDuplicates: true,
          });
          await tx.responseObligation.updateMany({
            where: {
              ...scope,
              sourceSpanId: { in: [...answered] },
              state: { in: ['OPEN', 'DELIVERY_FAILED_NEEDS_RECOVERY'] },
            },
            data: { state: 'PLANNED' },
          });
          const text = recovery
            ? recovery.text
            : candidates.map((unit) => unit.text).join('\n\n');
          const deliveredSpanIds = recovery
            ? context.inbound.map((span) => span.id)
            : [...answered];
          const evidenceIds = recovery
            ? [
                `approved-recovery:${scope.clinicId}:${String(recovery.version)}`,
              ]
            : [...new Set(candidates.flatMap((unit) => unit.evidenceIds))];
          const staged = await this.outbound.stageAutomationMessage(tx, {
            clinicId: scope.clinicId,
            conversationId: scope.conversationId,
            senderType: 'BOT',
            content: { type: 'TEXT', text },
            portfolioTurnLease: lease,
          });
          const message = staged
            ? await tx.message.findUniqueOrThrow({
                where: { id: staged.messageId },
              })
            : await tx.message.findFirstOrThrow({
                where: {
                  clinicId: scope.clinicId,
                  conversationId: scope.conversationId,
                  direction: 'OUTBOUND',
                  structuredPayloadJson: {
                    path: ['portfolioTurnId'],
                    equals: lease.turnId,
                  },
                },
                orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
              });
          await tx.portfolioTurnEnvelope.create({
            data: {
              clinicId: scope.clinicId,
              conversationId: scope.conversationId,
              turnId: lease.turnId,
              messageId: message.id,
            },
          });
          const obligations = await tx.responseObligation.findMany({
            where: {
              ...scope,
              sourceSpanId: { in: [...answered] },
            },
            select: { id: true },
          });
          await tx.portfolioObligationEnvelope.createMany({
            data: obligations.map((obligation) => ({
              clinicId: scope.clinicId,
              conversationId: scope.conversationId,
              messageId: message.id,
              obligationId: obligation.id,
            })),
          });
          if (!staged) {
            await tx.responseObligation.updateMany({
              where: {
                ...scope,
                sourceSpanId: { in: [...answered] },
                state: 'PLANNED',
              },
              data: { state: 'DELIVERY_FAILED_NEEDS_RECOVERY' },
            });
            await deferTurnWithObligations(tx, scope, lease, 'CONTEXT_BLOCKED');
            return null;
          }
          const after = await new ContextBuilder(
            this.database.client,
          ).buildInTransaction(tx, scope, lease);
          if (after.status !== 'READY')
            throw new Error('TURN_COMMIT_CONTEXT_BLOCKED');
          const plan = committedReplyPlanSchema.parse({
            schemaVersion: 1,
            provenance: 'PORTFOLIO_COMMITTED_REPLY',
            deliveryAuthorized: true,
            turnId: lease.turnId,
            revisions: after.revisions,
            readResults,
            ...(recovery ? { approvedRecoveryVersion: recovery.version } : {}),
            envelopes: [
              {
                messageId: message.id,
                text,
                spanIds: deliveredSpanIds,
                evidenceIds,
              },
            ],
          });
          const committed = await tx.$executeRaw`
            UPDATE conversation_turns SET status = 'COMMITTED', frozen_reply_plan = ${JSON.stringify(plan)}::jsonb,
              observed_revisions = ${JSON.stringify(after.revisions)}::jsonb,
              lease_owner = NULL, lease_claimed_at = NULL, lease_expires_at = NULL, updated_at = clock_timestamp()
            WHERE id = ${lease.turnId}::uuid AND clinic_id = ${scope.clinicId}::uuid
              AND conversation_id = ${scope.conversationId}::uuid AND contact_id = ${scope.contactId}::uuid
              AND status = 'CLAIMED' AND lease_owner = ${lease.workerId} AND lease_fence = ${lease.fence}
              AND lease_expires_at > clock_timestamp()
          `;
          if (committed !== 1) throw new Error('TURN_LEASE_LOST');
          return staged;
        }
        // Unsupported, unavailable or stale proposals retain durable obligations.
        await deferTurnWithObligations(
          tx,
          scope,
          lease,
          !fresh
            ? 'CONTEXT_BLOCKED'
            : proposal
              ? 'VERIFICATION_FAILED'
              : 'MODEL_UNAVAILABLE',
        );
      },
    );
    if (job) {
      try {
        await this.outbound.enqueueStaged(job);
      } catch {
        /* The existing PostgreSQL outbound dispatcher recovers queue loss. */
      }
    }
  }
}
