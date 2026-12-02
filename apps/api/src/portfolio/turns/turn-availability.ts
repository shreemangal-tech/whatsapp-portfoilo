import { createHash } from 'node:crypto';
import { z } from 'zod';
import { BadRequestException } from '@nestjs/common';
import type { Prisma } from '@clinic/database';
import {
  businessBookingPolicySchema,
  hasBookableTimings,
  type BusinessBookingPolicy,
} from '@clinic/contracts';
import type { DatabaseService } from '../../database/database.service.js';
import { withTenantTransaction } from '../../database/tenant-transaction-context.js';
import {
  checkAvailability,
  PortfolioMeetingsService,
} from '../portfolio-meetings.service.js';
import { ContextBuilder } from './context-builder.js';
import { assertCurrentLease, type TurnLease } from './durable-turn-store.js';
import { areTurnRevisionsEqual, type TurnRevision } from './turn-foundation.js';
import type { TurnScope } from './turn-scope.js';
import type { validateAnalysis } from './analysis-contract.js';
import {
  calendarOfferChoices,
  type CalendarOffer,
} from './turn-calendar-offers.js';
import type { BookingActionResult } from './turn-booking-actions.js';
import type { ReadyTurnContext } from './turn-model-context.js';

// Evidence still requires a fresh, exact calendar re-read before use.
const AVAILABILITY_TTL_MS = 120_000;

interface AvailabilityRequest {
  segmentId: string;
  meetingTypeId: string;
  date: string;
  preferredTime?: string | undefined;
}

const requestedTimeCheckSchema = z.strictObject({
  requestedLocalTime: z.string().regex(/^(?:[01]\d|2[0-3]):[0-5]\d$/u),
  available: z.boolean(),
  reason: z.enum([
    'AVAILABLE',
    'ALREADY_BOOKED_BY_OTHER',
    'ALREADY_BOOKED_BY_THIS_CUSTOMER',
    'OVERLAPS_OWN_APPOINTMENT',
    'OUTSIDE_HOURS',
    'PAST_OR_NOTICE_WINDOW',
    'CLOSED_DAY',
    'NOT_ON_SLOT_GRID',
    'AMBIGUOUS_LOCAL_TIME',
  ]),
  matchingStartsAt: z.iso.datetime().optional(),
  existingStatus: z.enum(['CONFIRMED', 'PENDING']).optional(),
  closestStartsAt: z.array(z.iso.datetime()).max(3),
});

type RequestedTimeCheck = z.infer<typeof requestedTimeCheckSchema>;

export const availabilityReadSchema = z.strictObject({
  evidenceId: z.string(),
  turnId: z.uuid(),
  segmentId: z.string().min(1),
  capability: z.literal('READ_AVAILABILITY'),
  meetingTypeId: z.uuid(),
  meetingTypeName: z.string().min(1).max(100).optional(),
  date: z.iso.date(),
  timezone: z.string().min(1),
  slots: z.array(z.iso.datetime()).max(208),
  observedAt: z.iso.datetime(),
  expiresAt: z.iso.datetime(),
  requestedTimeCheck: requestedTimeCheckSchema.optional(),
});
export type AvailabilityRead = z.infer<typeof availabilityReadSchema>;
function evidenceId(
  clinicId: string,
  value: Omit<AvailabilityRead, 'evidenceId'>,
) {
  return (
    'availability:' +
    createHash('sha256')
      .update(JSON.stringify([clinicId, value]))
      .digest('hex')
  );
}

