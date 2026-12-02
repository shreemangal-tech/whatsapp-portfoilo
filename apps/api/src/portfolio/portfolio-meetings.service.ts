import { createHash } from 'node:crypto';
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { z } from 'zod';
import {
  businessBookingPolicySchema,
  type BusinessBookingPolicy,
} from '@clinic/contracts';
import type { PortfolioMeetingModel, Prisma } from '@clinic/database';
import { DatabaseService } from '../database/database.service.js';
import { recordPortfolioMeetingTransition } from './portfolio-meeting-outbox.js';

const requestSchema = z
  .object({
    meetingTypeId: z.uuid(),
    customerName: z.string().trim().min(1).max(120),
    customerEmail: z.email().max(254).optional(),
    purpose: z.string().trim().min(1).max(500).optional(),
    customerPhone: z
      .string()
      .trim()
      .regex(
        /^\+[1-9]\d{6,14}$/,
        'Use an international number such as +14155550100.',
      ),
    startsAt: z.iso.datetime({ offset: true }),
    idempotencyKey: z.string().trim().min(8).max(128),
  })
  .strict();
const rescheduleSchema = requestSchema.pick({
  startsAt: true,
  idempotencyKey: true,
});
const decisionSchema = z.enum(['CONFIRMED', 'REJECTED', 'CANCELLED']);
const slotsQuerySchema = z
  .object({ meetingTypeId: z.uuid(), date: z.iso.date() })
  .strict();
const listQuerySchema = z.strictObject({
  status: z.enum(['PENDING', 'CONFIRMED', 'REJECTED', 'CANCELLED']).optional(),
  upcoming: z.enum(['true', 'false']).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(100),
});
const formatterCache = new Map<string, Intl.DateTimeFormat>();
function localParts(date: Date, timezone: string) {
  let formatter = formatterCache.get(timezone);
  if (!formatter) {
    formatter = new Intl.DateTimeFormat('en-US', {
      timeZone: timezone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23',
      weekday: 'short',
    });
    formatterCache.set(timezone, formatter);
  }
  const parts = Object.fromEntries(
    formatter.formatToParts(date).map((part) => [part.type, part.value]),
  );
  const weekday = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].indexOf(
    parts.weekday ?? '',
  );
  if (!parts.year || !parts.month || !parts.day) {
    throw new Error('Could not format the local meeting date.');
  }
  return {
    weekday,
    minute: Number(parts.hour) * 60 + Number(parts.minute),
    date: `${parts.year}-${parts.month}-${parts.day}`,
  };
}
export function checkAvailability(
  policy: BusinessBookingPolicy,
  startsAt: Date,
  endsAt: Date,
  now: Date,
  existingConfirmedMeeting = false,
) {
  // Existing confirmed reservations must respect operating hours, not the
  // lead-time/advance-window rules intended only for new bookings.
  if (
    startsAt.getTime() % 60_000 !== 0 ||
    (!existingConfirmedMeeting &&
      (startsAt <= now ||
        startsAt.getTime() <
          now.getTime() + policy.minimumNoticeMinutes * 60_000 ||
        startsAt.getTime() >
          now.getTime() + policy.maximumAdvanceDays * 86_400_000))
  ) {
    throw new BadRequestException('Meeting is outside the booking window.');
  }
  const start = localParts(startsAt, policy.timezone);
  // The end is exclusive; a meeting may finish exactly at midnight.
  const end = localParts(new Date(endsAt.getTime() - 1), policy.timezone);
  const endMinute = end.minute + 1;
  if (
    start.date !== end.date ||
    policy.closedDates.includes(start.date) ||
    endMinute - start.minute !==
      (endsAt.getTime() - startsAt.getTime()) / 60_000
  ) {
    throw new BadRequestException(
      'Meeting crosses a local clock change or falls outside the booking day.',
    );
  }
  const day = policy.weeklyHours.find((item) => item.weekday === start.weekday);
  if (
    !day?.windows.some(
      (window) =>
        start.minute >= window.startMinute && endMinute <= window.endMinute,
    ) ||
    day.breaks.some(
      (pause) =>
        start.minute < pause.endMinute && endMinute > pause.startMinute,
    )
  ) {
    throw new BadRequestException(
      'Meeting is outside available working hours.',
    );
  }
}
function isCollision(error: unknown): boolean {
  if (typeof error !== 'object' || error === null) return false;
  const value = error as {
    code?: string;
    meta?: { code?: string };
    message?: string;
  };
  return (
    value.code === 'P2002' ||
    value.code === '23P01' ||
    value.meta?.code === '23P01' ||
    /exclusion constraint|portfolio_meetings_no_(?:confirmed_)?overlap/i.test(
      value.message ?? '',
    )
  );
}

