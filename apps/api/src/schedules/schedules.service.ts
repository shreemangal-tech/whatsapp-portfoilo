import { Injectable } from '@nestjs/common';

import {
  inheritedScheduleBreakIssues,
  createScheduleExceptionSchema,
  doctorScheduleSchema,
  replaceDoctorScheduleSchema,
  scheduleExceptionSchema,
  type CreateScheduleException,
  type DoctorSchedule,
  type ReplaceDoctorSchedule,
  type ScheduleException,
} from '@clinic/contracts';
import type { Prisma } from '@clinic/database';

import { AuditService } from '../audit/audit.service.js';
import { currentRequestId } from '../common/request-context.js';
import { DatabaseService } from '../database/database.service.js';
import {
  invalidSchedule,
  scheduleExceptionConflict,
  scheduleResourceNotFound,
} from './schedule.errors.js';

const doctorScheduleInclude = {
  breaks: { orderBy: [{ weekday: 'asc' }, { startLocalTime: 'asc' }] },
  clinic: {
    select: {
      openingHours: {
        orderBy: [{ weekday: 'asc' }, { startLocalTime: 'asc' }],
      },
      timezone: true,
    },
  },
  exceptions: { orderBy: [{ localDate: 'asc' }, { id: 'asc' }] },
  schedules: {
    orderBy: [{ weekday: 'asc' }, { startLocalTime: 'asc' }],
  },
} as const satisfies Prisma.DoctorInclude;

type DoctorScheduleRecord = Prisma.DoctorGetPayload<{
  include: typeof doctorScheduleInclude;
}>;

@Injectable()
export class SchedulesService {
  constructor(
    private readonly database: DatabaseService,
    private readonly audit: AuditService,
  ) {}

  async get(clinicId: string, doctorId: string): Promise<DoctorSchedule> {
    const doctor = await this.database.client.doctor.findFirst({
      include: doctorScheduleInclude,
      where: { clinicId, id: doctorId },
    });
    if (doctor === null) throw scheduleResourceNotFound('doctor');
    return this.serialize(doctor);
  }

  async replace(
    clinicId: string,
    doctorId: string,
    actorUserId: string,
    rawInput: ReplaceDoctorSchedule,
  ): Promise<DoctorSchedule> {
    return this.replaceInternal(
      clinicId,
      doctorId,
      actorUserId,
      rawInput,
      false,
    );
  }

  async replaceForDoctor(
    clinicId: string,
    doctorId: string,
    actorUserId: string,
    rawInput: Omit<ReplaceDoctorSchedule, 'scheduleMode'>,
  ): Promise<DoctorSchedule> {
    return this.replaceInternal(
      clinicId,
      doctorId,
      actorUserId,
      rawInput,
      true,
    );
  }

  private async replaceInternal(
    clinicId: string,
    doctorId: string,
    actorUserId: string,
    rawInput:
      ReplaceDoctorSchedule | Omit<ReplaceDoctorSchedule, 'scheduleMode'>,
    preserveScheduleMode: boolean,
  ): Promise<DoctorSchedule> {
    return this.database.client.$transaction(async (transaction) => {
      await this.lockDoctor(transaction, clinicId, doctorId);
      const before = await this.loadDoctor(transaction, clinicId, doctorId);
      const input = this.parse(
        replaceDoctorScheduleSchema.safeParse({
          ...rawInput,
          ...(preserveScheduleMode
            ? { scheduleMode: before.scheduleMode }
            : {}),
        }),
      );
      this.assertInheritedBreaks(input, before);

      if (!preserveScheduleMode) {
        await transaction.doctor.update({
          data: { scheduleMode: input.scheduleMode },
          where: { id: doctorId },
        });
      }

      await transaction.doctorScheduleBreak.deleteMany({
        where: { clinicId, doctorId },
      });
      await transaction.doctorWeeklySchedule.deleteMany({
        where: { clinicId, doctorId },
      });
      if (input.weeklySchedules.length > 0) {
        await transaction.doctorWeeklySchedule.createMany({
          data: input.weeklySchedules.map((range) => ({
            clinicId,
            doctorId,
            endLocalTime: this.localTime(range.endLocalTime),
            isActive: range.isActive ?? true,
            startLocalTime: this.localTime(range.startLocalTime),
            weekday: range.weekday,
          })),
        });
      }
      if (input.breaks.length > 0) {
        await transaction.doctorScheduleBreak.createMany({
          data: input.breaks.map((scheduleBreak) => ({
            clinicId,
            doctorId,
            endLocalTime: this.localTime(scheduleBreak.endLocalTime),
            startLocalTime: this.localTime(scheduleBreak.startLocalTime),
            weekday: scheduleBreak.weekday,
          })),
        });
      }

      const updated = await this.loadDoctor(transaction, clinicId, doctorId);
      const beforeResult = this.serialize(before);
      const result = this.serialize(updated);
      await this.audit.record(transaction, {
        action: 'DOCTOR_SCHEDULE_UPDATED',
        actorUserId,
        after: this.snapshot(result),
        before: this.snapshot(beforeResult),
        clinicId,
        entityId: doctorId,
        entityType: 'DOCTOR_SCHEDULE',
        requestId: currentRequestId(),
      });
      return result;
    });
  }