/** Public calendar read only. A proposal cannot reserve or confirm a slot. */
export async function readTurnAvailability(
  database: DatabaseService,
  scope: TurnScope,
  lease: TurnLease,
  analysis: ReturnType<typeof validateAnalysis>,
  expected: TurnRevision,
  actionResults: readonly BookingActionResult[] = [],
): Promise<AvailabilityRead[]> {
  const requests = analysis.accepted.filter(
    (segment) => segment.action.capability === 'READ_AVAILABILITY',
  );
  const alternatives = collisionAvailabilityRequests(actionResults);
  if (!requests.length && !alternatives.length) return [];
  return withTenantTransaction(database.client, scope.clinicId, async (tx) => {
    const context = await new ContextBuilder(
      database.client,
    ).buildInTransaction(tx, scope, lease);
    if (
      context.status !== 'READY' ||
      context.runtimePin?.engineVersion !== 2 ||
      context.runtimePin.phase !== 'ACTIVE' ||
      !areTurnRevisionsEqual(expected, context.revisions) ||
      !context.bookingConfiguration.policy ||
      !hasBookableTimings(context.bookingConfiguration.policy)
    )
      return [];
    return readAvailabilityRequests(database, tx, scope, lease, context, [
      ...requests.flatMap((segment) =>
        segment.action.capability === 'READ_AVAILABILITY'
          ? [
              {
                segmentId: segment.id,
                meetingTypeId: segment.action.input.meetingTypeRef,
                date: segment.action.input.date,
                preferredTime: segment.action.input.preferredTime,
              },
            ]
          : [],
      ),
      ...alternatives,
    ]);
  });
}

/** Derive alternative reads solely from committed, server-generated collision results. */
export function collisionAvailabilityRequests(
  results: readonly BookingActionResult[],
): AvailabilityRequest[] {
  return results.flatMap((result) =>
    result.status === 'SLOT_UNAVAILABLE' &&
    result.meetingTypeId &&
    result.localDate
      ? [
          {
            segmentId: result.segmentId,
            meetingTypeId: result.meetingTypeId,
            date: result.localDate,
            ...(result.localStart &&
            /^(?:[01]\d|2[0-3]):[0-5]\d$/u.test(result.localStart)
              ? { preferredTime: result.localStart }
              : {}),
          },
        ]
      : [],
  );
}

/** Rank actual open slots by distance in the business's local clock. */
export function closestOpenSlots(
  slots: readonly string[],
  timezone: string,
  preferredTime: string,
): string[] {
  const minute = (time: string) =>
    Number(time.slice(0, 2)) * 60 + Number(time.slice(3, 5));
  const target = minute(preferredTime);
  const formatter = new Intl.DateTimeFormat('en-GB', {
    timeZone: timezone,
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  });
  return [...slots]
    .sort((a, b) => {
      const distance = (slot: string) =>
        Math.abs(minute(formatter.format(new Date(slot))) - target);
      return distance(a) - distance(b) || Date.parse(a) - Date.parse(b);
    })
    .slice(0, 3);
}

