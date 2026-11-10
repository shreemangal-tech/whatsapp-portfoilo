import { BadRequestException, ForbiddenException, Injectable } from '@nestjs/common';
import {
  businessBookingPolicySchema,
  updateBusinessBookingPolicySchema,
  type BusinessBookingPolicy,
} from '@clinic/contracts';
import type { Prisma } from '@clinic/database';
import { DatabaseService } from '../database/database.service.js';

const weekdays = Array.from({ length: 7 }, (_, weekday) => ({
  weekday,
  windows: [],
  breaks: [],
}));

/** PostgreSQL-only settings for one calendar per tenant. */
@Injectable()
export class PortfolioBookingService {
  constructor(private readonly database: DatabaseService) {}

  private defaultPolicy(clinicId: string, timezone: string): BusinessBookingPolicy {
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

  async put(clinicId: string, role: string, input: unknown): Promise<BusinessBookingPolicy> {
    if (role !== 'OWNER') throw new ForbiddenException('Owner access required.');
    const parsed = updateBusinessBookingPolicySchema.safeParse(input);
    if (!parsed.success) throw new BadRequestException(parsed.error.flatten());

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
      const existing = await tx.portfolioCalendar.findUnique({ where: { clinicId } });
      if (existing) {
        const future = await tx.portfolioMeeting.findFirst({
          where: { clinicId, status: 'CONFIRMED', startsAt: { gt: new Date() } },
          select: { id: true },
        });
        if (future) throw new BadRequestException(
          'Cancel or reschedule future confirmed meetings before changing booking policy.',
        );
      }
      const policy = businessBookingPolicySchema.parse({
        ...parsed.data,
        businessId: clinicId,
        updatedAt: new Date().toISOString(),
      });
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
      return policy;
    });
  }
}