  async createException(
    clinicId: string,
    doctorId: string,
    actorUserId: string,
    rawInput: CreateScheduleException,
  ): Promise<ScheduleException> {
    const input = this.parse(createScheduleExceptionSchema.safeParse(rawInput));
    try {
      return await this.database.client.$transaction(async (transaction) => {
        await this.lockDoctor(transaction, clinicId, doctorId);
        await this.loadDoctor(transaction, clinicId, doctorId);
        const localDate = this.localDate(input.localDate);
        const existing = await transaction.doctorScheduleException.findFirst({
          where: { clinicId, doctorId, localDate },
        });
        if (existing !== null) throw scheduleExceptionConflict();

        const created = await transaction.doctorScheduleException.create({
          data: {
            clinicId,
            customEndLocalTime:
              input.customEndLocalTime == null
                ? null
                : this.localTime(input.customEndLocalTime),
            customStartLocalTime:
              input.customStartLocalTime == null
                ? null
                : this.localTime(input.customStartLocalTime),
            doctorId,
            localDate,
            reason: input.reason ?? null,
            type: input.type,
          },
        });
        const result = this.serializeException(created);
        await this.audit.record(transaction, {
          action: 'DOCTOR_SCHEDULE_EXCEPTION_CREATED',
          actorUserId,
          after: { ...result },
          before: {},
          clinicId,
          entityId: created.id,
          entityType: 'SCHEDULE_EXCEPTION',
          requestId: currentRequestId(),
        });
        return result;
      });
    } catch (error: unknown) {
      if (this.isUniqueConflict(error)) throw scheduleExceptionConflict();
      throw error;
    }
  }

  async deleteException(
    clinicId: string,
    doctorId: string,
    exceptionId: string,
    actorUserId: string,
  ): Promise<void> {
    await this.database.client.$transaction(async (transaction) => {
      await this.lockDoctor(transaction, clinicId, doctorId);
      await this.loadDoctor(transaction, clinicId, doctorId);
      const existing = await transaction.doctorScheduleException.findFirst({
        where: { clinicId, doctorId, id: exceptionId },
      });
      if (existing === null) throw scheduleResourceNotFound('exception');
      const before = this.serializeException(existing);
      await transaction.doctorScheduleException.delete({
        where: { id: exceptionId },
      });
      await this.audit.record(transaction, {
        action: 'DOCTOR_SCHEDULE_EXCEPTION_DELETED',
        actorUserId,
        after: {},
        before: { ...before },
        clinicId,
        entityId: exceptionId,
        entityType: 'SCHEDULE_EXCEPTION',
        requestId: currentRequestId(),
      });
    });
  }

  private async loadDoctor(
    transaction: Prisma.TransactionClient,
    clinicId: string,
    doctorId: string,
  ): Promise<DoctorScheduleRecord> {
    const doctor = await transaction.doctor.findFirst({
      include: doctorScheduleInclude,
      where: { clinicId, id: doctorId },
    });
    if (doctor === null) throw scheduleResourceNotFound('doctor');
    return doctor;
  }