@Injectable()
export class PortfolioMeetingsService {
  constructor(private readonly database: DatabaseService) {}

  async list(clinicId: string, rawQuery: unknown = {}) {
    const parsed = listQuerySchema.safeParse(rawQuery);
    if (!parsed.success)
      throw new BadRequestException(z.flattenError(parsed.error));
    return this.database.client.portfolioMeeting.findMany({
      where: {
        clinicId,
        ...(parsed.data.status ? { status: parsed.data.status } : {}),
        ...(parsed.data.upcoming === undefined
          ? {}
          : {
              startsAt:
                parsed.data.upcoming === 'true'
                  ? { gte: new Date() }
                  : { lt: new Date() },
            }),
      },
      orderBy: { startsAt: parsed.data.upcoming === 'false' ? 'desc' : 'asc' },
      include: {
        notices: {
          select: {
            kind: true,
            status: true,
            lastError: true,
            scheduledFor: true,
          },
          orderBy: { scheduledFor: 'asc' },
        },
      },
      take: parsed.data.limit,
    });
  }

  async slots(
    clinicId: string,
    raw: unknown,
    transaction?: Prisma.TransactionClient,
    observedAt?: Date,
  ) {
    return PortfolioMeetingsService.slotsInTransaction(
      transaction ?? this.database.client,
      clinicId,
      raw,
      observedAt,
    );
  }

  static async slotsInTransaction(
    client: Prisma.TransactionClient,
    clinicId: string,
    raw: unknown,
    observedAt?: Date,
  ) {
    const parsed = slotsQuerySchema.safeParse(raw);
    if (!parsed.success)
      throw new BadRequestException(z.flattenError(parsed.error));
    const { meetingTypeId, date } = parsed.data;
    const calendar = await client.portfolioCalendar.findUnique({
      where: { clinicId },
    });
    if (!calendar) return [];
    const policy = businessBookingPolicySchema.parse(calendar.policyJson);
    const type = policy.meetingTypes.find(
      (item) => item.id === meetingTypeId && item.active,
    );
    if (
      !type ||
      policy.mode === 'REQUEST_ONLY' ||
      policy.closedDates.includes(date)
    )
      return [];
    const startUtc = new Date(`${date}T00:00:00.000Z`);
    if (Number.isNaN(startUtc.getTime()))
      throw new BadRequestException('Invalid date.');
    // Search the full possible timezone-offset envelope; localParts filters the requested date.
    const from = new Date(startUtc.getTime() - 14 * 3_600_000);
    const until = new Date(startUtc.getTime() + 38 * 3_600_000);
    const busy = await client.portfolioMeeting.findMany({
      where: {
        clinicId,
        status: { in: ['CONFIRMED', 'PENDING'] },
        reservedStartsAt: {
          lt: new Date(
            until.getTime() +
              (type.durationMinutes + policy.bufferAfterMinutes) * 60_000,
          ),
        },
        reservedEndsAt: {
          gt: new Date(from.getTime() - policy.bufferBeforeMinutes * 60_000),
        },
      },
      select: { reservedStartsAt: true, reservedEndsAt: true },
    });
    const now = observedAt ?? new Date();
    const slots: string[] = [];
    // UTC candidates correctly handle offset changes and nonexistent local DST times.
    for (
      let timestamp = from.getTime();
      timestamp < until.getTime();
      timestamp += 15 * 60_000
    ) {
      const startsAt = new Date(timestamp);
      if (localParts(startsAt, policy.timezone).date !== date) continue;
      const endsAt = new Date(timestamp + type.durationMinutes * 60_000);
      try {
        checkAvailability(policy, startsAt, endsAt, now);
      } catch (error) {
        if (error instanceof BadRequestException) continue;
        throw error;
      }
      const reservedStart = timestamp - policy.bufferBeforeMinutes * 60_000;
      const reservedEnd = endsAt.getTime() + policy.bufferAfterMinutes * 60_000;
      if (
        busy.some(
          (item) =>
            item.reservedStartsAt.getTime() < reservedEnd &&
            item.reservedEndsAt.getTime() > reservedStart,
        )
      )
        continue;
      slots.push(startsAt.toISOString());
    }
    return slots;
  }

