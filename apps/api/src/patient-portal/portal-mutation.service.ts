import { Injectable } from '@nestjs/common';

import {
  portalCommitSchema,
  portalMutationResultSchema,
  type PortalCommit,
  type PortalMutationResult,
} from '@clinic/contracts';

import { AppointmentsService } from '../appointments/appointments.service.js';
import { AppointmentTransactionService } from '../appointments/appointment-transaction.service.js';
import { DatabaseService } from '../database/database.service.js';
import { TokenQueueService } from '../token-queue/token-queue.service.js';
import { PORTAL_GRANT_RETENTION_DAYS } from './patient-portal.constants.js';
import {
  invalidPortalInput,
  portalActionUnavailable,
} from './patient-portal.errors.js';
import { PortalIdempotencyService } from './portal-idempotency.service.js';
import { PortalSecurityService } from './portal-security.service.js';

interface CommitSecurityInput {
  contentType: string | undefined;
  csrfToken: string | undefined;
  idempotencyKey: string | undefined;
  origin: string | undefined;
  sessionToken: string | undefined;
}

@Injectable()
export class PortalMutationService {
  constructor(
    private readonly database: DatabaseService,
    private readonly security: PortalSecurityService,
    private readonly idempotency: PortalIdempotencyService,
    private readonly appointments: AppointmentsService,
    private readonly appointmentTransactions: AppointmentTransactionService,
    private readonly tokenQueue: TokenQueueService,
  ) {}

  cancel(
    rawInput: PortalCommit,
    auth: CommitSecurityInput,
  ): Promise<PortalMutationResult> {
    return this.commit('CANCEL', rawInput, auth);
  }

  reschedule(
    rawInput: PortalCommit,
    auth: CommitSecurityInput,
  ): Promise<PortalMutationResult> {
    return this.commit('RESCHEDULE', rawInput, auth);
  }

  private async commit(
    action: 'CANCEL' | 'RESCHEDULE',
    rawInput: PortalCommit,
    auth: CommitSecurityInput,
  ): Promise<PortalMutationResult> {
    const input = portalCommitSchema.safeParse(rawInput);
    if (!input.success) throw invalidPortalInput();
    const requestDigest = this.idempotency.digest({
      action,
      intentId: input.data.intentId,
    });
    return this.database.client.$transaction(
      async (transaction) => {
        const session = await this.security.authenticateMutation(transaction, {
          contentType: auth.contentType,
          csrfToken: auth.csrfToken,
          origin: auth.origin,
          requireStepUp: true,
          sessionToken: auth.sessionToken,
        });
        await transaction.$queryRaw`
          SELECT id FROM appointment_portal_action_intents
          WHERE id = ${input.data.intentId}::uuid
            AND clinic_id = ${session.clinicId}::uuid
            AND portal_session_id = ${session.id}::uuid
            AND appointment_id = ${session.appointmentId}::uuid
          FOR UPDATE
        `;
        const intent =
          await transaction.appointmentPortalActionIntent.findFirst({
            where: {
              action,
              appointmentId: session.appointmentId,
              clinicId: session.clinicId,
              id: input.data.intentId,
              portalSessionId: session.id,
            },
          });
        if (intent === null) throw portalActionUnavailable();
        const replay = await this.idempotency.replay(
          transaction,
          session.id,
          auth.idempotencyKey,
          requestDigest,
        );
        if (replay !== null) return replay;
        if (intent.usedAt !== null || intent.expiresAt <= new Date()) {
          throw portalActionUnavailable();
        }
        const appointment = await transaction.appointment.findFirst({
          where: { clinicId: session.clinicId, id: session.appointmentId },
        });
        if (appointment === null) throw portalActionUnavailable();

        if (action === 'CANCEL') {
          await this.appointments.cancelForPatientInTransaction(
            transaction,
            session.clinicId,
            appointment.patientId,
            appointment.id,
            {},
          );
        } else if (
          intent.targetBookingMode === 'TIME_SLOT' &&
          intent.targetStartAt !== null &&
          appointment.bookingMode === 'TIME_SLOT'
        ) {
          await this.appointmentTransactions.rescheduleValidatedAppointmentInTransaction(
            transaction,
            session.clinicId,
            appointment.id,
            { startAt: intent.targetStartAt.toISOString() },
            { actorType: 'PATIENT', patientId: appointment.patientId },
          );
        } else if (
          intent.targetBookingMode === 'TOKEN_QUEUE' &&
          intent.targetQueueSessionId !== null &&
          appointment.bookingMode === 'TOKEN_QUEUE'
        ) {
          await this.tokenQueue.rescheduleForPatientInTransaction(
            transaction,
            session.clinicId,
            appointment.patientId,
            appointment.id,
            intent.targetQueueSessionId,
          );
        } else {
          throw portalActionUnavailable();
        }

        const now = new Date();
        const updatedAppointment =
          action === 'RESCHEDULE'
            ? await transaction.appointment.findUniqueOrThrow({
                select: {
                  bookingMode: true,
                  endAt: true,
                  tokenQueueEntry: {
                    select: {
                      queueSession: { select: { endsAt: true } },
                    },
                  },
                },
                where: { id: appointment.id },
              })
            : null;
        const publicEndAt =
          updatedAppointment?.bookingMode === 'TOKEN_QUEUE' &&
          updatedAppointment.tokenQueueEntry !== null
            ? updatedAppointment.tokenQueueEntry.queueSession.endsAt
            : updatedAppointment?.endAt;
        const grantExpiresAt =
          action === 'CANCEL'
            ? new Date(now.getTime() + PORTAL_GRANT_RETENTION_DAYS * 86_400_000)
            : new Date(
                (publicEndAt ?? appointment.endAt).getTime() +
                  PORTAL_GRANT_RETENTION_DAYS * 86_400_000,
              );
        await transaction.appointmentPortalGrant.update({
          data: {
            expiresAt:
              action === 'CANCEL' && session.grant.expiresAt < grantExpiresAt
                ? session.grant.expiresAt
                : grantExpiresAt,
          },
          where: { id: session.grantId },
        });
        await transaction.appointmentPortalActionIntent.update({
          data: { usedAt: now },
          where: { id: intent.id },
        });
        const result = portalMutationResultSchema.parse({
          action,
          status: action === 'CANCEL' ? 'CANCELLED' : 'CONFIRMED',
        });
        await this.idempotency.record(transaction, {
          clinicId: session.clinicId,
          intentId: intent.id,
          key: auth.idempotencyKey ?? '',
          portalSessionId: session.id,
          requestDigest,
          result,
        });
        return result;
      },
      { maxWait: 20_000, timeout: 20_000 },
    );
  }
}
