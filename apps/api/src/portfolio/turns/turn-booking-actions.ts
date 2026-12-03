import {
  assertAuthorizedActionPlan,
  hasStoredActionResults,
} from './turn-action-authorization.js';
import { createHash } from 'node:crypto';
import {
  journalActionStage,
  actionJournalSchema,
  actionJournalDigest,
  bookingSourceHasNoNewerInbound,
  isPendingBookingPlan,
  pendingBookingSourceIsCurrent,
} from './turn-action-journal.js';
import {
  memoryActionResultSchema,
  validateMemoryActionResults,
} from './turn-memory-objective-actions.js';
import { hasBookableTimings } from '@clinic/contracts';
import {
  BadRequestException,
  ConflictException,
  NotFoundException,
} from '@nestjs/common';
import type { Prisma } from '@clinic/database';
import { z } from 'zod';
import { createConversationContext } from '../../automation/conversation-state.js';
import type { AuditService } from '../../audit/audit.service.js';
import type { DatabaseService } from '../../database/database.service.js';
import { withTenantTransaction } from '../../database/tenant-transaction-context.js';
import { PortfolioMeetingsService } from '../portfolio-meetings.service.js';
import type { validateAnalysis } from './analysis-contract.js';
import { ContextBuilder } from './context-builder.js';
import { assertCurrentLease, type TurnLease } from './durable-turn-store.js';
import { areTurnRevisionsEqual, type TurnRevision } from './turn-foundation.js';
import { lockTurnLane, type TurnScope } from './turn-scope.js';
import {
  customerRecallEvidence,
  safeCustomerName,
} from './turn-model-context.js';

export const bookingActionResultSchema = z.strictObject({
  evidenceId: z.string(),
  turnId: z.uuid(),
  segmentId: z.string().min(1),
  capability: z.enum([
    'START_BOOKING',
    'CONFIRM_BOOKING',
    'CANCEL_BOOKING',
    'RESCHEDULE_BOOKING',
  ]),
  status: z.enum([
    'READY',
    'CONFIRMED',
    'PENDING_OWNER_APPROVAL',
    'ALREADY_BOOKED_BY_CUSTOMER',
    'CANCELLED',
    'RESCHEDULED',
    'SLOT_UNAVAILABLE',
    'NEEDS_CUSTOMER_NAME',
    'POLICY_BLOCKED',
    'NOT_FOUND',
  ]),
  meetingId: z.uuid().optional(),
  previousMeetingId: z.uuid().optional(),
  existingStatus: z.enum(['CONFIRMED', 'PENDING']).optional(),
  meetingTypeId: z.uuid().optional(),
  meetingTypeName: z.string().min(1).optional(),
  startsAt: z.iso.datetime().optional(),
  endsAt: z.iso.datetime().optional(),
  timezone: z.string().min(1).optional(),
  localDate: z.string().min(1).optional(),
  localStart: z.string().min(1).optional(),
  localEnd: z.string().min(1).optional(),
  bookingMode: z.enum(['INSTANT', 'OWNER_APPROVAL', 'REQUEST_ONLY']).optional(),
});
export type BookingActionResult = z.infer<typeof bookingActionResultSchema>;

const bookingActionEvidenceSchema = bookingActionResultSchema.omit({
  evidenceId: true,
});

function actionEvidenceId(
  clinicId: string,
  value: Omit<BookingActionResult, 'evidenceId'>,
): string {
  // Hash schema-ordered fields at both issuance and validation. This preserves
  // existing valid receipts and makes new receipts independent of key order.
  const canonical = bookingActionEvidenceSchema.parse(value);
  return (
    'action:' +
    createHash('sha256')
      .update(JSON.stringify([clinicId, canonical]))
      .digest('hex')
  );
}

export function buildBookingActionResult(
  clinicId: string,
  value: Omit<BookingActionResult, 'evidenceId'>,
): BookingActionResult {
  return bookingActionResultSchema.parse({
    evidenceId: actionEvidenceId(clinicId, value),
    ...value,
  });
}