  async request(clinicId: string, raw: unknown) {
    const parsed = requestSchema.safeParse(raw);
    if (!parsed.success)
      throw new BadRequestException(z.flattenError(parsed.error));
    if (parsed.data.idempotencyKey.startsWith('reschedule:')) {
      throw new BadRequestException('Invalid booking idempotency key.');
    }
    try {
      return await this.database.client.$transaction((tx) =>
        this.requestInTransaction(tx, clinicId, raw),
      );
    } catch (error) {
      if (isCollision(error))
        throw new ConflictException(
          'Slot or idempotency key is already taken.',
        );
      throw error;
    }
  }

  /** Reused by the verified WhatsApp webhook transaction; no nested transaction. */
  async requestInTransaction(
    tx: Prisma.TransactionClient,
    clinicId: string,
    raw: unknown,
    options: {
      customerAlreadyNotified?: boolean;
      ownerConfirmed?: boolean;
      holdPending?: boolean;
    } = {},
  ) {
    return this.createInTransaction(tx, clinicId, raw, options);
  }

  private async createInTransaction(
    tx: Prisma.TransactionClient,
    clinicId: string,
    raw: unknown,
    options: {
      customerAlreadyNotified?: boolean;
      ownerConfirmed?: boolean;
      holdPending?: boolean;
      replaces?: PortfolioMeetingModel;
    },
  ) {
    const parsed = requestSchema.safeParse(raw);
    if (!parsed.success)
      throw new BadRequestException(z.flattenError(parsed.error));
    const input = parsed.data;
    await tx.$queryRaw`SELECT id FROM clinics WHERE id = ${clinicId}::uuid FOR UPDATE`;
    const previous = await tx.portfolioMeeting.findUnique({
      where: {
        clinicId_idempotencyKey: {
          clinicId,
          idempotencyKey: input.idempotencyKey,
        },
      },
    });
    if (previous) {
      if (
        previous.meetingTypeId !== input.meetingTypeId ||
        previous.customerName !== input.customerName ||
        (previous.customerEmail ?? null) !== (input.customerEmail ?? null) ||
        (previous.purpose ?? null) !== (input.purpose ?? null) ||
        previous.customerPhone !== input.customerPhone ||
        previous.startsAt.getTime() !== new Date(input.startsAt).getTime()
      ) {
        throw new ConflictException(
          'Idempotency key was already used for another request.',
        );
      }
      return previous;
    }
    const calendar = await tx.portfolioCalendar.findUnique({
      where: { clinicId },
    });
    if (!calendar)
      throw new BadRequestException('Owner must configure the calendar first.');
    const policy = businessBookingPolicySchema.parse(calendar.policyJson);
    if (policy.mode === 'REQUEST_ONLY') {
      throw new BadRequestException(
        'This business accepts inquiries only. Booking is disabled.',
      );
    }
    if (
      options.replaces &&
      !options.ownerConfirmed &&
      policy.mode !== 'INSTANT'
    ) {
      throw new BadRequestException(
        'The business owner must approve changes to this meeting.',
      );
    }
    const type = policy.meetingTypes.find(
      (item) => item.id === input.meetingTypeId && item.active,
    );
    if (!type) throw new BadRequestException('Meeting type is unavailable.');
    const startsAt = new Date(input.startsAt);
    const endsAt = new Date(startsAt.getTime() + type.durationMinutes * 60_000);
    checkAvailability(policy, startsAt, endsAt, new Date());
    const reservedStartsAt = new Date(
      startsAt.getTime() - policy.bufferBeforeMinutes * 60_000,
    );
    const reservedEndsAt = new Date(
      endsAt.getTime() + policy.bufferAfterMinutes * 60_000,
    );
    const status =
      policy.mode === 'INSTANT' || options.ownerConfirmed
        ? 'CONFIRMED'
        : 'PENDING';
    {
      const collision = await tx.portfolioMeeting.findFirst({
        where: {
          clinicId,
          status: options.holdPending
            ? { in: ['CONFIRMED', 'PENDING'] }
            : 'CONFIRMED',
          ...(options.replaces ? { id: { not: options.replaces.id } } : {}),
          reservedStartsAt: { lt: reservedEndsAt },
          reservedEndsAt: { gt: reservedStartsAt },
        },
        select: { id: true },
      });
      if (collision) throw new ConflictException('Slot is already booked.');
    }
    // Validate the new slot before retiring the old booking. The WhatsApp
    // caller can safely catch validation errors and keep its transaction open.
    if (options.replaces) {
      const retired = await tx.portfolioMeeting.update({
        where: { id: options.replaces.id },
        data: { status: 'CANCELLED' },
      });
      await recordPortfolioMeetingTransition(tx, retired, {
        suppressCancellationNotice: true,
      });
    }
    const created = await tx.portfolioMeeting.create({
      data: {
        clinicId,
        calendarId: calendar.id,
        meetingTypeId: type.id,
        customerName: input.customerName,
        customerEmail: input.customerEmail ?? null,
        purpose: input.purpose ?? null,
        customerPhone: input.customerPhone,
        startsAt,
        endsAt,
        reservedStartsAt,
        reservedEndsAt,
        status,
        idempotencyKey: input.idempotencyKey,
      },
    });
    if (status === 'CONFIRMED') {
      await recordPortfolioMeetingTransition(tx, created, options);
    }
    return created;
  }

