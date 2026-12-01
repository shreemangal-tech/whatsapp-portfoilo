import type { Prisma } from '@clinic/database';
import { PortfolioMeetingsService } from '../portfolio-meetings.service.js';
import {
  bookingActionResultSchema,
  validateBookingActionResults,
  type BookingActionResult,
} from './turn-booking-actions.js';
import {
  memoryActionResultSchema,
  validateMemoryActionResults,
  type MemoryActionResult,
} from './turn-memory-objective-actions.js';
import { validateAvailabilityReads } from './turn-availability.js';
import { validateCalendarOffers } from './turn-calendar-offers.js';
import { OutboundMessageService } from '../../whatsapp/outbound/outbound-message.service.js';
import { committedReplyPlanSchema } from './portfolio-frozen-reply.service.js';
import { PortfolioTurnModelService } from './portfolio-turn-model.service.js';
import { randomUUID } from 'node:crypto';
import { hasNewerCommittedReply } from './turn-reply-order.js';
import {
  deferredAcknowledgementPolicy,
  deferredAcknowledgementSchema,
} from './turn-deferred-acknowledgement.js';
import { Injectable, Logger } from '@nestjs/common';
import { DatabaseService } from '../../database/database.service.js';
import { withTenantTransaction } from '../../database/tenant-transaction-context.js';
import { ContextBuilder } from './context-builder.js';
import { DurableTurnStore, assertCurrentLease } from './durable-turn-store.js';
import { deferTurnWithObligations } from './response-obligation-store.js';
import { lockTurnLane, type TurnScope } from './turn-scope.js';
import { isTurnRevisionCurrent } from './turn-foundation.js';
import {
  alreadyAcknowledgedRecovery,
  nonResolvingSpans,
  requeueTransientTurn,
  TurnModelFailure,
} from './turn-recovery-policy.js';

/** Runtime preparation and accountable recovery; not answer authorization. */
@Injectable()
export class PortfolioTurnProcessorService {
  private readonly logger = new Logger(PortfolioTurnProcessorService.name);
  private readonly workerId = `portfolio-turn-${randomUUID()}`;
  constructor(
    private readonly database: DatabaseService,
    private readonly models: PortfolioTurnModelService,
    private readonly outbound: OutboundMessageService,
  ) {}
  private async ensureUnnotifiedActionFallbacks(
    tx: Prisma.TransactionClient,
    clinicId: string,
    turnId: string,
    actionResults: readonly BookingActionResult[],
    coveredEvidenceIds: ReadonlySet<string>,
  ): Promise<void> {
    let committedActions = actionResults;
    if (!committedActions.length) {
      const persistedTurn = await tx.conversationTurn.findUnique({
        where: { id: turnId },
        select: { segments: true },
      });
      const persistedSegments =
        persistedTurn &&
        typeof persistedTurn.segments === 'object' &&
        persistedTurn.segments !== null &&
        !Array.isArray(persistedTurn.segments) &&
        'actionResults' in persistedTurn.segments &&
        Array.isArray(persistedTurn.segments.actionResults)
          ? persistedTurn.segments.actionResults
          : [];
      committedActions = persistedSegments
        .map((entry) => bookingActionResultSchema.safeParse(entry))
        .filter((parsed) => parsed.success)
        .map((parsed) => parsed.data);
    }
    const unnotified = committedActions.filter(
      (action) => !coveredEvidenceIds.has(action.evidenceId),
    );
    if (!unnotified.length) return;
    const fallbackMeetings = new PortfolioMeetingsService(this.database);
    for (const action of unnotified) {
      if (!action.meetingId) continue;
      if (action.status === 'CONFIRMED' || action.status === 'RESCHEDULED') {
        await fallbackMeetings.ensureNotificationFallback(
          tx,
          clinicId,
          action.meetingId,
          'CONFIRMED',
        );
      } else if (action.status === 'CANCELLED') {
        await fallbackMeetings.ensureNotificationFallback(
          tx,
          clinicId,
          action.meetingId,
          'CANCELLED',
        );
      }
    }
  }

