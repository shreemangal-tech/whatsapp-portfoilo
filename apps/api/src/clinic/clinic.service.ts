import { Injectable } from '@nestjs/common';

import {
  clinicProfileSchema,
  updateClinicOpeningHoursSchema,
  updateClinicProfileSchema,
  type ClinicProfile,
  type UpdateClinicOpeningHours,
  type UpdateClinicProfile,
} from '@clinic/contracts';
import type {
  ClinicModel,
  ClinicOpeningHourModel,
  Prisma,
} from '@clinic/database';

import { AuditService } from '../audit/audit.service.js';
import { currentRequestId } from '../common/request-context.js';
import { DatabaseService } from '../database/database.service.js';
import { ReminderPolicyService } from '../reminders/reminder-policy.service.js';
import {
  invalidClinicSettings,
  timezoneChangeBlocked,
} from './clinic.errors.js';

const profileInclude = {
  openingHours: {
    orderBy: [{ weekday: 'asc' }, { startLocalTime: 'asc' }],
  },
} as const satisfies Prisma.ClinicInclude;

type ClinicWithHours = ClinicModel & {
  openingHours: ClinicOpeningHourModel[];
};

@Injectable()
export class ClinicService {
  constructor(
    private readonly database: DatabaseService,
    private readonly audit: AuditService,
    private readonly reminders: ReminderPolicyService,
  ) {}

  async getProfile(clinicId: string): Promise<ClinicProfile> {
    const clinic = await this.database.client.clinic.findUniqueOrThrow({
      include: profileInclude,
      where: { id: clinicId },
    });
    return this.serialize(clinic);
  }

  async updateProfile(
    clinicId: string,
    actorUserId: string,
    rawInput: UpdateClinicProfile,
  ): Promise<ClinicProfile> {
    const parsed = updateClinicProfileSchema.safeParse(rawInput);
    if (!parsed.success) {
      throw invalidClinicSettings(this.validationIssues(parsed.error.issues));
    }

    return this.database.client.$transaction(async (transaction) => {
      await this.lockClinic(transaction, clinicId);
      const before = await transaction.clinic.findUniqueOrThrow({
        include: profileInclude,
        where: { id: clinicId },
      });
      if (
        parsed.data.timezone !== undefined &&
        parsed.data.timezone !== before.timezone
      ) {
        const futureAppointment = await transaction.appointment.findFirst({
          select: { id: true },
          where: {
            clinicId,
            startAt: { gt: new Date() },
            status: { in: ['HELD', 'CONFIRMED'] },
          },
        });
        if (futureAppointment !== null) throw timezoneChangeBlocked();
      }
      const updated = await transaction.clinic.update({
        data: this.updateData(parsed.data),
        include: profileInclude,
        where: { id: clinicId },
      });
      if (parsed.data.currency !== undefined) {
        await transaction.doctor.updateMany({
          data: { currency: parsed.data.currency },
          where: { clinicId },
        });
        await transaction.service.updateMany({
          data: { currency: parsed.data.currency },
          where: { clinicId },
        });
      }
      const beforeProfile = this.serialize(before);
      const afterProfile = this.serialize(updated);
      if (
        parsed.data.reminder24HourEnabled !== undefined ||
        parsed.data.reminder2HourEnabled !== undefined
      ) {
        const futureAppointments = await transaction.appointment.findMany({
          select: { id: true },
          where: {
            clinicId,
            startAt: { gt: new Date() },
            status: 'CONFIRMED',
          },
        });
        for (const appointment of futureAppointments) {
          await this.reminders.syncForAppointment(
            transaction,
            clinicId,
            appointment.id,
          );
        }
      }
      await this.audit.record(transaction, {
        action: 'CLINIC_SETTINGS_UPDATED',
        actorUserId,
        after: this.auditSnapshot(afterProfile),
        before: this.auditSnapshot(beforeProfile),
        clinicId,
        entityId: clinicId,
        entityType: 'CLINIC',
        requestId: currentRequestId(),
      });
      return afterProfile;
    });
  }

