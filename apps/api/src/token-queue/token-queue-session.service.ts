import { Injectable } from '@nestjs/common';
import { DateTime } from 'luxon';
import { deriveTokenSessions } from '@clinic/scheduling';

import type { Prisma } from '@clinic/database';

import { DatabaseService } from '../database/database.service.js';
import {
  invalidTokenQueueInput,
  tokenQueueResourceNotFound,
} from './token-queue.errors.js';

export interface DerivedTokenQueueSession {
  doctorId: string;
  endsAt: Date;
  localDate: string;
  startsAt: Date;
  timezone: string;
}

type DatabaseClient = DatabaseService['client'] | Prisma.TransactionClient;

@Injectable()
export class TokenQueueSessionService {
  constructor(private readonly database: DatabaseService) {}

  derive(
    clinicId: string,
    doctorId: string,
    localDate: string,
  ): Promise<DerivedTokenQueueSession[]> {
    return this.deriveWithClient(
      this.database.client,
      clinicId,
      doctorId,
      localDate,
    );
  }

  async deriveWithClient(
    client: DatabaseClient,
    clinicId: string,
    doctorId: string,
    localDate: string,
  ): Promise<DerivedTokenQueueSession[]> {
    const clinic = await client.clinic.findFirst({
      select: {
        openingHours: {
          select: { endLocalTime: true, startLocalTime: true, weekday: true },
        },
        timezone: true,
      },
      where: { id: clinicId, status: 'ACTIVE' },
    });
    if (clinic === null) throw tokenQueueResourceNotFound();
    const day = DateTime.fromISO(localDate, { zone: clinic.timezone });
    if (!day.isValid || day.toISODate() !== localDate) {
      throw invalidTokenQueueInput();
    }
    const doctor = await client.doctor.findFirst({
      include: { exceptions: true, schedules: true },
      where: {
        bookingMode: 'TOKEN_QUEUE',
        clinicId,
        id: doctorId,
        isActive: true,
      },
    });
    if (doctor === null) throw tokenQueueResourceNotFound();
    const weeklySchedules =
      doctor.scheduleMode === 'INHERIT_CLINIC'
        ? clinic.openingHours.map((range) => ({
            weekday: range.weekday,
            endLocalTime: this.localTime(range.endLocalTime),
            startLocalTime: this.localTime(range.startLocalTime),
          }))
        : doctor.schedules.map((schedule) => ({
            weekday: schedule.weekday,
            isActive: schedule.isActive,
            endLocalTime: this.localTime(schedule.endLocalTime),
            startLocalTime: this.localTime(schedule.startLocalTime),
          }));
    try {
      return deriveTokenSessions({
        doctorId,
        localDate,
        timezone: clinic.timezone,
        weeklySchedules,
        exceptions: doctor.exceptions.map((row) => ({
          localDate: row.localDate.toISOString().slice(0, 10),
          type: row.type,
          customStartLocalTime:
            row.customStartLocalTime === null
              ? null
              : this.localTime(row.customStartLocalTime),
          customEndLocalTime:
            row.customEndLocalTime === null
              ? null
              : this.localTime(row.customEndLocalTime),
        })),
      });
    } catch {
      throw invalidTokenQueueInput();
    }
  }

  private localTime(value: Date): string {
    return value.toISOString().slice(11, 16);
  }
}