  private async resolvePersistedMemoryActions(
    tx: Prisma.TransactionClient,
    turnId: string,
    existing: readonly MemoryActionResult[],
  ): Promise<readonly MemoryActionResult[]> {
    if (existing.length) return existing;
    const persistedTurn = await tx.conversationTurn.findUnique({
      where: { id: turnId },
      select: { segments: true },
    });
    const raw =
      persistedTurn &&
      typeof persistedTurn.segments === 'object' &&
      persistedTurn.segments !== null &&
      !Array.isArray(persistedTurn.segments) &&
      'memoryActionResults' in persistedTurn.segments &&
      Array.isArray(persistedTurn.segments.memoryActionResults)
        ? persistedTurn.segments.memoryActionResults
        : [];
    return raw
      .map((entry) => memoryActionResultSchema.safeParse(entry))
      .filter((parsed) => parsed.success)
      .map((parsed) => parsed.data);
  }

  private async markOwnerRequestedHandoff(
    tx: Prisma.TransactionClient,
    clinicId: string,
    conversationId: string,
    observedAt: Date,
    handoffDueAt?: string,
  ): Promise<void> {
    await tx.conversation.updateMany({
      where: {
        clinicId,
        id: conversationId,
        mode: 'BOT',
      },
      data: {
        mode: 'HUMAN',
        botState: 'HANDOFF',
        handoffRequestedAt: observedAt,
        handoffDueAt: handoffDueAt ? new Date(handoffDueAt) : null,
        handoffReason: 'OWNER_REQUESTED',
        takenOverAt: null,
        automationRevision: { increment: 1 },
      },
    });
  }

