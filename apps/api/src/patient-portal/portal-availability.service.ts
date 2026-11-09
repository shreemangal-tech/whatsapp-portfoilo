import { Injectable } from '@nestjs/common';
import { DateTime } from 'luxon';

import {
  portalRescheduleOptionsQuerySchema,
  portalRescheduleOptionsSchema,
  type PortalRescheduleOptions,
} from '@clinic/contracts';

import { AppointmentTransactionService } from '../appointments/appointment-transaction.service.js';
import { DatabaseService } from '../database/database.service.js';
import { TokenQueueService } from '../token-queue/token-queue.service.js';
import {
  invalidPortalInput,
  invalidPortalSession,
  portalActionUnavailable,
} from './patient-portal.errors.js';
import { PortalSessionService } from './portal-session.service.js';

@Injectable()
export class PortalAvailabilityService {
  constructor(
    private readonly database: DatabaseService,
    private readonly sessions: PortalSessionService,
    private readonly appointments: AppointmentTransactionService,
    private readonly tokenQueue: TokenQueueService,
  ) {}

  async options(
    sessionToken: string | undefined,
    rawQuery: { localDate: string },
  ): Promise<PortalRescheduleOptions> {
    const parsed = portalRescheduleOptionsQuerySchema.safeParse(rawQuery);
    if (!parsed.success) throw invalidPortalInput();
    return this.database.client.$transaction(async (transaction) => {
      const authenticated = await this.sessions.requireActiveSession(
        transaction,
        sessionToken,
      );
      if (authenticated.status !== 'ACTIVE') throw invalidPortalSession();
      const appointment = await transaction.appointment.findFirst({
        include: { tokenQueueEntry: { select: { status: true } } },
        where: {
          clinicId: authenticated.session.clinicId,
          id: authenticated.session.appointmentId,
          status: { in: ['HELD', 'CONFIRMED'] },
        },
      });
      if (appointment === null) throw invalidPortalSession();
      if (
        appointment.bookingMode === 'TOKEN_QUEUE' &&
        appointment.tokenQueueEntry?.status !== 'WAITING'
      ) {
        throw portalActionUnavailable();
      }
      const capacity =
        await this.appointments.listValidatedCapacityInTransaction(
          transaction,
          appointment.clinicId,
          appointment.patientId,
          appointment.doctorId,
          appointment.serviceId ?? undefined,
          parsed.data.localDate,
          appointment.id,
        );
      if (appointment.bookingMode === 'TIME_SLOT') {
        return portalRescheduleOptionsSchema.parse({
          bookingMode: 'TIME_SLOT',
          localDate: parsed.data.localDate,
          options: capacity.map((slot) => ({
            endLocalTime: DateTime.fromJSDate(slot.endAt, {
              zone: slot.timezone,
            }).toFormat('HH:mm'),
            startAt: slot.startAt.toISOString(),
            startLocalTime: DateTime.fromJSDate(slot.startAt, {
              zone: slot.timezone,
            }).toFormat('HH:mm'),
          })),
          timezone: appointment.timezone,
        });
      }
      const queueSessions =
        await this.tokenQueue.materializeSessionsInTransaction(
          transaction,
          appointment.clinicId,
          appointment.doctorId,
          parsed.data.localDate,
        );
      return portalRescheduleOptionsSchema.parse({
        bookingMode: 'TOKEN_QUEUE',
        localDate: parsed.data.localDate,
        options: queueSessions
          .filter(
            (session) =>
              session.status === 'OPEN' &&
              capacity.some(
                (slot) =>
                  slot.startAt >= session.startsAt &&
                  slot.endAt <= session.endsAt,
              ),
          )
          .map((session) => ({
            endLocalTime: DateTime.fromJSDate(session.endsAt, {
              zone: session.timezone,
            }).toFormat('HH:mm'),
            queueSessionId: session.id,
            startLocalTime: DateTime.fromJSDate(session.startsAt, {
              zone: session.timezone,
            }).toFormat('HH:mm'),
          })),
        timezone: appointment.timezone,
      });
    });
  }
}