/** Diagnose the requested local time without exposing another customer's data. */
export async function diagnoseRequestedTime(
  tx: Prisma.TransactionClient,
  clinicId: string,
  contactId: string,
  policy: BusinessBookingPolicy,
  request: AvailabilityRequest,
  slots: readonly string[],
  now: Date,
): Promise<RequestedTimeCheck | undefined> {
  const preferredTime = request.preferredTime;
  if (!preferredTime) return undefined;
  const type = policy.meetingTypes.find(
    (item) => item.active && item.id === request.meetingTypeId,
  );
  const closestStartsAt = closestOpenSlots(
    slots,
    policy.timezone,
    preferredTime,
  );
  const result = (
    reason: RequestedTimeCheck['reason'],
    matchingStartsAt?: string,
    existingStatus?: 'CONFIRMED' | 'PENDING',
  ): RequestedTimeCheck => ({
    requestedLocalTime: preferredTime,
    available: reason === 'AVAILABLE',
    reason,
    ...(matchingStartsAt ? { matchingStartsAt } : {}),
    ...(existingStatus ? { existingStatus } : {}),
    closestStartsAt,
  });
  const utc = Date.parse(`${request.date}T00:00:00Z`);
  const formatter = new Intl.DateTimeFormat('en-CA', {
    timeZone: policy.timezone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
    weekday: 'short',
  });
  const candidates: Date[] = [];
  let weekday = -1;
  for (
    let timestamp = utc - 14 * 3_600_000;
    timestamp < utc + 38 * 3_600_000;
    timestamp += 60_000
  ) {
    const instant = new Date(timestamp);
    const parts = Object.fromEntries(
      formatter.formatToParts(instant).map((part) => [part.type, part.value]),
    );
    if (
      !parts.year ||
      !parts.month ||
      !parts.day ||
      !parts.hour ||
      !parts.minute
    )
      continue;
    if (`${parts.year}-${parts.month}-${parts.day}` !== request.date) continue;
    weekday = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].indexOf(
      parts.weekday ?? '',
    );
    if (`${parts.hour}:${parts.minute}` === preferredTime)
      candidates.push(instant);
  }
  if (
    policy.closedDates.includes(request.date) ||
    !policy.weeklyHours.some(
      (day) => day.weekday === weekday && day.windows.length > 0,
    )
  )
    return result('CLOSED_DAY');
  if (candidates.length > 1) return result('AMBIGUOUS_LOCAL_TIME');
  const startsAt = candidates[0];
  if (!startsAt || !type) return result('OUTSIDE_HOURS');
  if (slots.includes(startsAt.toISOString()))
    return result('AVAILABLE', startsAt.toISOString());
  if (
    startsAt <= now ||
    startsAt.getTime() < now.getTime() + policy.minimumNoticeMinutes * 60_000 ||
    startsAt.getTime() > now.getTime() + policy.maximumAdvanceDays * 86_400_000
  )
    return result('PAST_OR_NOTICE_WINDOW');
  const endsAt = new Date(startsAt.getTime() + type.durationMinutes * 60_000);
  try {
    checkAvailability(policy, startsAt, endsAt, now);
  } catch (error) {
    if (error instanceof BadRequestException) return result('OUTSIDE_HOURS');
    throw error;
  }
  if (startsAt.getTime() % (15 * 60_000) !== 0)
    return result('NOT_ON_SLOT_GRID');
  const contact = await tx.patient.findFirst({
    where: { clinicId, id: contactId, deletedAt: null },
    select: { whatsappE164: true },
  });
  if (!contact) throw new Error('TURN_READ_CONTACT_UNAVAILABLE');
  const own = await tx.portfolioMeeting.findFirst({
    where: {
      clinicId,
      customerPhone: contact.whatsappE164,
      startsAt,
      status: { in: ['CONFIRMED', 'PENDING'] },
    },
    select: { status: true },
  });
  if (own?.status === 'CONFIRMED' || own?.status === 'PENDING')
    return result('ALREADY_BOOKED_BY_THIS_CUSTOMER', undefined, own.status);
  const conflict = await tx.portfolioMeeting.findFirst({
    where: {
      clinicId,
      status: { in: ['CONFIRMED', 'PENDING'] },
      reservedStartsAt: {
        lt: new Date(endsAt.getTime() + policy.bufferAfterMinutes * 60_000),
      },
      reservedEndsAt: {
        gt: new Date(startsAt.getTime() - policy.bufferBeforeMinutes * 60_000),
      },
    },
    select: { customerPhone: true },
  });
  // A changed calendar between reads must never produce a fabricated reason.
  if (!conflict) throw new Error('TURN_AVAILABILITY_CHANGED');
  return result(
    conflict.customerPhone === contact.whatsappE164
      ? 'OVERLAPS_OWN_APPOINTMENT'
      : 'ALREADY_BOOKED_BY_OTHER',
  );
}

/** Internal non-mutating calendar operation; never restores an action receipt.
 * Recovery passes only source-bound requests from the authorized journal.
 */
