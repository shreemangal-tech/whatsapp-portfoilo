import {
  assertAuthorizedActionPlan,
  hasStoredActionResults,
} from './turn-action-authorization.js';
import { createHash } from 'node:crypto';
import { journalActionStage } from './turn-action-journal.js';
import type { Prisma } from '@clinic/database';
import { z } from 'zod';
import type { AuditService } from '../../audit/audit.service.js';
import type { DatabaseService } from '../../database/database.service.js';
import { withTenantTransaction } from '../../database/tenant-transaction-context.js';
import { ObjectiveStore } from '../objectives/objective-store.js';
import { portfolioHandoffDueAt } from '../portfolio-whatsapp-menu.js';
import type { validateAnalysis } from './analysis-contract.js';
import { ContextBuilder } from './context-builder.js';
import { assertCurrentLease, type TurnLease } from './durable-turn-store.js';
import {
  eraseContactMemoryInTransaction,
  persistVerifiedMemory,
} from './memory-store.js';
import { runWithSavepoint } from './turn-booking-actions.js';
import {
  areTurnRevisionsEqual,
  buildTurnSpans,
  type TurnRevision,
} from './turn-foundation.js';
import { lockTurnLane, type TurnScope } from './turn-scope.js';

export const memoryActionResultSchema = z.strictObject({
  evidenceId: z.string(),
  turnId: z.uuid(),
  segmentId: z.string().min(1),
  capability: z.enum([
    'CREATE_INQUIRY',
    'UPDATE_INQUIRY',
    'RECORD_MEMORY',
    'CORRECT_MEMORY',
    'ERASE_MEMORY',
    'ERASE_CONTACT_MEMORY',
    'REQUEST_OWNER',
  ]),
  status: z.enum([
    'CREATED',
    'UPDATED',
    'AMBIGUOUS_OBJECTIVE',
    'RECORDED',
    'MEMORY_CONFLICT',
    'CORRECTED',
    'ERASED',
    'CONTACT_ERASED',
    'OWNER_NOTIFIED',
    'REJECTED',
  ]),
  inquiryId: z.uuid().optional(),
  subject: z.string().min(1).optional(),
  factId: z.uuid().optional(),
  field: z.string().min(1).optional(),
  valueText: z.string().min(1).optional(),
  erasedEpoch: z.number().int().positive().optional(),
  taskId: z.uuid().optional(),
  handoffDueAt: z.iso.datetime().optional(),
});
export type MemoryActionResult = z.infer<typeof memoryActionResultSchema>;

function memoryActionEvidenceId(
  clinicId: string,
  value: Omit<MemoryActionResult, 'evidenceId'>,
): string {
  return (
    'memact:' +
    createHash('sha256')
      .update(JSON.stringify([clinicId, value]))
      .digest('hex')
  );
}

const memoryAndObjectiveCapabilities = new Set([
  'CREATE_INQUIRY',
  'UPDATE_INQUIRY',
  'RECORD_MEMORY',
  'CORRECT_MEMORY',
  'ERASE_MEMORY',
  'ERASE_CONTACT_MEMORY',
  'REQUEST_OWNER',
]);

function localDayString(instant: Date, timezone: string): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: timezone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(instant);
}