  /** The contact number comes from the verified WhatsApp conversation. */
  async customerBookings(
    tx: Prisma.TransactionClient,
    clinicId: string,
    customerPhone: string,
  ) {
    return tx.portfolioMeeting.findMany({
      where: {
        clinicId,
        customerPhone,
        startsAt: { gt: new Date() },
        status: { in: ['PENDING', 'CONFIRMED'] },
      },
      select: { id: true, startsAt: true, endsAt: true, status: true },
      orderBy: [{ startsAt: 'asc' }, { id: 'asc' }],
      take: 10,
    });
  }

  async cancelForCustomer(
    tx: Prisma.TransactionClient,
    clinicId: string,
    customerPhone: string,
    meetingId: string,
    options: { customerAlreadyNotified?: boolean } = {},
  ) {
    await tx.$queryRaw`SELECT id FROM clinics WHERE id = ${clinicId}::uuid FOR UPDATE`;
    const meeting = await this.customerBooking(
      tx,
      clinicId,
      customerPhone,
      meetingId,
    );
    if (!meeting) throw new NotFoundException('Meeting not found.');
    if (meeting.status === 'CANCELLED') return { meeting, changed: false };
    this.assertCanReplace(meeting);

    const cancelled = await tx.portfolioMeeting.update({
      where: { id: meeting.id },
      data: { status: 'CANCELLED' },
    });
    // The customer receives the status through a durable, approved
    // business utility template unless a verified V2 reply covers this turn.
    await recordPortfolioMeetingTransition(tx, cancelled, options);
    return { meeting: cancelled, changed: true };
  }

  customerBooking(
    tx: Prisma.TransactionClient,
    clinicId: string,
    customerPhone: string,
    meetingId: string,
  ) {
    return tx.portfolioMeeting.findFirst({
      where: { id: meetingId, clinicId, customerPhone },
    });
  }

  async reschedule(
    clinicId: string,
    role: string,
    meetingId: string,
    raw: unknown,
  ) {
    if (role !== 'OWNER')
      throw new ForbiddenException('Owner access required.');
    try {
      const result = await this.database.client.$transaction((tx) =>
        this.rescheduleInTransaction(tx, clinicId, meetingId, raw, {
          kind: 'OWNER',
        }),
      );
      return result.meeting;
    } catch (error) {
      if (isCollision(error))
        throw new ConflictException('Slot is already booked.');
      throw error;
    }
  }