export async function readAvailabilityRequests(
  database: DatabaseService,
  tx: Prisma.TransactionClient,
  scope: TurnScope,
  lease: TurnLease,
  context: ReadyTurnContext,
  requests: readonly AvailabilityRequest[],
): Promise<AvailabilityRead[]> {
  if (
    context.turnId !== lease.turnId ||
    context.revisions.leaseFence !== lease.fence.toString()
  )
    throw new Error('TURN_READ_SCOPE_MISMATCH');
  if (
    !requests.length ||
    !context.bookingConfiguration.policy ||
    !hasBookableTimings(context.bookingConfiguration.policy)
  )
    return [];
  if (
    requests.some(
      (request) =>
        !context.bookingConfiguration.meetingTypes.some(
          (type) => type.id === request.meetingTypeId,
        ),
    )
  )
    return [];
  await assertCurrentLease(tx, scope, lease);
  const [clock] = await tx.$queryRaw<
    { now: Date }[]
  >`SELECT clock_timestamp() AS now`;
  if (!clock) throw new Error('CONTEXT_CLOCK_UNAVAILABLE');
  const now = clock.now;
  const result: AvailabilityRead[] = [];
  for (const request of requests) {
    const slots = await new PortfolioMeetingsService(database).slots(
      scope.clinicId,
      { meetingTypeId: request.meetingTypeId, date: request.date },
      tx,
      now,
    );
    const requestedTimeCheck = await diagnoseRequestedTime(
      tx,
      scope.clinicId,
      scope.contactId,
      context.bookingConfiguration.policy,
      request,
      slots,
      now,
    );
    const value: Omit<AvailabilityRead, 'evidenceId'> = {
      turnId: lease.turnId,
      segmentId: request.segmentId,
      capability: 'READ_AVAILABILITY',
      meetingTypeId: request.meetingTypeId,
      meetingTypeName: context.bookingConfiguration.meetingTypes.find(
        (type) => type.id === request.meetingTypeId,
      )?.name,
      date: request.date,
      timezone: context.bookingConfiguration.timezone,
      slots,
      observedAt: now.toISOString(),
      expiresAt: new Date(now.getTime() + AVAILABILITY_TTL_MS).toISOString(),
      ...(requestedTimeCheck ? { requestedTimeCheck } : {}),
    };
    result.push(
      availabilityReadSchema.parse({
        evidenceId: evidenceId(scope.clinicId, value),
        ...value,
      }),
    );
  }
  const turn = await tx.conversationTurn.findFirstOrThrow({
    where: { ...scope, id: lease.turnId },
    select: { segments: true },
  });
  const prior =
    turn.segments &&
    typeof turn.segments === 'object' &&
    !Array.isArray(turn.segments)
      ? turn.segments
      : {};
  await tx.conversationTurn.update({
    where: { id: lease.turnId },
    data: { segments: { ...prior, readResults: result } },
  });
  await assertCurrentLease(tx, scope, lease);
  return result;
}

/** Exact offered choices must all remain open. A read without displayed choices
 * may make an aggregate or no-availability claim: retain the complete snapshot.
 */
export function availabilityStillValid(
  observed: readonly string[],
  live: readonly string[],
  offered: readonly string[],
): boolean {
  if (!offered.length) return JSON.stringify(observed) === JSON.stringify(live);
  const observedSet = new Set(observed);
  const liveSet = new Set(live);
  return offered.every((slot) => observedSet.has(slot) && liveSet.has(slot));
}