function formatLocal(instant: Date, timezone: string) {
  return {
    localDate: new Intl.DateTimeFormat('en-CA', {
      timeZone: timezone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).format(instant),
    localTime: new Intl.DateTimeFormat('en-GB', {
      timeZone: timezone,
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23',
    }).format(instant),
  };
}

function isBookingCollisionError(error: unknown): boolean {
  if (
    error instanceof ConflictException ||
    error instanceof BadRequestException
  )
    return true;
  if (typeof error !== 'object' || error === null) return false;
  const candidate = error as {
    code?: string;
    meta?: { code?: string };
    message?: string;
  };
  return (
    candidate.code === 'P2002' ||
    candidate.code === '23P01' ||
    candidate.meta?.code === '23P01' ||
    /exclusion constraint|portfolio_meetings_no_confirmed_overlap/i.test(
      candidate.message ?? '',
    )
  );
}

export async function runWithSavepoint<T>(
  tx: Prisma.TransactionClient,
  name: string,
  operation: () => Promise<T>,
): Promise<T> {
  await tx.$executeRawUnsafe(`SAVEPOINT ${name}`);
  try {
    const result = await operation();
    await tx.$executeRawUnsafe(`RELEASE SAVEPOINT ${name}`);
    return result;
  } catch (error) {
    await tx.$executeRawUnsafe(`ROLLBACK TO SAVEPOINT ${name}`);
    await tx.$executeRawUnsafe(`RELEASE SAVEPOINT ${name}`);
    throw error;
  }
}

const bookingCapabilities = new Set([
  'START_BOOKING',
  'CONFIRM_BOOKING',
  'CANCEL_BOOKING',
  'RESCHEDULE_BOOKING',
]);

export async function executeTurnBookingActions(
  database: DatabaseService,
  audit: AuditService | undefined,
  scope: TurnScope,
  lease: TurnLease,
  analysis: ReturnType<typeof validateAnalysis>,
  expectedRevisions: TurnRevision,
): Promise<{
  actionResults: BookingActionResult[];
  postActionRevisions: TurnRevision | null;
} | null> {
  assertAuthorizedActionPlan(analysis, scope, lease);
  const segments = analysis.accepted.filter((segment) =>
    bookingCapabilities.has(segment.action.capability),
  );
  if (!segments.length) return { actionResults: [], postActionRevisions: null };
  const meetingsService = new PortfolioMeetingsService(database);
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

    const existingTurn = await tx.conversationTurn.findUniqueOrThrow({
      where: { id: lease.turnId },
      select: { segments: true },
    });
    if (hasStoredActionResults(existingTurn.segments, 'actionResults'))
      throw new Error('TURN_ACTION_RECOVERY_REQUIRED');
    const stored = existingTurn.segments;
    const prior =
      stored &&
      typeof stored === 'object' &&
      !Array.isArray(stored) &&
      'actionJournal' in stored
        ? actionJournalSchema.parse(stored.actionJournal)
        : null;
    if (prior && prior.planDigest !== actionJournalDigest(analysis)) {
      if (!isPendingBookingPlan(prior, analysis, current))
        throw new Error('TURN_JOURNAL_PLAN_CHANGED');
      if (!(await pendingBookingSourceIsCurrent(tx, scope, lease.turnId)))
        return null;
      const committed = z
        .object({ memoryActionResults: z.array(memoryActionResultSchema) })
        .parse(stored).memoryActionResults;
      if (
        JSON.stringify(committed.map(({ evidenceId }) => evidenceId)) !==
          JSON.stringify(prior.stages.memory?.resultEvidenceIds) ||
        !(await validateMemoryActionResults(
          tx,
          scope.clinicId,
          lease.turnId,
          committed,
        ))
      )
        throw new Error('TURN_ACTION_RECOVERY_REQUIRED');
    } else if (
      segments.some(
        (segment) => segment.action.capability !== 'START_BOOKING',
      ) &&
      !(await bookingSourceHasNoNewerInbound(tx, scope, lease.turnId))
    ) {
      return null;
    }

    const policy = current.bookingConfiguration.policy;
    const timezone = current.bookingConfiguration.timezone;
    const customerPhone = lane.patient.whatsappE164;
    const customerName = safeCustomerName(current);
    const results: BookingActionResult[] = [];
    let shouldClearSelectDateWorkflow = false;
    const buildResult = (
      base: Omit<BookingActionResult, 'evidenceId'>,
    ): BookingActionResult => buildBookingActionResult(scope.clinicId, base);

    for (const [index, segment] of segments.entries()) {
      const action = segment.action;
      if (action.capability === 'START_BOOKING') {
        const meetingType = current.bookingConfiguration.meetingTypes.find(
          (item) => item.id === action.input.meetingTypeRef,
        );
        if (!policy || !hasBookableTimings(policy) || !meetingType) {
          results.push(
            buildResult({
              turnId: lease.turnId,
              segmentId: segment.id,
              capability: 'START_BOOKING',
              status: 'POLICY_BLOCKED',
              ...(policy ? { bookingMode: policy.mode } : {}),
            }),
          );
          continue;
        }
        await tx.conversation.update({
          where: { id: scope.conversationId },
          data: {
            botContextJson: {
              flow: 'BUSINESS_WHATSAPP_V2',
              stage: 'SELECT_DATE',
              meetingTypeId: meetingType.id,
              updatedAt: current.observedAt.toISOString(),
            },
          },
        });
        results.push(
          buildResult({
            turnId: lease.turnId,
            segmentId: segment.id,
            capability: 'START_BOOKING',
            status: 'READY',
            meetingTypeId: meetingType.id,
            meetingTypeName: meetingType.name,
            timezone,
            bookingMode: policy.mode,
          }),
        );
        continue;
      }

      if (action.capability === 'CONFIRM_BOOKING') {
        if (!policy || !hasBookableTimings(policy) || !customerPhone) {
          results.push(
            buildResult({
              turnId: lease.turnId,
              segmentId: segment.id,
              capability: 'CONFIRM_BOOKING',
              status: 'POLICY_BLOCKED',
              ...(policy ? { bookingMode: policy.mode } : {}),
            }),
          );
          continue;
        }
        if (!customerName) {
          results.push(
            buildResult({
              turnId: lease.turnId,
              segmentId: segment.id,
              capability: 'CONFIRM_BOOKING',
              status: 'NEEDS_CUSTOMER_NAME',
              bookingMode: policy.mode,
            }),
          );
          continue;
        }
        const slot = current.offeredSlots.find(
          (item) => item.slotRef === action.input.slotRef,
        );
        const meetingType = slot
          ? current.bookingConfiguration.meetingTypes.find(
              (item) => item.id === slot.meetingTypeId,
            )
          : undefined;
        if (!slot || !meetingType) {
          results.push(
            buildResult({
              turnId: lease.turnId,
              segmentId: segment.id,
              capability: 'CONFIRM_BOOKING',
              status: 'SLOT_UNAVAILABLE',
              bookingMode: policy.mode,
            }),
          );
          continue;
        }
        // Serialize the duplicate check with every meeting mutation for this tenant.
        await tx.$queryRaw`SELECT id FROM clinics WHERE id = ${scope.clinicId}::uuid FOR UPDATE`;
        const existing = await tx.portfolioMeeting.findFirst({
          where: {
            clinicId: scope.clinicId,
            customerPhone,
            startsAt: new Date(slot.startsAt),
            status: { in: ['CONFIRMED', 'PENDING'] },
          },
        });
        if (
          existing &&
          (existing.status === 'CONFIRMED' || existing.status === 'PENDING')
        ) {
          const start = formatLocal(existing.startsAt, timezone);
          const end = formatLocal(existing.endsAt, timezone);
          results.push(
            buildResult({
              turnId: lease.turnId,
              segmentId: segment.id,
              capability: 'CONFIRM_BOOKING',
              status: 'ALREADY_BOOKED_BY_CUSTOMER',
              existingStatus: existing.status,
              meetingId: existing.id,
              meetingTypeId: existing.meetingTypeId,
              startsAt: existing.startsAt.toISOString(),
              endsAt: existing.endsAt.toISOString(),
              timezone,
              localDate: start.localDate,
              localStart: start.localTime,
              localEnd: end.localTime,
              bookingMode: policy.mode,
            }),
          );
          shouldClearSelectDateWorkflow = true;
          continue;
        }
        // Use registered contact data only within the tenant transaction.
        const contact = await tx.patient.findFirst({
          where: {
            clinicId: scope.clinicId,
            id: scope.contactId,
            deletedAt: null,
          },
          select: { email: true },
        });
        const email = z.email().max(254).safeParse(contact?.email);
        const customerEmail =
          email.success && !current.rawSourceWatermark ? email.data : undefined;
        // Only a specifically cited verified requirement is eligible.
        const purposes = customerRecallEvidence(current).filter(
          (fact) =>
            fact.field === 'requirement' &&
            fact.inquiryId !== null &&
            segment.evidenceRefs.includes(fact.evidenceId),
        );
        const candidatePurpose =
          purposes.length === 1 ? purposes[0]?.text : undefined;
        const purpose =
          candidatePurpose && candidatePurpose.length <= 500
            ? candidatePurpose
            : undefined;
        try {
          const meeting = await runWithSavepoint(
            tx,
            `v2_confirm_${String(index)}`,
            () =>
              meetingsService.requestInTransaction(
                tx,
                scope.clinicId,
                {
                  meetingTypeId: slot.meetingTypeId,
                  customerName,
                  customerPhone,
                  ...(customerEmail ? { customerEmail } : {}),
                  ...(purpose ? { purpose } : {}),
                  startsAt: slot.startsAt,
                  idempotencyKey: `v2-confirm:${lease.turnId}:${segment.id}`,
                },
                { customerAlreadyNotified: true, holdPending: true },
              ),
          );
          if (audit) {
            await audit.record(tx, {
              action: 'BUSINESS_MEETING_V2_REQUESTED',
              actorType: 'PATIENT',
              before: {},
              after: {
                meetingId: meeting.id,
                status: meeting.status,
                startsAt: meeting.startsAt.toISOString(),
                turnId: lease.turnId,
              },
              clinicId: scope.clinicId,
              entityId: meeting.id,
              entityType: 'BusinessMeeting',
              requestId: lease.turnId,
            });
          }
          const startLocal = formatLocal(meeting.startsAt, timezone);
          const endLocal = formatLocal(meeting.endsAt, timezone);
          results.push(
            buildResult({
              turnId: lease.turnId,
              segmentId: segment.id,
              capability: 'CONFIRM_BOOKING',
              status:
                meeting.status === 'CONFIRMED'
                  ? 'CONFIRMED'
                  : 'PENDING_OWNER_APPROVAL',
              meetingId: meeting.id,
              meetingTypeId: meeting.meetingTypeId,
              meetingTypeName: meetingType.name,
              startsAt: meeting.startsAt.toISOString(),
              endsAt: meeting.endsAt.toISOString(),
              timezone,
              localDate: startLocal.localDate,
              localStart: startLocal.localTime,
              localEnd: endLocal.localTime,
              bookingMode: policy.mode,
            }),
          );
          shouldClearSelectDateWorkflow = true;
        } catch (error) {
          if (!isBookingCollisionError(error)) throw error;
          results.push(
            buildResult({
              turnId: lease.turnId,
              segmentId: segment.id,
              capability: 'CONFIRM_BOOKING',
              status: 'SLOT_UNAVAILABLE',
              meetingTypeId: slot.meetingTypeId,
              meetingTypeName: meetingType.name,
              timezone,
              localDate: slot.localDate,
              localStart: slot.localTime,
              bookingMode: policy.mode,
            }),
          );
        }
        continue;
      }

      if (action.capability === 'CANCEL_BOOKING') {
        if (!customerPhone) {
          results.push(
            buildResult({
              turnId: lease.turnId,
              segmentId: segment.id,
              capability: 'CANCEL_BOOKING',
              status: 'POLICY_BLOCKED',
            }),
          );
          continue;
        }
        try {
          const cancelled = await runWithSavepoint(
            tx,
            `v2_cancel_${String(index)}`,
            () =>
              meetingsService.cancelForCustomer(
                tx,
                scope.clinicId,
                customerPhone,
                action.input.meetingRef,
                { customerAlreadyNotified: true },
              ),
          );
          if (cancelled.changed && audit) {
            await audit.record(tx, {
              action: 'BUSINESS_MEETING_CUSTOMER_CANCELLED',
              actorType: 'PATIENT',
              before: { meetingId: action.input.meetingRef },
              after: {
                meetingId: cancelled.meeting.id,
                status: cancelled.meeting.status,
                turnId: lease.turnId,
              },
              clinicId: scope.clinicId,
              entityId: cancelled.meeting.id,
              entityType: 'BusinessMeeting',
              requestId: lease.turnId,
            });
          }
          const startLocal = formatLocal(cancelled.meeting.startsAt, timezone);
          const endLocal = formatLocal(cancelled.meeting.endsAt, timezone);
          results.push(
            buildResult({
              turnId: lease.turnId,
              segmentId: segment.id,
              capability: 'CANCEL_BOOKING',
              status: 'CANCELLED',
              meetingId: cancelled.meeting.id,
              meetingTypeId: cancelled.meeting.meetingTypeId,
              startsAt: cancelled.meeting.startsAt.toISOString(),
              endsAt: cancelled.meeting.endsAt.toISOString(),
              timezone,
              localDate: startLocal.localDate,
              localStart: startLocal.localTime,
              localEnd: endLocal.localTime,
            }),
          );
          shouldClearSelectDateWorkflow = true;
        } catch (error) {
          if (
            !(error instanceof NotFoundException) &&
            !(error instanceof ConflictException)
          )
            throw error;
          results.push(
            buildResult({
              turnId: lease.turnId,
              segmentId: segment.id,
              capability: 'CANCEL_BOOKING',
              status:
                error instanceof NotFoundException
                  ? 'NOT_FOUND'
                  : 'POLICY_BLOCKED',
            }),
          );
        }
        continue;
      }

      if (action.capability === 'RESCHEDULE_BOOKING') {
        if (
          policy?.mode !== 'INSTANT' ||
          !hasBookableTimings(policy) ||
          !customerPhone
        ) {
          results.push(
            buildResult({
              turnId: lease.turnId,
              segmentId: segment.id,
              capability: 'RESCHEDULE_BOOKING',
              status: 'POLICY_BLOCKED',
              ...(policy ? { bookingMode: policy.mode } : {}),
            }),
          );
          continue;
        }
        const slot = current.offeredSlots.find(
          (item) => item.slotRef === action.input.slotRef,
        );
        if (!slot) {
          results.push(
            buildResult({
              turnId: lease.turnId,
              segmentId: segment.id,
              capability: 'RESCHEDULE_BOOKING',
              status: 'SLOT_UNAVAILABLE',
              previousMeetingId: action.input.meetingRef,
              bookingMode: policy.mode,
            }),
          );
          continue;
        }
        const previous = current.customerMeetings.find(
          (item) => item.id === action.input.meetingRef,
        );
        if (previous?.meetingTypeId !== slot.meetingTypeId) {
          results.push(
            buildResult({
              turnId: lease.turnId,
              segmentId: segment.id,
              capability: 'RESCHEDULE_BOOKING',
              status: previous ? 'SLOT_UNAVAILABLE' : 'NOT_FOUND',
              previousMeetingId: action.input.meetingRef,
              bookingMode: policy.mode,
            }),
          );
          continue;
        }
        try {
          const rescheduled = await runWithSavepoint(
            tx,
            `v2_reschedule_${String(index)}`,
            () =>
              meetingsService.rescheduleInTransaction(
                tx,
                scope.clinicId,
                action.input.meetingRef,
                {
                  startsAt: slot.startsAt,
                  idempotencyKey: `v2-reschedule:${lease.turnId}:${segment.id}`,
                },
                { kind: 'CUSTOMER', phone: customerPhone },
                { customerAlreadyNotified: true },
              ),
          );
          if (rescheduled.changed && audit) {
            await audit.record(tx, {
              action: 'BUSINESS_MEETING_CUSTOMER_RESCHEDULED',
              actorType: 'PATIENT',
              before: { meetingId: action.input.meetingRef },
              after: {
                meetingId: rescheduled.meeting.id,
                status: rescheduled.meeting.status,
                startsAt: rescheduled.meeting.startsAt.toISOString(),
                turnId: lease.turnId,
              },
              clinicId: scope.clinicId,
              entityId: rescheduled.meeting.id,
              entityType: 'BusinessMeeting',
              requestId: lease.turnId,
            });
          }
          const startLocal = formatLocal(
            rescheduled.meeting.startsAt,
            timezone,
          );
          const endLocal = formatLocal(rescheduled.meeting.endsAt, timezone);
          results.push(
            buildResult({
              turnId: lease.turnId,
              segmentId: segment.id,
              capability: 'RESCHEDULE_BOOKING',
              status:
                rescheduled.meeting.status === 'CONFIRMED'
                  ? 'RESCHEDULED'
                  : 'PENDING_OWNER_APPROVAL',
              meetingId: rescheduled.meeting.id,
              previousMeetingId: action.input.meetingRef,
              meetingTypeId: rescheduled.meeting.meetingTypeId,
              startsAt: rescheduled.meeting.startsAt.toISOString(),
              endsAt: rescheduled.meeting.endsAt.toISOString(),
              timezone,
              localDate: startLocal.localDate,
              localStart: startLocal.localTime,
              localEnd: endLocal.localTime,
              bookingMode: policy.mode,
            }),
          );
          shouldClearSelectDateWorkflow = true;
        } catch (error) {
          if (error instanceof NotFoundException) {
            results.push(
              buildResult({
                turnId: lease.turnId,
                segmentId: segment.id,
                capability: 'RESCHEDULE_BOOKING',
                status: 'NOT_FOUND',
                previousMeetingId: action.input.meetingRef,
                bookingMode: policy.mode,
              }),
            );
            continue;
          }
          if (!isBookingCollisionError(error)) throw error;
          results.push(
            buildResult({
              turnId: lease.turnId,
              segmentId: segment.id,
              capability: 'RESCHEDULE_BOOKING',
              status: 'SLOT_UNAVAILABLE',
              previousMeetingId: action.input.meetingRef,
              meetingTypeId: slot.meetingTypeId,
              localDate: slot.localDate,
              localStart: slot.localTime,
              timezone,
              bookingMode: policy.mode,
            }),
          );
        }
      }
    }

    if (
      shouldClearSelectDateWorkflow &&
      !segments.some((segment) => segment.action.capability === 'START_BOOKING')
    ) {
      await tx.conversation.updateMany({
        where: {
          id: scope.conversationId,
          clinicId: scope.clinicId,
          botContextJson: { path: ['flow'], equals: 'BUSINESS_WHATSAPP_V2' },
        },
        data: {
          botContextJson: createConversationContext(current.observedAt),
        },
      });
    }

    const after = await new ContextBuilder(database.client).buildInTransaction(
      tx,
      scope,
      lease,
    );
    if (after.status !== 'READY')
      throw new Error('TURN_ACTION_CONTEXT_BLOCKED');
    const prevSegments =
      existingTurn.segments &&
      typeof existingTurn.segments === 'object' &&
      !Array.isArray(existingTurn.segments)
        ? existingTurn.segments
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
            'booking',
            results,
          ),
          actionResults: results,
        },
      },
    });
    return { actionResults: results, postActionRevisions: after.revisions };
  });
}