  async rescheduleInTransaction(
    tx: Prisma.TransactionClient,
    clinicId: string,
    meetingId: string,
    raw: unknown,
    actor: { kind: 'OWNER' } | { kind: 'CUSTOMER'; phone: string },
    options: { customerAlreadyNotified?: boolean } = {},
  ) {
    const parsed = rescheduleSchema.safeParse(raw);
    if (!parsed.success)
      throw new BadRequestException(z.flattenError(parsed.error));
    await tx.$queryRaw`SELECT id FROM clinics WHERE id = ${clinicId}::uuid FOR UPDATE`;
    const previous =
      actor.kind === 'CUSTOMER'
        ? await this.customerBooking(tx, clinicId, actor.phone, meetingId)
        : await tx.portfolioMeeting.findFirst({
            where: { id: meetingId, clinicId },
          });
    if (!previous) throw new NotFoundException('Meeting not found.');

    const idempotencyKey =
      'reschedule:' +
      createHash('sha256')
        .update(JSON.stringify([meetingId, parsed.data.idempotencyKey]))
        .digest('hex');
    const existing = await tx.portfolioMeeting.findUnique({
      where: { clinicId_idempotencyKey: { clinicId, idempotencyKey } },
    });
    const startsAt = new Date(parsed.data.startsAt);
    if (existing) {
      if (
        existing.startsAt.getTime() !== startsAt.getTime() ||
        existing.meetingTypeId !== previous.meetingTypeId ||
        existing.customerPhone !== previous.customerPhone ||
        existing.customerName !== previous.customerName
      ) {
        throw new ConflictException(
          'Idempotency key was already used for another time.',
        );
      }
      return { meeting: existing, changed: false };
    }
    this.assertCanReplace(previous);
    if (previous.startsAt.getTime() === startsAt.getTime()) {
      throw new BadRequestException('Choose a different meeting time.');
    }

    const meeting = await this.createInTransaction(
      tx,
      clinicId,
      {
        idempotencyKey,
        startsAt: parsed.data.startsAt,
        meetingTypeId: previous.meetingTypeId,
        customerName: previous.customerName,
        ...(previous.customerEmail
          ? { customerEmail: previous.customerEmail }
          : {}),
        ...(previous.purpose ? { purpose: previous.purpose } : {}),
        customerPhone: previous.customerPhone,
      },
      {
        replaces: previous,
        ownerConfirmed: actor.kind === 'OWNER',
        // The slot read treats pending reservations as occupied. A reschedule
        // must enforce the identical collision rule at write time.
        holdPending: true,
        // A customer-initiated instant reschedule also needs a durable
        // approved-template status notification unless a verified V2 reply covers it.
        customerAlreadyNotified: options.customerAlreadyNotified ?? false,
      },
    );
    return { meeting, changed: true };
  }

  async ensureNotificationFallback(
    tx: Prisma.TransactionClient,
    clinicId: string,
    meetingId: string,
    kind: 'CONFIRMED' | 'CANCELLED',
  ): Promise<void> {
    await tx.portfolioMeetingNotice.createMany({
      data: [
        {
          clinicId,
          meetingId,
          kind,
          scheduledFor: new Date(),
          nextAttemptAt: new Date(),
        },
      ],
      skipDuplicates: true,
    });
  }

  private assertCanReplace(meeting: { status: string; startsAt: Date }): void {
    if (
      !['PENDING', 'CONFIRMED'].includes(meeting.status) ||
      meeting.startsAt <= new Date()
    ) {
      throw new ConflictException(
        'Only future pending or confirmed meetings can be changed.',
      );
    }
  }

  async decide(
    clinicId: string,
    role: string,
    meetingId: string,
    raw: unknown,
  ) {
    const result = await this.decideWithTransition(
      clinicId,
      role,
      meetingId,
      raw,
    );
    return result.meeting;
  }

