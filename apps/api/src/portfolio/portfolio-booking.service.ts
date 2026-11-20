import { z } from 'zod';
import {
  BadRequestException,
  ForbiddenException,
  Injectable,
} from '@nestjs/common';
import {
  businessBookingPolicySchema,
  updateBusinessBookingPolicySchema,
  type BusinessBookingPolicy,
} from '@clinic/contracts';
import type { Prisma } from '@clinic/database';
import { DatabaseService } from '../database/database.service.js';
import { AuditService } from '../audit/audit.service.js';
import { currentRequestId } from '../common/request-context.js';
import { checkAvailability } from './portfolio-meetings.service.js';

const weekdays = Array.from({ length: 7 }, (_, weekday) => ({
  weekday,
  windows: [],
  breaks: [],
}));

/** PostgreSQL-only settings for one calendar per tenant. */
@Injectable()
export class PortfolioBookingService {
  constructor(
    private readonly database: DatabaseService,
    private readonly audit: AuditService,
  ) {}

  private defaultPolicy(
    clinicId: string,
    timezone: string,
  ): BusinessBookingPolicy {
    return businessBookingPolicySchema.parse({
      businessId: clinicId,
      mode: 'OWNER_APPROVAL',
      timezone,
      bufferBeforeMinutes: 0,
      bufferAfterMinutes: 0,
      minimumNoticeMinutes: 60,
      maximumAdvanceDays: 60,
      meetingTypes: [],
      weeklyHours: weekdays,
      closedDates: [],
      updatedAt: new Date().toISOString(),
    });
  }

  async get(clinicId: string): Promise<BusinessBookingPolicy> {
    const calendar = await this.database.client.portfolioCalendar.findUnique({
      where: { clinicId },
    });
    if (calendar) return businessBookingPolicySchema.parse(calendar.policyJson);
    const clinic = await this.database.client.clinic.findUniqueOrThrow({
      where: { id: clinicId },
      select: { timezone: true },
    });
    return this.defaultPolicy(clinicId, clinic.timezone);
  }

  async put(
    clinicId: string,
    role: string,
    input: unknown,
    actorUserId: string,
  ): Promise<BusinessBookingPolicy> {
    if (role !== 'OWNER')
      throw new ForbiddenException('Owner access required.');
    const parsed = updateBusinessBookingPolicySchema.safeParse(input);
    if (!parsed.success)
      throw new BadRequestException(z.flattenError(parsed.error));

    const timezoneValid = (() => {
      try {
        new Intl.DateTimeFormat('en-US', { timeZone: parsed.data.timezone });
        return true;
      } catch {
        return false;
      }
    })();
    if (!timezoneValid) throw new BadRequestException('Invalid timezone.');

    return this.database.client.$transaction(async (tx) => {
      // Serializes concurrent first-time setup and prevents two calendars per tenant.
      await tx.$queryRaw`SELECT id FROM clinics WHERE id = ${clinicId}::uuid FOR UPDATE`;
      const existing = await tx.portfolioCalendar.findUnique({
        where: { clinicId },
      });
      const before = existing
        ? businessBookingPolicySchema.parse(existing.policyJson)
        : null;
      const policy = businessBookingPolicySchema.parse({
        ...parsed.data,
        businessId: clinicId,
        updatedAt: new Date().toISOString(),
      });
      if (before) {
        const confirmed = await tx.portfolioMeeting.findMany({
          where: {
            clinicId,
            status: 'CONFIRMED',
            startsAt: { gt: new Date() },
          },
          select: {
            id: true,
            startsAt: true,
            endsAt: true,
            meetingTypeId: true,
          },
          orderBy: { startsAt: 'asc' },
        });
        if (confirmed.length > 0) {
          if (
            policy.timezone !== before.timezone ||
            policy.bufferBeforeMinutes > before.bufferBeforeMinutes ||
            policy.bufferAfterMinutes > before.bufferAfterMinutes
          ) {
            throw new BadRequestException(
              'Existing confirmed meetings require the same timezone and no larger booking buffers.',
            );
          }
          for (const meeting of confirmed) {
            const type = policy.meetingTypes.find(
              (item) => item.id === meeting.meetingTypeId,
            );
            if (
              !type ||
              type.durationMinutes * 60_000 !==
                meeting.endsAt.getTime() - meeting.startsAt.getTime()
            ) {
              throw new BadRequestException(
                'A future confirmed meeting uses a meeting type or duration removed by this policy.',
              );
            }
            // Reuse the same local-day, DST, closure and break checks as booking.
            // Skip new-booking notice windows: existing meetings remain binding.
            checkAvailability(
              policy,
              meeting.startsAt,
              meeting.endsAt,
              new Date(),
              true,
            );
          }
        }
      }
      const policyJson = policy as unknown as Prisma.InputJsonValue;
      await tx.clinic.update({
        where: { id: clinicId },
        data: { timezone: policy.timezone },
      });
      await tx.portfolioProfile.updateMany({
        where: { clinicId },
        data: { timezone: policy.timezone },
      });
      await tx.portfolioCalendar.upsert({
        where: { clinicId },
        create: {
          clinicId,
          timezone: policy.timezone,
          mode: policy.mode,
          policyJson,
        },
        update: {
          timezone: policy.timezone,
          mode: policy.mode,
          policyJson,
        },
      });
      // Booking types/mode are also AI-published facts, so policy edits must
      // invalidate any previously compiled semantic intent catalog.
      await tx.portfolioAssistant.updateMany({
        where: { clinicId },
        data: {
          intentIndexRequestedAt: new Date(),
          intentIndexNextAttemptAt: new Date(),
          intentIndexClaimedAt: null,
          intentIndexWorkJson: {},
          intentIndexAttempts: 0,
          intentIndexLastError: null,
        },
      });
      await this.audit.record(tx, {
        action: 'BUSINESS_BOOKING_POLICY_UPDATED',
        actorUserId,
        before: before ?? {},
        after: policy,
        clinicId,
        entityId: clinicId,
        entityType: 'BusinessBookingPolicy',
        requestId: currentRequestId(),
      });
      return policy;
    });
  }
}