  private async createDeferredOwnerTask(
    tx: Prisma.TransactionClient,
    scope: TurnScope,
    turnId: string,
  ): Promise<void> {
    const owner = await tx.clinicUser.findFirst({
      where: {
        clinicId: scope.clinicId,
        role: 'OWNER',
        status: 'ACTIVE',
        user: { status: 'ACTIVE' },
      },
      orderBy: [{ createdAt: 'asc' }],
      select: { userId: true },
    });
    if (!owner) {
      this.logger.warn({
        event: 'PORTFOLIO_V2_DEFERRED_OWNER_UNAVAILABLE',
        turnId,
      });
      return;
    }
    const clinic = await tx.clinic.findUniqueOrThrow({
      where: { id: scope.clinicId },
      select: { timezone: true },
    });
    const day = new Intl.DateTimeFormat('en-CA', {
      timeZone: clinic.timezone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).format(new Date());
    // Same fenced transaction as terminal deferral. No customer text or
    // invented handoff promise is copied into the task.
    await tx.portfolioTask.createMany({
      data: [
        {
          id: turnId,
          clinicId: scope.clinicId,
          ownerId: owner.userId,
          day: new Date(day),
          title: `Review unanswered WhatsApp conversation ${scope.conversationId}`,
        },
      ],
      skipDuplicates: true,
    });
  }

  async processNext(scope: TurnScope): Promise<void> {
    const store = new DurableTurnStore(this.database.client);
    const lease = await store.claim(scope, this.workerId, 60_000, true);
    if (!lease) return;
    let renewal: Promise<void> | undefined;
    let stopped = false;
    const heartbeat = setInterval(() => {
      if (stopped || renewal) return;
      renewal = store
        .renew(scope, lease, 60_000)
        .then((updated) => {
          if (updated) lease.expiresAt = updated.expiresAt;
          else stopped = true;
        })
        .catch(() => {
          this.logger.warn({
            event: 'PORTFOLIO_V2_LEASE_RENEWAL_FAILED',
            turnId: lease.turnId,
          });
        })
        .finally(() => {
          renewal = undefined;
        });
    }, 20_000);
    heartbeat.unref();
    const { context, evaluation } = await (async () => {
      try {
        const context = await new ContextBuilder(this.database.client).build(
          scope,
          lease,
        );
        const evaluation =
          context.status === 'READY'
            ? await this.models.evaluate(scope, context, lease).then(
                (proposal) => ({ proposal, failure: null }),
                (error: unknown) => ({
                  proposal: null,
                  failure:
                    error instanceof TurnModelFailure
                      ? error
                      : new TurnModelFailure('internal_error', false),
                }),
              )
            : { proposal: null, failure: null };
        return { context, evaluation };
      } finally {
        stopped = true;
        clearInterval(heartbeat);
        await renewal;
      }
    })();
    const { proposal, failure } = evaluation;
    const readResults = proposal
      ? proposal.readResults.filter((read) =>
          proposal.candidates.some((unit) =>
            unit.evidenceIds.includes(read.evidenceId),
          ),
        )
      : [];
    const allActionResults: BookingActionResult[] =
      proposal?.actionResults ?? [];
    const citedActionResults = allActionResults.filter((action) =>
      proposal?.candidates.some((unit) =>
        unit.evidenceIds.includes(action.evidenceId),
      ),
    );
    const allMemoryActionResults: MemoryActionResult[] =
      proposal?.memoryActionResults ?? [];
    const citedMemoryActionResults = allMemoryActionResults.filter((action) =>
      proposal?.candidates.some((unit) =>
        unit.evidenceIds.includes(action.evidenceId),
      ),
    );
    const expectedRevisions =
      context.status === 'READY'
        ? (proposal?.postActionRevisions ?? context.revisions)
        : null;
    const job = await withTenantTransaction(
      this.database.client,
      scope.clinicId,
      async (tx) => {
        await lockTurnLane(tx, scope);
        await assertCurrentLease(tx, scope, lease);
        const current = await new ContextBuilder(
          this.database.client,
        ).buildInTransaction(tx, scope, lease);
        const committedMemoryActions = await this.resolvePersistedMemoryActions(
          tx,
          lease.turnId,
          allMemoryActionResults,
        );
        const ownerRequest = committedMemoryActions.find(
          (action) =>
            action.capability === 'REQUEST_OWNER' &&
            action.status === 'OWNER_NOTIFIED',
        );
        if (await hasNewerCommittedReply(tx, scope, lease.turnId)) {
          // Preserve unresolved source obligations and any committed booking notices.
          await this.ensureUnnotifiedActionFallbacks(
            tx,
            scope.clinicId,
            lease.turnId,
            allActionResults,
            new Set(),
          );
          await deferTurnWithObligations(tx, scope, lease, 'CONTEXT_BLOCKED');
          await this.createDeferredOwnerTask(tx, scope, lease.turnId);
          this.logger.warn({
            event: 'PORTFOLIO_V2_STALE_REPLY_SUPPRESSED',
            turnId: lease.turnId,
          });
          return null;
        }
        const fresh =
          context.status === 'READY' &&
          expectedRevisions !== null &&
          current.status === 'READY' &&
          isTurnRevisionCurrent(
            expectedRevisions,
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
            proposal?.candidates.flatMap((unit) => unit.calendarOffers ?? []) ??
              [],
          )) &&
          (await validateBookingActionResults(
            tx,
            scope.clinicId,
            lease.turnId,
            citedActionResults,
          )) &&
          (await validateMemoryActionResults(
            tx,
            scope.clinicId,
            lease.turnId,
            citedMemoryActionResults,
          ));
        const retryContextReady =
          current.status === 'READY' && !current.hasCommittedActionResults;
        if (
          retryContextReady &&
          ((fresh && failure?.retryable) ||
            (!fresh && context.status === 'READY')) &&
          (await requeueTransientTurn(tx, scope, lease))
        ) {
          this.logger.warn({
            event: 'PORTFOLIO_V2_TRANSIENT_REQUEUED',
            turnId: lease.turnId,
            reason: failure?.reason ?? 'context_blocked',
          });
          return null;
        }
        if (fresh) {
          const journaledTurn = current.hasCommittedActionResults
            ? await tx.conversationTurn.findFirstOrThrow({
                where: { ...scope, id: lease.turnId },
                select: { segments: true },
              })
            : null;
          const storedSegments = journaledTurn?.segments;
          const actionJournal =
            storedSegments &&
            typeof storedSegments === 'object' &&
            !Array.isArray(storedSegments) &&
            'actionJournal' in storedSegments
              ? storedSegments.actionJournal
              : undefined;
          await tx.conversationTurn.update({
            where: { id: lease.turnId },
            data: {
              observedRevisions: JSON.parse(
                JSON.stringify(expectedRevisions),
              ) as Prisma.InputJsonValue,
              ...(proposal
                ? {
                    segments: JSON.parse(
                      JSON.stringify({
                        analysis: proposal.analysis,
                        ...(actionJournal !== undefined
                          ? { actionJournal }
                          : {}),
                        readResults: proposal.readResults,
                        ...(proposal.memoryActionResults
                          ? {
                              memoryActionResults: proposal.memoryActionResults,
                            }
                          : {}),
                        ...(proposal.actionResults
                          ? { actionResults: proposal.actionResults }
                          : {}),
                        candidates: proposal.candidates,
                        deliveryAuthorized: proposal.deliveryAuthorized,
                      }),
                    ) as Prisma.InputJsonValue,
                  }
                : {}),
            },
          });
        }
        const candidates = proposal?.candidates ?? [];
        const approved =
          fresh && candidates.length === 0 && !ownerRequest
            ? current.approvedRecovery
            : null;
        const recovery =
          approved &&
          !(await alreadyAcknowledgedRecovery(
            tx,
            scope,
            lease.turnId,
            approved.version,
          ))
            ? approved
            : null;
        if (approved && !recovery)
          this.logger.debug({
            event: 'PORTFOLIO_V2_REPEAT_RECOVERY_SUPPRESSED',
            turnId: lease.turnId,
          });
        if (fresh && (candidates.length > 0 || recovery)) {
          const covered = new Set(candidates.flatMap((unit) => unit.spanIds));
          const nonResolving =
            proposal && !recovery
              ? nonResolvingSpans(proposal.analysis.accepted, candidates, [
                  ...allActionResults,
                  ...allMemoryActionResults,
                ])
              : [];
          const pending = new Set(nonResolving);
          const answered = new Set(
            [...covered].filter((id) => !pending.has(id)),
          );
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
            : [...covered];
          const evidenceIds = recovery
            ? [
                `approved-recovery:${scope.clinicId}:${String(recovery.version)}`,
              ]
            : [...new Set(candidates.flatMap((unit) => unit.evidenceIds))];
          const calendarOffers = recovery
            ? []
            : [
                ...new Map(
                  candidates
                    .flatMap((unit) => unit.calendarOffers ?? [])
                    .map((offer) => [offer.slotRef, offer]),
                ).values(),
              ];
          if (
            !validateCalendarOffers(scope, readResults, {
              text,
              evidenceIds,
              calendarOffers,
            })
          )
            throw new Error('TURN_CALENDAR_OFFER_INVALID');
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
          const stagedActionSet = recovery
            ? new Set<string>()
            : new Set(citedActionResults.map((action) => action.evidenceId));
          if (!staged) {
            await this.ensureUnnotifiedActionFallbacks(
              tx,
              scope.clinicId,
              lease.turnId,
              allActionResults,
              new Set(),
            );
            await tx.responseObligation.updateMany({
              where: {
                ...scope,
                sourceSpanId: { in: [...answered] },
                state: 'PLANNED',
              },
              data: { state: 'DELIVERY_FAILED_NEEDS_RECOVERY' },
            });
            await deferTurnWithObligations(tx, scope, lease, 'CONTEXT_BLOCKED');
            if (!ownerRequest?.taskId)
              await this.createDeferredOwnerTask(tx, scope, lease.turnId);
            if (ownerRequest) {
              await this.markOwnerRequestedHandoff(
                tx,
                scope.clinicId,
                scope.conversationId,
                current.observedAt,
                ownerRequest.handoffDueAt,
              );
            }
            return null;
          }
          await this.ensureUnnotifiedActionFallbacks(
            tx,
            scope.clinicId,
            lease.turnId,
            allActionResults,
            stagedActionSet,
          );
          if (ownerRequest) {
            await this.markOwnerRequestedHandoff(
              tx,
              scope.clinicId,
              scope.conversationId,
              current.observedAt,
              ownerRequest.handoffDueAt,
            );
          }
          const after = await new ContextBuilder(
            this.database.client,
          ).buildInTransaction(tx, scope, lease, {
            allowPendingHandoff: Boolean(ownerRequest),
          });
          if (after.status !== 'READY')
            throw new Error('TURN_COMMIT_CONTEXT_BLOCKED');
          const plan = committedReplyPlanSchema.parse({
            schemaVersion: 1,
            provenance: 'PORTFOLIO_COMMITTED_REPLY',
            deliveryAuthorized: true,
            turnId: lease.turnId,
            revisions: after.revisions,
            readResults,
            ...(citedActionResults.length
              ? { actionResults: citedActionResults }
              : {}),
            ...(citedMemoryActionResults.length
              ? { memoryActionResults: citedMemoryActionResults }
              : {}),
            ...(recovery ? { approvedRecoveryVersion: recovery.version } : {}),
            ...(nonResolving.length
              ? { nonResolvingSpanIds: nonResolving }
              : {}),
            ...(proposal?.verificationMode === 'SERVER_GREETING' && !recovery
              ? { verificationMode: proposal.verificationMode }
              : {}),
            envelopes: [
              {
                messageId: message.id,
                text,
                spanIds: deliveredSpanIds,
                evidenceIds,
                ...(calendarOffers.length ? { calendarOffers } : {}),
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
        // If composition failed after a real meeting mutation committed, fall back
        // to the durable approved utility notice so the customer is never left unnotified.
        await this.ensureUnnotifiedActionFallbacks(
          tx,
          scope.clinicId,
          lease.turnId,
          allActionResults,
          new Set(),
        );
        // Unsupported, unavailable or stale proposals retain durable obligations.
        const actionRecoveryRequired =
          !proposal &&
          current.status === 'READY' &&
          current.hasCommittedActionResults;
        this.logger.warn({
          event: 'PORTFOLIO_V2_TURN_DEFERRED',
          turnId: lease.turnId,
          reason: !fresh
            ? 'context_blocked'
            : actionRecoveryRequired
              ? 'action_recovery_required'
              : (failure?.reason ??
                (proposal ? 'verification_rejected' : 'model_unavailable')),
        });
        // Stage before releasing the lease. The exact acknowledgement is separately
        // validated at dispatch; it never resolves an obligation or claims success.
        const admitted = await tx.portfolioTurnAdmission.count({
          where: {
            ...scope,
            turnId: lease.turnId,
            state: 'ASSIGNED',
            engineVersion: 2,
          },
        });
        const acknowledgement =
          !ownerRequest && admitted > 0
            ? await deferredAcknowledgementPolicy(tx, scope, {
                checkCooldown: true,
                turnId: lease.turnId,
              })
            : null;
        const fallback = acknowledgement
          ? await this.outbound.stageAutomationMessage(tx, {
              clinicId: scope.clinicId,
              conversationId: scope.conversationId,
              senderType: 'BOT',
              content: { type: 'TEXT', text: acknowledgement.text },
              portfolioTurnLease: lease,
            })
          : null;
        if (fallback && acknowledgement) {
          await tx.portfolioTurnEnvelope.create({
            data: {
              clinicId: scope.clinicId,
              conversationId: scope.conversationId,
              turnId: lease.turnId,
              messageId: fallback.messageId,
            },
          });
          const frozen = deferredAcknowledgementSchema.parse({
            provenance: 'PORTFOLIO_DEFERRED_ACKNOWLEDGEMENT',
            turnId: lease.turnId,
            messageId: fallback.messageId,
            ...acknowledgement,
          });
          await tx.conversationTurn.update({
            where: { id: lease.turnId },
            data: { frozenReplyPlan: frozen },
          });
        }
        await deferTurnWithObligations(
          tx,
          scope,
          lease,
          !fresh
            ? 'CONTEXT_BLOCKED'
            : actionRecoveryRequired
              ? 'ACTION_RECOVERY_REQUIRED'
              : proposal
                ? 'VERIFICATION_FAILED'
                : 'MODEL_UNAVAILABLE',
        );
        if (!ownerRequest?.taskId)
          await this.createDeferredOwnerTask(tx, scope, lease.turnId);
        if (ownerRequest) {
          const [{ now }] = await tx.$queryRaw<[{ now: Date }]>`
            SELECT clock_timestamp() AS now
          `;
          await this.markOwnerRequestedHandoff(
            tx,
            scope.clinicId,
            scope.conversationId,
            now,
            ownerRequest.handoffDueAt,
          );
        }
        return fallback;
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