export async function executeTurnMemoryAndObjectiveActions(
  database: DatabaseService,
  audit: AuditService | undefined,
  scope: TurnScope,
  lease: TurnLease,
  analysis: ReturnType<typeof validateAnalysis>,
  expectedRevisions: TurnRevision,
): Promise<{
  memoryActionResults: MemoryActionResult[];
  postActionRevisions: TurnRevision | null;
  requestedOwner: boolean;
} | null> {
  assertAuthorizedActionPlan(analysis, scope, lease);
  const segments = analysis.accepted.filter((segment) =>
    memoryAndObjectiveCapabilities.has(segment.action.capability),
  );
  if (!segments.length) {
    return {
      memoryActionResults: [],
      postActionRevisions: null,
      requestedOwner: false,
    };
  }
  const objectives = new ObjectiveStore(database.client);
  return withTenantTransaction(database.client, scope.clinicId, async (tx) => {
    const { lane } = await lockTurnLane(tx, scope);
    await assertCurrentLease(tx, scope, lease);
    const current = await new ContextBuilder(
      database.client,
    ).buildInTransaction(tx, scope, lease);
    if (
      current.status !== 'READY' ||
      current.runtimePin?.engineVersion !== 2 ||
      current.runtimePin.phase !== 'ACTIVE' ||
      !areTurnRevisionsEqual(expectedRevisions, current.revisions)
    )
      return null;

    const turnRecord = await tx.conversationTurn.findFirstOrThrow({
      where: { ...scope, id: lease.turnId },
      select: {
        segments: true,
        inputs: {
          orderBy: { position: 'asc' },
          select: {
            message: {
              select: {
                id: true,
                textBody: true,
                createdAt: true,
                messageType: true,
              },
            },
          },
        },
      },
    });
    if (hasStoredActionResults(turnRecord.segments, 'memoryActionResults'))
      throw new Error('TURN_ACTION_RECOVERY_REQUIRED');
    const turnMessages = turnRecord.inputs.flatMap(({ message }) =>
      message.messageType === 'TEXT' && message.textBody !== null
        ? [{ id: message.id, text: message.textBody }]
        : [],
    );
    const turnSpans = buildTurnSpans(turnMessages);
    let liveEpoch = lane.patient.memoryEpoch;
    let liveRevision = lane.patient.memoryRevision;
    const liveAutomationRevision = lane.automationRevision;
    const syncPatientMemoryCounters = async () => {
      const counters = await tx.patient.findFirstOrThrow({
        where: { clinicId: scope.clinicId, id: scope.contactId },
        select: { memoryEpoch: true, memoryRevision: true },
      });
      liveEpoch = counters.memoryEpoch;
      liveRevision = counters.memoryRevision;
    };
    const createdBySegment = new Map<string, string>();
    const results: MemoryActionResult[] = [];
    let requestedOwner = false;

    const memoryActionPayloadSchema = memoryActionResultSchema.omit({
      evidenceId: true,
    });
    const buildResult = (
      base: Omit<MemoryActionResult, 'evidenceId'>,
    ): MemoryActionResult => {
      const normalized = memoryActionPayloadSchema.parse(base);
      return memoryActionResultSchema.parse({
        evidenceId: memoryActionEvidenceId(scope.clinicId, normalized),
        ...normalized,
      });
    };

    const readCases = async () =>
      (
        await tx.portfolioInquiry.findMany({
          where: { clinicId: scope.clinicId, contactId: scope.contactId },
          select: { id: true, revision: true, updatedAt: true },
          orderBy: { id: 'asc' },
        })
      ).map((item) => ({
        id: item.id,
        revision: item.revision,
        updatedAt: item.updatedAt.toISOString(),
      }));

    for (const [index, segment] of segments.entries()) {
      const action = segment.action;
      if (action.capability === 'CREATE_INQUIRY') {
        try {
          const outcome = await runWithSavepoint(
            tx,
            `v2_inq_create_${String(index)}`,
            async () =>
              objectives.applyInTransaction(tx, scope, lease, {
                automationRevision: liveAutomationRevision,
                memoryEpoch: liveEpoch,
                memoryRevision: liveRevision,
                sourceSpanId: action.input.sourceSpanId,
                subject: action.input.subject,
                choice: { kind: 'EXPLICIT_NEW' },
                cases: await readCases(),
              }),
          );
          if (outcome.kind === 'CREATE' || outcome.kind === 'REPLAY') {
            createdBySegment.set(segment.id, outcome.inquiryId);
            if (outcome.kind === 'CREATE' && audit) {
              await audit.record(tx, {
                action: 'BUSINESS_INQUIRY_V2_CREATED',
                actorType: 'PATIENT',
                before: {},
                after: {
                  inquiryId: outcome.inquiryId,
                  subject: action.input.subject,
                  turnId: lease.turnId,
                },
                clinicId: scope.clinicId,
                entityId: outcome.inquiryId,
                entityType: 'PortfolioInquiry',
                requestId: lease.turnId,
              });
            }
            results.push(
              buildResult({
                turnId: lease.turnId,
                segmentId: segment.id,
                capability: 'CREATE_INQUIRY',
                status: 'CREATED',
                inquiryId: outcome.inquiryId,
                subject: action.input.subject,
              }),
            );
          } else {
            results.push(
              buildResult({
                turnId: lease.turnId,
                segmentId: segment.id,
                capability: 'CREATE_INQUIRY',
                status:
                  outcome.kind === 'CLARIFY'
                    ? 'AMBIGUOUS_OBJECTIVE'
                    : 'REJECTED',
              }),
            );
          }
        } catch {
          results.push(
            buildResult({
              turnId: lease.turnId,
              segmentId: segment.id,
              capability: 'CREATE_INQUIRY',
              status: 'REJECTED',
            }),
          );
        }
        continue;
      }

      if (action.capability === 'UPDATE_INQUIRY') {
        try {
          const cases = await readCases();
          const target = cases.find(
            (item) => item.id === action.input.objectiveRef,
          );
          if (!target) {
            results.push(
              buildResult({
                turnId: lease.turnId,
                segmentId: segment.id,
                capability: 'UPDATE_INQUIRY',
                status: 'REJECTED',
              }),
            );
            continue;
          }
          const outcome = await runWithSavepoint(
            tx,
            `v2_inq_upd_${String(index)}`,
            () =>
              objectives.applyInTransaction(tx, scope, lease, {
                automationRevision: liveAutomationRevision,
                memoryEpoch: liveEpoch,
                memoryRevision: liveRevision,
                sourceSpanId: action.input.sourceSpanId,
                choice: {
                  kind: 'EXPLICIT_EXISTING',
                  id: target.id,
                  revision: target.revision,
                },
                cases,
              }),
          );
          if (outcome.kind === 'LINK' || outcome.kind === 'REPLAY') {
            if (outcome.kind === 'LINK' && audit) {
              await audit.record(tx, {
                action: 'BUSINESS_INQUIRY_V2_UPDATED',
                actorType: 'PATIENT',
                before: { inquiryId: target.id, revision: target.revision },
                after: { inquiryId: outcome.inquiryId, turnId: lease.turnId },
                clinicId: scope.clinicId,
                entityId: outcome.inquiryId,
                entityType: 'PortfolioInquiry',
                requestId: lease.turnId,
              });
            }
            results.push(
              buildResult({
                turnId: lease.turnId,
                segmentId: segment.id,
                capability: 'UPDATE_INQUIRY',
                status: 'UPDATED',
                inquiryId: outcome.inquiryId,
              }),
            );
          } else {
            results.push(
              buildResult({
                turnId: lease.turnId,
                segmentId: segment.id,
                capability: 'UPDATE_INQUIRY',
                status: 'AMBIGUOUS_OBJECTIVE',
              }),
            );
          }
        } catch {
          results.push(
            buildResult({
              turnId: lease.turnId,
              segmentId: segment.id,
              capability: 'UPDATE_INQUIRY',
              status: 'REJECTED',
            }),
          );
        }
        continue;
      }

      if (action.capability === 'RECORD_MEMORY') {
        const resolvedInquiryId =
          action.input.inquiryRef ??
          (action.input.objectiveSegmentRef
            ? (createdBySegment.get(action.input.objectiveSegmentRef) ?? null)
            : null);
        try {
          const saved = await runWithSavepoint(
            tx,
            `v2_mem_rec_${String(index)}`,
            () =>
              persistVerifiedMemory(
                tx,
                scope,
                lease,
                { memoryEpoch: liveEpoch, memoryRevision: liveRevision },
                {
                  field: action.input.field,
                  inquiryId: resolvedInquiryId,
                  messageId: action.input.messageId,
                  startUtf16: action.input.startUtf16,
                  endUtf16: action.input.endUtf16,
                  quote: action.input.quote,
                },
                { kind: 'ASSERTION' },
              ),
          );
          await syncPatientMemoryCounters();
          const hasConflict =
            saved.status === 'CONFLICT' ||
            Boolean(
              await tx.customerMemoryFact.findFirst({
                where: {
                  clinicId: scope.clinicId,
                  contactId: scope.contactId,
                  inquiryId: saved.inquiryId,
                  field: saved.field,
                  memoryEpoch: liveEpoch,
                  status: 'CONFLICT',
                },
                select: { id: true },
              }),
            );
          if (audit) {
            await audit.record(tx, {
              action: 'CUSTOMER_MEMORY_V2_RECORDED',
              actorType: 'PATIENT',
              before: {},
              after: {
                factId: saved.id,
                field: action.input.field,
                inquiryId: resolvedInquiryId,
                turnId: lease.turnId,
              },
              clinicId: scope.clinicId,
              entityId: saved.id,
              entityType: 'CustomerMemoryFact',
              requestId: lease.turnId,
            });
          }
          results.push(
            buildResult({
              turnId: lease.turnId,
              segmentId: segment.id,
              capability: 'RECORD_MEMORY',
              status: hasConflict ? 'MEMORY_CONFLICT' : 'RECORDED',
              factId: saved.id,
              field: action.input.field,
              ...(!hasConflict ? { valueText: action.input.quote } : {}),
              ...(resolvedInquiryId ? { inquiryId: resolvedInquiryId } : {}),
            }),
          );
        } catch {
          results.push(
            buildResult({
              turnId: lease.turnId,
              segmentId: segment.id,
              capability: 'RECORD_MEMORY',
              status: 'REJECTED',
              field: action.input.field,
            }),
          );
        }
        continue;
      }

      if (action.capability === 'CORRECT_MEMORY') {
        const priorFact = await tx.customerMemoryFact.findFirst({
          where: {
            clinicId: scope.clinicId,
            contactId: scope.contactId,
            id: action.input.factRef,
            memoryEpoch: liveEpoch,
            status: { in: ['ACTIVE', 'CONFLICT'] },
          },
          select: { id: true, field: true, inquiryId: true },
        });
        const span = turnSpans.find(
          (item) => item.id === action.input.sourceSpanId,
        );
        const { messageId, quote, startUtf16, endUtf16 } = action.input;
        if (
          !priorFact ||
          messageId !== span?.messageId ||
          startUtf16 < span.startUtf16 ||
          endUtf16 > span.endUtf16 ||
          endUtf16 <= startUtf16 ||
          span.rawText.slice(
            startUtf16 - span.startUtf16,
            endUtf16 - span.startUtf16,
          ) !== quote
        ) {
          results.push(
            buildResult({
              turnId: lease.turnId,
              segmentId: segment.id,
              capability: 'CORRECT_MEMORY',
              status: 'REJECTED',
            }),
          );
          continue;
        }
        try {
          const saved = await runWithSavepoint(
            tx,
            `v2_mem_cor_${String(index)}`,
            () =>
              persistVerifiedMemory(
                tx,
                scope,
                lease,
                { memoryEpoch: liveEpoch, memoryRevision: liveRevision },
                {
                  field: priorFact.field,
                  inquiryId: priorFact.inquiryId,
                  messageId,
                  startUtf16,
                  endUtf16,
                  quote,
                },
                { kind: 'EXPLICIT_CORRECTION', priorFactId: priorFact.id },
              ),
          );
          await syncPatientMemoryCounters();
          if (audit) {
            await audit.record(tx, {
              action: 'CUSTOMER_MEMORY_V2_CORRECTED',
              actorType: 'PATIENT',
              before: { priorFactId: priorFact.id },
              after: {
                factId: saved.id,
                field: priorFact.field,
                inquiryId: priorFact.inquiryId,
                turnId: lease.turnId,
              },
              clinicId: scope.clinicId,
              entityId: saved.id,
              entityType: 'CustomerMemoryFact',
              requestId: lease.turnId,
            });
          }
          results.push(
            buildResult({
              turnId: lease.turnId,
              segmentId: segment.id,
              capability: 'CORRECT_MEMORY',
              status: 'CORRECTED',
              factId: saved.id,
              field: priorFact.field,
              valueText: quote,
              ...(priorFact.inquiryId
                ? { inquiryId: priorFact.inquiryId }
                : {}),
            }),
          );
        } catch {
          results.push(
            buildResult({
              turnId: lease.turnId,
              segmentId: segment.id,
              capability: 'CORRECT_MEMORY',
              status: 'REJECTED',
              field: priorFact.field,
            }),
          );
        }
        continue;
      }

      if (action.capability === 'ERASE_MEMORY') {
        try {
          const erased = await runWithSavepoint(
            tx,
            `v2_mem_erase_${String(index)}`,
            () =>
              eraseContactMemoryInTransaction(
                tx,
                scope.clinicId,
                scope.contactId,
                'CUSTOMER',
                { factId: action.input.factRef },
              ),
          );
          await syncPatientMemoryCounters();
          if (audit) {
            await audit.record(tx, {
              action: 'CUSTOMER_MEMORY_V2_ERASED',
              actorType: 'PATIENT',
              before: { factId: action.input.factRef },
              after: {
                epoch: erased.epoch,
                field: erased.field,
                turnId: lease.turnId,
              },
              clinicId: scope.clinicId,
              entityId: scope.contactId,
              entityType: 'Patient',
              requestId: lease.turnId,
            });
          }
          results.push(
            buildResult({
              turnId: lease.turnId,
              segmentId: segment.id,
              capability: 'ERASE_MEMORY',
              status: 'ERASED',
              erasedEpoch: erased.epoch,
              ...(erased.field ? { field: erased.field } : {}),
              ...(erased.inquiryId ? { inquiryId: erased.inquiryId } : {}),
            }),
          );
        } catch {
          results.push(
            buildResult({
              turnId: lease.turnId,
              segmentId: segment.id,
              capability: 'ERASE_MEMORY',
              status: 'REJECTED',
            }),
          );
        }
        continue;
      }

      if (action.capability === 'ERASE_CONTACT_MEMORY') {
        try {
          const erased = await runWithSavepoint(
            tx,
            `v2_mem_erase_all_${String(index)}`,
            () =>
              eraseContactMemoryInTransaction(
                tx,
                scope.clinicId,
                scope.contactId,
                'CUSTOMER',
                {},
              ),
          );
          await syncPatientMemoryCounters();
          if (audit) {
            await audit.record(tx, {
              action: 'CUSTOMER_MEMORY_V2_CONTACT_ERASED',
              actorType: 'PATIENT',
              before: {},
              after: { epoch: erased.epoch, turnId: lease.turnId },
              clinicId: scope.clinicId,
              entityId: scope.contactId,
              entityType: 'Patient',
              requestId: lease.turnId,
            });
          }
          results.push(
            buildResult({
              turnId: lease.turnId,
              segmentId: segment.id,
              capability: 'ERASE_CONTACT_MEMORY',
              status: 'CONTACT_ERASED',
              erasedEpoch: erased.epoch,
            }),
          );
        } catch {
          results.push(
            buildResult({
              turnId: lease.turnId,
              segmentId: segment.id,
              capability: 'ERASE_CONTACT_MEMORY',
              status: 'REJECTED',
            }),
          );
        }
        continue;
      }

      if (action.capability === 'REQUEST_OWNER') {
        requestedOwner = true;
        const existingAudit = await tx.auditLog.findFirst({
          where: {
            clinicId: scope.clinicId,
            entityId: scope.conversationId,
            action: 'CONVERSATION_V2_OWNER_REQUESTED',
            requestId: lease.turnId,
          },
          select: { id: true },
        });
        const assistant = await tx.portfolioAssistant.findUnique({
          where: { clinicId: scope.clinicId },
          select: { responseTargetMinutes: true },
        });
        const dueAt = portfolioHandoffDueAt(
          current.observedAt,
          assistant?.responseTargetMinutes,
        );
        let taskId: string | undefined;
        if (!existingAudit) {
          const ownerMember = await tx.clinicUser.findFirst({
            where: {
              clinicId: scope.clinicId,
              role: 'OWNER',
              status: 'ACTIVE',
              user: { status: 'ACTIVE' },
            },
            orderBy: [{ createdAt: 'asc' }],
            select: { userId: true },
          });
          if (ownerMember) {
            const topicText = segment.topic.trim().slice(0, 140);
            const title = topicText
              ? `Reply to WhatsApp request: ${topicText}`
              : 'Reply to WhatsApp customer request';
            const task = await tx.portfolioTask.create({
              data: {
                clinicId: scope.clinicId,
                ownerId: ownerMember.userId,
                day: new Date(
                  localDayString(
                    current.observedAt,
                    current.bookingConfiguration.timezone,
                  ),
                ),
                title,
              },
              select: { id: true },
            });
            taskId = task.id;
          }
          if (audit) {
            await audit.record(tx, {
              action: 'CONVERSATION_V2_OWNER_REQUESTED',
              actorType: 'PATIENT',
              before: {},
              after: {
                conversationId: scope.conversationId,
                taskId: taskId ?? null,
                handoffDueAt: dueAt?.toISOString() ?? null,
                turnId: lease.turnId,
              },
              clinicId: scope.clinicId,
              entityId: scope.conversationId,
              entityType: 'Conversation',
              requestId: lease.turnId,
            });
          }
        }
        results.push(
          buildResult({
            turnId: lease.turnId,
            segmentId: segment.id,
            capability: 'REQUEST_OWNER',
            status: 'OWNER_NOTIFIED',
            ...(taskId ? { taskId } : {}),
            ...(dueAt ? { handoffDueAt: dueAt.toISOString() } : {}),
          }),
        );
      }
    }

    const after = await new ContextBuilder(database.client).buildInTransaction(
      tx,
      scope,
      lease,
    );
    if (after.status !== 'READY')
      throw new Error('TURN_ACTION_CONTEXT_BLOCKED');
    const prevSegments =
      turnRecord.segments &&
      typeof turnRecord.segments === 'object' &&
      !Array.isArray(turnRecord.segments)
        ? turnRecord.segments
        : {};
    await tx.conversationTurn.update({
      where: { id: lease.turnId },
      data: {
        segments: {
          ...prevSegments,
          actionJournal: journalActionStage(
            prevSegments,
            scope,
            lease,
            analysis,
            current,
            after,
            'memory',
            results,
          ),
          memoryActionResults: results,
        },
      },
    });
    return {
      memoryActionResults: results,
      postActionRevisions: after.revisions,
      requestedOwner,
    };
  });
}