export async function validateBookingActionResults(
  tx: Prisma.TransactionClient,
  clinicId: string,
  turnId: string,
  results: readonly BookingActionResult[],
): Promise<boolean> {
  if (!results.length) return true;
  const seen = new Set<string>();
  for (const raw of results) {
    const parsed = bookingActionResultSchema.safeParse(raw);
    if (!parsed.success) return false;
    const { evidenceId, ...rest } = parsed.data;
    if (
      seen.has(evidenceId) ||
      rest.turnId !== turnId ||
      evidenceId !== actionEvidenceId(clinicId, rest)
    )
      return false;
    seen.add(evidenceId);
    if (
      rest.status === 'ALREADY_BOOKED_BY_CUSTOMER' &&
      (!rest.meetingId || !rest.existingStatus)
    )
      return false;
    if (
      rest.meetingId &&
      [
        'CONFIRMED',
        'PENDING_OWNER_APPROVAL',
        'ALREADY_BOOKED_BY_CUSTOMER',
        'CANCELLED',
        'RESCHEDULED',
      ].includes(rest.status)
    ) {
      const meeting = await tx.portfolioMeeting.findFirst({
        where: { clinicId, id: rest.meetingId },
        select: { status: true, startsAt: true, endsAt: true },
      });
      if (!meeting) return false;
      const expectedStatus =
        rest.status === 'ALREADY_BOOKED_BY_CUSTOMER'
          ? rest.existingStatus
          : rest.status === 'CONFIRMED' || rest.status === 'RESCHEDULED'
            ? 'CONFIRMED'
            : rest.status === 'PENDING_OWNER_APPROVAL'
              ? 'PENDING'
              : 'CANCELLED';
      if (
        meeting.status !== expectedStatus ||
        (rest.startsAt && meeting.startsAt.toISOString() !== rest.startsAt) ||
        (rest.endsAt && meeting.endsAt.toISOString() !== rest.endsAt)
      )
        return false;
    }
  }
  return true;
}

function formatTime12h(iso: string, timezone: string): string {
  return new Intl.DateTimeFormat('en-US', {
    timeZone: timezone,
    hour: 'numeric',
    minute: '2-digit',
    hour12: true,
  }).format(new Date(iso));
}

export function bookingActionProjection(result: BookingActionResult) {
  const localTimes12h =
    result.startsAt && result.endsAt && result.timezone
      ? {
          localStart12h: formatTime12h(result.startsAt, result.timezone),
          localEnd12h: formatTime12h(result.endsAt, result.timezone),
        }
      : {};
  return {
    ...result,
    ...localTimes12h,
    confirmed:
      result.status === 'CONFIRMED' ||
      result.status === 'RESCHEDULED' ||
      (result.status === 'ALREADY_BOOKED_BY_CUSTOMER' &&
        result.existingStatus === 'CONFIRMED'),
    pendingOwnerApproval:
      result.status === 'PENDING_OWNER_APPROVAL' ||
      (result.status === 'ALREADY_BOOKED_BY_CUSTOMER' &&
        result.existingStatus === 'PENDING'),
  };
}