/** Re-read under the caller's commit/send transaction; stored digests alone grant nothing. */
export async function validateAvailabilityReads(
  database: DatabaseService,
  tx: Prisma.TransactionClient,
  clinicId: string,
  turnId: string,
  reads: readonly AvailabilityRead[],
  offers: readonly CalendarOffer[] = [],
): Promise<boolean> {
  if (!reads.length) return true;
  const calendar = await tx.portfolioCalendar.findUnique({
    where: { clinicId },
  });
  const policy = businessBookingPolicySchema.safeParse(calendar?.policyJson);
  if (!policy.success || !hasBookableTimings(policy.data)) return false;
  const clock = await tx.$queryRaw<
    { now: Date }[]
  >`SELECT clock_timestamp() AS now`;
  const now = clock[0]?.now;
  if (!now) return false;
  const seen = new Set<string>();
  for (const raw of reads) {
    const parsed = availabilityReadSchema.safeParse(raw);
    if (!parsed.success) return false;
    const { evidenceId: id, ...value } = parsed.data;
    const observed = Date.parse(value.observedAt),
      expiry = Date.parse(value.expiresAt);
    if (
      seen.has(id) ||
      value.turnId !== turnId ||
      id !== evidenceId(clinicId, value) ||
      value.timezone !== policy.data.timezone ||
      observed > now.getTime() ||
      expiry <= now.getTime() ||
      expiry - observed !== AVAILABILITY_TTL_MS ||
      !policy.data.meetingTypes.some(
        (type) =>
          type.active &&
          type.id === value.meetingTypeId &&
          (value.meetingTypeName === undefined ||
            type.name === value.meetingTypeName),
      )
    )
      return false;
    seen.add(id);
    const slots = await new PortfolioMeetingsService(database).slots(
      clinicId,
      { meetingTypeId: value.meetingTypeId, date: value.date },
      tx,
      now,
    );
    const offered = offers
      .filter((offer) => offer.readEvidenceId === id)
      .map((offer) => offer.startsAt);
    if (!availabilityStillValid(value.slots, slots, offered)) return false;
    if (value.requestedTimeCheck) {
      const turn = await tx.conversationTurn.findFirst({
        where: { clinicId, id: turnId },
        select: { contactId: true },
      });
      if (!turn) return false;
      const diagnosis = await diagnoseRequestedTime(
        tx,
        clinicId,
        turn.contactId,
        policy.data,
        {
          segmentId: value.segmentId,
          meetingTypeId: value.meetingTypeId,
          date: value.date,
          preferredTime: value.requestedTimeCheck.requestedLocalTime,
        },
        slots,
        now,
      );
      if (
        JSON.stringify(diagnosis) !== JSON.stringify(value.requestedTimeCheck)
      )
        return false;
    }
  }
  return true;
}

/** Model projection of public read evidence; no customer or reservation identities. */
export function availabilityReadProjection(
  read: AvailabilityRead,
  scope?: Pick<TurnScope, 'clinicId' | 'conversationId'>,
) {
  const choices = new Map(
    (scope ? calendarOfferChoices(scope, [read]) : []).map((choice) => [
      choice.startsAt,
      choice,
    ]),
  );
  const date = new Intl.DateTimeFormat('en-CA', {
    timeZone: read.timezone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  });
  const time = new Intl.DateTimeFormat('en-GB', {
    timeZone: read.timezone,
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  });
  return {
    ...read,
    reservationCreated: false,
    requestedTimeCheck: read.requestedTimeCheck
      ? {
          ...read.requestedTimeCheck,
          matchingSlotRef: read.requestedTimeCheck.matchingStartsAt
            ? choices.get(read.requestedTimeCheck.matchingStartsAt)?.slotRef
            : undefined,
          closestSlotRefs: read.requestedTimeCheck.closestStartsAt.flatMap(
            (slot) => {
              const ref = choices.get(slot)?.slotRef;
              return ref ? [ref] : [];
            },
          ),
        }
      : undefined,
    localSlots: read.slots.map((startsAt) => ({
      startsAt,
      localDate: date.format(new Date(startsAt)),
      localTime: time.format(new Date(startsAt)),
      ...(choices.has(startsAt)
        ? {
            slotRef: choices.get(startsAt)?.slotRef,
            displayText: choices.get(startsAt)?.displayText,
          }
        : {}),
    })),
  };
}