  async replaceOpeningHours(
    clinicId: string,
    actorUserId: string,
    rawInput: UpdateClinicOpeningHours,
  ): Promise<ClinicProfile> {
    const parsed = updateClinicOpeningHoursSchema.safeParse(rawInput);
    if (!parsed.success) {
      throw invalidClinicSettings(this.validationIssues(parsed.error.issues));
    }

    return this.database.client.$transaction(async (transaction) => {
      await this.lockClinic(transaction, clinicId);
      const before = await transaction.clinic.findUniqueOrThrow({
        include: profileInclude,
        where: { id: clinicId },
      });
      await transaction.clinicOpeningHour.deleteMany({ where: { clinicId } });
      if (parsed.data.openingHours.length > 0) {
        await transaction.clinicOpeningHour.createMany({
          data: parsed.data.openingHours.map((range) => ({
            clinicId,
            endLocalTime: this.localTime(range.endLocalTime),
            startLocalTime: this.localTime(range.startLocalTime),
            weekday: range.weekday,
          })),
        });
      }
      const updated = await transaction.clinic.findUniqueOrThrow({
        include: profileInclude,
        where: { id: clinicId },
      });
      const beforeProfile = this.serialize(before);
      const afterProfile = this.serialize(updated);
      await this.audit.record(transaction, {
        action: 'CLINIC_OPENING_HOURS_UPDATED',
        actorUserId,
        after: this.auditSnapshot(afterProfile),
        before: this.auditSnapshot(beforeProfile),
        clinicId,
        entityId: clinicId,
        entityType: 'CLINIC',
        requestId: currentRequestId(),
      });
      return afterProfile;
    });
  }

  private updateData(input: UpdateClinicProfile): Prisma.ClinicUpdateInput {
    const data: Prisma.ClinicUpdateInput = {};
    if (input.name !== undefined) data.name = input.name;
    if (input.timezone !== undefined) data.timezone = input.timezone;
    if (input.currency !== undefined) data.currency = input.currency;
    if (input.phone !== undefined) data.phone = input.phone;
    if (input.email !== undefined) data.email = input.email;
    if (input.addressLine1 !== undefined)
      data.addressLine1 = input.addressLine1;
    if (input.addressLine2 !== undefined)
      data.addressLine2 = input.addressLine2;
    if (input.city !== undefined) data.city = input.city;
    if (input.state !== undefined) data.state = input.state;
    if (input.postalCode !== undefined) data.postalCode = input.postalCode;
    if (input.country !== undefined) {
      data.country = input.country?.toUpperCase() ?? null;
    }
    if (input.latitude !== undefined) data.latitude = input.latitude;
    if (input.longitude !== undefined) data.longitude = input.longitude;
    if (input.defaultBookingHorizonDays !== undefined) {
      data.defaultBookingHorizonDays = input.defaultBookingHorizonDays;
    }
    if (input.defaultLeadTimeMinutes !== undefined) {
      data.defaultLeadTimeMinutes = input.defaultLeadTimeMinutes;
    }
    if (input.reminder24HourEnabled !== undefined) {
      data.reminder24HourEnabled = input.reminder24HourEnabled;
    }
    if (input.reminder2HourEnabled !== undefined) {
      data.reminder2HourEnabled = input.reminder2HourEnabled;
    }
    return data;
  }

  private serialize(clinic: ClinicWithHours): ClinicProfile {
    return clinicProfileSchema.parse({
      ...clinic,
      latitude: clinic.latitude === null ? null : Number(clinic.latitude),
      longitude: clinic.longitude === null ? null : Number(clinic.longitude),
      openingHours: clinic.openingHours.map((range) => ({
        id: range.id,
        endLocalTime: this.serializeLocalTime(range.endLocalTime),
        startLocalTime: this.serializeLocalTime(range.startLocalTime),
        weekday: range.weekday,
      })),
      updatedAt: clinic.updatedAt.toISOString(),
    });
  }

  private auditSnapshot(profile: ClinicProfile): Prisma.InputJsonObject {
    return {
      ...profile,
      openingHours: profile.openingHours.map((range) => ({ ...range })),
    };
  }

  private localTime(value: string): Date {
    return new Date(`1970-01-01T${value}:00.000Z`);
  }

  private serializeLocalTime(value: Date): string {
    return value.toISOString().slice(11, 16);
  }

  private async lockClinic(
    transaction: Prisma.TransactionClient,
    clinicId: string,
  ): Promise<void> {
    await transaction.$queryRaw`SELECT id FROM clinics WHERE id = ${clinicId}::uuid FOR UPDATE`;
  }

  private validationIssues(
    issues: readonly { code: string; message: string; path: PropertyKey[] }[],
  ) {
    return issues.map((issue) => ({
      code: issue.code,
      message: issue.message,
      path: issue.path.map(String),
    }));
  }
}
