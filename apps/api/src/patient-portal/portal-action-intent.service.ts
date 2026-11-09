import { Injectable } from '@nestjs/common';

import {
  portalActionIntentSchema,
  portalCancelPrepareSchema,
  portalReschedulePrepareSchema,
  type PortalActionIntent,
  type PortalRescheduleTarget,
} from '@clinic/contracts';

import { DatabaseService } from '../database/database.service.js';
import { PORTAL_INTENT_MINUTES } from './patient-portal.constants.js';
import {
  invalidPortalInput,
  portalActionUnavailable,
} from './patient-portal.errors.js';
import { PortalSecurityService } from './portal-security.service.js';

interface MutationSecurityInput {
  contentType: string | undefined;
  csrfToken: string | undefined;
  origin: string | undefined;
  sessionToken: string | undefined;
}

@Injectable()
export class PortalActionIntentService {
  constructor(
    private readonly database: DatabaseService,
    private readonly security: PortalSecurityService,
  ) {}

  prepareCancel(
    rawInput: unknown,
    auth: MutationSecurityInput,
  ): Promise<PortalActionIntent> {
    if (!portalCancelPrepareSchema.safeParse(rawInput).success) {
      throw invalidPortalInput();
    }
    return this.prepare('CANCEL', undefined, auth);
  }

  prepareReschedule(
    rawInput: unknown,
    auth: MutationSecurityInput,
  ): Promise<PortalActionIntent> {
    const parsed = portalReschedulePrepareSchema.safeParse(rawInput);
    if (!parsed.success) throw invalidPortalInput();
    return this.prepare('RESCHEDULE', parsed.data.target, auth);
  }

  private async prepare(
    action: 'CANCEL' | 'RESCHEDULE',
    target: PortalRescheduleTarget | undefined,
    auth: MutationSecurityInput,
  ): Promise<PortalActionIntent> {
    const expiresAt = new Date(Date.now() + PORTAL_INTENT_MINUTES * 60_000);
    const intent = await this.database.client.$transaction(
      async (transaction) => {
        const session = await this.security.authenticateMutation(transaction, {
          ...auth,
          requireStepUp: true,
        });
        const appointment = await transaction.appointment.findFirst({
          select: {
            bookingMode: true,
            doctorId: true,
            status: true,
            tokenQueueEntry: { select: { status: true } },
          },
          where: { clinicId: session.clinicId, id: session.appointmentId },
        });
        if (
          appointment === null ||
          !['HELD', 'CONFIRMED'].includes(appointment.status)
        ) {
          throw portalActionUnavailable();
        }
        if (
          appointment.bookingMode === 'TOKEN_QUEUE' &&
          appointment.tokenQueueEntry?.status !== 'WAITING'
        ) {
          throw portalActionUnavailable();
        }
        if (
          target !== undefined &&
          target.bookingMode !== appointment.bookingMode
        ) {
          throw portalActionUnavailable();
        }
        if (target?.bookingMode === 'TOKEN_QUEUE') {
          const queueSession = await transaction.tokenQueueSession.findFirst({
            select: { id: true },
            where: {
              clinicId: session.clinicId,
              doctorId: appointment.doctorId,
              endsAt: { gt: new Date() },
              id: target.queueSessionId,
              status: 'OPEN',
            },
          });
          if (queueSession === null) throw portalActionUnavailable();
        }
        return transaction.appointmentPortalActionIntent.create({
          data: {
            action,
            appointmentId: session.appointmentId,
            clinicId: session.clinicId,
            expiresAt,
            portalSessionId: session.id,
            ...(target?.bookingMode === 'TIME_SLOT'
              ? {
                  targetBookingMode: 'TIME_SLOT',
                  targetStartAt: new Date(target.startAt),
                }
              : target?.bookingMode === 'TOKEN_QUEUE'
                ? {
                    targetBookingMode: 'TOKEN_QUEUE',
                    targetQueueSessionId: target.queueSessionId,
                  }
                : {}),
          },
        });
      },
    );
    return portalActionIntentSchema.parse({
      action: intent.action,
      expiresAt: intent.expiresAt.toISOString(),
      intentId: intent.id,
    });
  }
}