  /** A repeated owner decision must never send a duplicate customer notice. */
  async decideWithTransition(
    clinicId: string,
    role: string,
    meetingId: string,
    raw: unknown,
  ) {
    if (role !== 'OWNER')
      throw new ForbiddenException('Owner access required.');
    const parsed = decisionSchema.safeParse(
      (raw as { status?: unknown } | null)?.status,
    );
    if (!parsed.success)
      throw new BadRequestException('Invalid meeting decision.');
    try {
      return await this.database.client.$transaction(async (tx) => {
        await tx.$queryRaw`SELECT id FROM clinics WHERE id = ${clinicId}::uuid FOR UPDATE`;
        const meeting = await tx.portfolioMeeting.findFirst({
          where: { id: meetingId, clinicId },
        });
        if (!meeting) throw new NotFoundException('Meeting not found.');
        if (meeting.status === parsed.data)
          return { meeting, changed: false as const };
        if (
          parsed.data === 'CANCELLED' &&
          !['PENDING', 'CONFIRMED'].includes(meeting.status)
        ) {
          throw new ConflictException('Meeting cannot be cancelled.');
        }
        if (parsed.data !== 'CANCELLED' && meeting.status !== 'PENDING') {
          throw new ConflictException(
            'Only pending meetings can be approved or rejected.',
          );
        }
        let reservation = {};
        if (parsed.data === 'CONFIRMED') {
          const calendar = await tx.portfolioCalendar.findUnique({
            where: { clinicId },
          });
          if (!calendar)
            throw new BadRequestException('Calendar is unavailable.');
          const policy = businessBookingPolicySchema.parse(calendar.policyJson);
          const type = policy.meetingTypes.find(
            (item) => item.id === meeting.meetingTypeId && item.active,
          );
          if (
            policy.mode === 'REQUEST_ONLY' ||
            !type ||
            meeting.endsAt.getTime() - meeting.startsAt.getTime() !==
              type.durationMinutes * 60_000
          ) {
            throw new ConflictException(
              'Meeting options changed. Ask the customer to request a new time.',
            );
          }
          // An existing request met lead time when submitted. Approval must
          // still reject elapsed times, closed hours and changed advance limits.
          checkAvailability(
            { ...policy, minimumNoticeMinutes: 0 },
            meeting.startsAt,
            meeting.endsAt,
            new Date(),
          );
          const reservedStartsAt = new Date(
            meeting.startsAt.getTime() - policy.bufferBeforeMinutes * 60_000,
          );
          const reservedEndsAt = new Date(
            meeting.endsAt.getTime() + policy.bufferAfterMinutes * 60_000,
          );
          reservation = { reservedStartsAt, reservedEndsAt };
          const collision = await tx.portfolioMeeting.findFirst({
            where: {
              clinicId,
              status: 'CONFIRMED',
              id: { not: meetingId },
              reservedStartsAt: { lt: reservedEndsAt },
              reservedEndsAt: { gt: reservedStartsAt },
            },
            select: { id: true },
          });
          if (collision) throw new ConflictException('Slot is already booked.');
        }
        const updated = await tx.portfolioMeeting.update({
          where: { id: meetingId },
          data: { ...reservation, status: parsed.data },
        });
        await recordPortfolioMeetingTransition(tx, updated);
        if (updated.status === 'CONFIRMED') {
          // The clinic row lock serializes decisions and new requests. Reject
          // competing pending requests and persist their utility notices atomically.
          const conflicts = await tx.portfolioMeeting.findMany({
            where: {
              clinicId,
              id: { not: updated.id },
              status: 'PENDING',
              reservedStartsAt: { lt: updated.reservedEndsAt },
              reservedEndsAt: { gt: updated.reservedStartsAt },
            },
            select: { id: true },
          });
          for (const conflict of conflicts) {
            const rejected = await tx.portfolioMeeting.update({
              where: { id: conflict.id },
              data: { status: 'REJECTED' },
            });
            await recordPortfolioMeetingTransition(tx, rejected);
          }
        }
        return { meeting: updated, changed: true as const };
      });
    } catch (error) {
      if (isCollision(error))
        throw new ConflictException('Slot is already booked.');
      throw error;
    }
  }
}