export async function validateMemoryActionResults(
  tx: Prisma.TransactionClient,
  clinicId: string,
  turnId: string,
  results: readonly MemoryActionResult[],
): Promise<boolean> {
  if (!results.length) return true;
  const turn = await tx.conversationTurn.findFirst({
    where: { clinicId, id: turnId },
    select: { contactId: true },
  });
  if (!turn) return false;
  const contact = await tx.patient.findFirst({
    where: { clinicId, id: turn.contactId, deletedAt: null },
    select: { memoryEpoch: true },
  });
  if (!contact) return false;
  const [clock] = await tx.$queryRaw<
    { now: Date }[]
  >`SELECT clock_timestamp() AS now`;
  if (!clock) return false;
  const seen = new Set<string>();
  for (const raw of results) {
    const parsed = memoryActionResultSchema.safeParse(raw);
    if (!parsed.success) return false;
    const { evidenceId, ...rest } = parsed.data;
    if (
      seen.has(evidenceId) ||
      rest.turnId !== turnId ||
      evidenceId !== memoryActionEvidenceId(clinicId, rest)
    )
      return false;
    seen.add(evidenceId);
    if (['RECORDED', 'CORRECTED', 'MEMORY_CONFLICT'].includes(rest.status)) {
      if (!rest.factId || !rest.field) return false;
      const liveFact = await tx.customerMemoryFact.findFirst({
        where: {
          clinicId,
          contactId: turn.contactId,
          id: rest.factId,
          memoryEpoch: contact.memoryEpoch,
          field: rest.field,
          inquiryId: rest.inquiryId ?? null,
          status: { in: ['ACTIVE', 'CONFLICT'] },
          OR: [{ validUntil: null }, { validUntil: { gt: clock.now } }],
        },
        select: { id: true, value: true, status: true },
      });
      if (!liveFact) return false;
      const conflict = await tx.customerMemoryFact.findFirst({
        where: {
          clinicId,
          contactId: turn.contactId,
          memoryEpoch: contact.memoryEpoch,
          field: rest.field,
          inquiryId: rest.inquiryId ?? null,
          status: 'CONFLICT',
        },
        select: { id: true },
      });
      if (rest.status === 'MEMORY_CONFLICT') {
        if (!conflict || rest.valueText !== undefined) return false;
      } else {
        const value = z.object({ text: z.string() }).safeParse(liveFact.value);
        if (
          conflict ||
          liveFact.status !== 'ACTIVE' ||
          !value.success ||
          value.data.text !== rest.valueText?.trim()
        )
          return false;
      }
    }
    if (
      (rest.status === 'CREATED' || rest.status === 'UPDATED') &&
      rest.inquiryId
    ) {
      const inquiry = await tx.portfolioInquiry.findFirst({
        where: { clinicId, contactId: turn.contactId, id: rest.inquiryId },
        select: { id: true },
      });
      if (!inquiry) return false;
    }
    if (
      (rest.status === 'ERASED' || rest.status === 'CONTACT_ERASED') &&
      rest.erasedEpoch !== undefined
    ) {
      const tombstone = await tx.customerMemoryTombstone.findFirst({
        where: {
          clinicId,
          contactId: turn.contactId,
          memoryEpoch: rest.erasedEpoch,
          field: rest.status === 'CONTACT_ERASED' ? '*' : (rest.field ?? null),
          inquiryId: rest.inquiryId ?? null,
        },
        select: { id: true },
      });
      if (!tombstone) return false;
    }
  }
  return true;
}

export function memoryActionProjection(result: MemoryActionResult) {
  return {
    ...result,
    erased: result.status === 'ERASED' || result.status === 'CONTACT_ERASED',
    recorded: result.status === 'RECORDED' || result.status === 'CORRECTED',
    conflict: result.status === 'MEMORY_CONFLICT',
    ownerRequested: result.status === 'OWNER_NOTIFIED',
  };
}