  private serialize(doctor: DoctorScheduleRecord): DoctorSchedule {
    return doctorScheduleSchema.parse({
      breaks: doctor.breaks.map((scheduleBreak) => ({
        id: scheduleBreak.id,
        endLocalTime: this.serializeLocalTime(scheduleBreak.endLocalTime),
        startLocalTime: this.serializeLocalTime(scheduleBreak.startLocalTime),
        weekday: scheduleBreak.weekday,
      })),
      doctorId: doctor.id,
      scheduleMode: doctor.scheduleMode,
      clinicOpeningHours: doctor.clinic.openingHours.map((range) => ({
        id: range.id,
        endLocalTime: this.serializeLocalTime(range.endLocalTime),
        isActive: true,
        startLocalTime: this.serializeLocalTime(range.startLocalTime),
        weekday: range.weekday,
      })),
      exceptions: doctor.exceptions.map((exception) =>
        this.serializeException(exception),
      ),
      timezone: doctor.clinic.timezone,
      weeklySchedules: doctor.schedules.map((schedule) => ({
        id: schedule.id,
        endLocalTime: this.serializeLocalTime(schedule.endLocalTime),
        isActive: schedule.isActive,
        startLocalTime: this.serializeLocalTime(schedule.startLocalTime),
        weekday: schedule.weekday,
      })),
    });
  }

  private serializeException(exception: {
    id: string;
    localDate: Date;
    type: 'CLOSED' | 'CUSTOM_HOURS';
    customStartLocalTime: Date | null;
    customEndLocalTime: Date | null;
    reason: string | null;
  }): ScheduleException {
    return scheduleExceptionSchema.parse({
      ...exception,
      customEndLocalTime:
        exception.customEndLocalTime === null
          ? null
          : this.serializeLocalTime(exception.customEndLocalTime),
      customStartLocalTime:
        exception.customStartLocalTime === null
          ? null
          : this.serializeLocalTime(exception.customStartLocalTime),
      localDate: exception.localDate.toISOString().slice(0, 10),
    });
  }

  private snapshot(schedule: DoctorSchedule): Prisma.InputJsonObject {
    return {
      ...schedule,
      breaks: schedule.breaks.map((item) => ({ ...item })),
      exceptions: schedule.exceptions.map((item) => ({ ...item })),
      weeklySchedules: schedule.weeklySchedules.map((item) => ({ ...item })),
    };
  }

  private assertInheritedBreaks(
    input: ReplaceDoctorSchedule,
    doctor: DoctorScheduleRecord,
  ): void {
    if (input.scheduleMode !== 'INHERIT_CLINIC') return;
    const details = inheritedScheduleBreakIssues(
      input.breaks,
      doctor.clinic.openingHours.map((row) => ({
        weekday: row.weekday,
        startLocalTime: this.serializeLocalTime(row.startLocalTime),
        endLocalTime: this.serializeLocalTime(row.endLocalTime),
      })),
    );
    if (details.length > 0) throw invalidSchedule(details);
  }

  private parse<T>(
    result:
      | { success: true; data: T }
      | {
          success: false;
          error: {
            issues: readonly {
              code: string;
              message: string;
              path: PropertyKey[];
            }[];
          };
        },
  ): T {
    if (result.success) return result.data;
    throw invalidSchedule(
      result.error.issues.map((issue) => ({
        code: issue.code,
        message: issue.message,
        path: issue.path.map(String),
      })),
    );
  }

  private localTime(value: string): Date {
    return new Date(`1970-01-01T${value}:00.000Z`);
  }

  private localDate(value: string): Date {
    return new Date(`${value}T00:00:00.000Z`);
  }

  private serializeLocalTime(value: Date): string {
    return value.toISOString().slice(11, 16);
  }

  private async lockDoctor(
    transaction: Prisma.TransactionClient,
    clinicId: string,
    doctorId: string,
  ): Promise<void> {
    await transaction.$queryRaw`SELECT id FROM doctors WHERE id = ${doctorId}::uuid AND clinic_id = ${clinicId}::uuid FOR UPDATE`;
  }

  private isUniqueConflict(error: unknown): boolean {
    return (
      typeof error === 'object' &&
      error !== null &&
      'code' in error &&
      error.code === 'P2002'
    );
  }
}
