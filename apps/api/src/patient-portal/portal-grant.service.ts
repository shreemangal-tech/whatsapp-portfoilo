import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';

import type { Prisma } from '@clinic/database';

import { AuditService } from '../audit/audit.service.js';
import { currentRequestId } from '../common/request-context.js';
import { DatabaseService } from '../database/database.service.js';
import { PORTAL_GRANT_RETENTION_DAYS } from './patient-portal.constants.js';
import { invalidPortalLink } from './patient-portal.errors.js';
import {
  createPortalCredential,
  hashPortalCredential,
} from './portal-credential.js';

export interface IssuedPortalGrant {
  expiresAt: Date;
  grantId: string;
  previousGrantId: string | null;
  portalToken: string;
  portalUrl: string;
}

@Injectable()
export class PortalGrantService {
  constructor(
    private readonly database: DatabaseService,
    private readonly audit: AuditService,
    private readonly config: ConfigService,
  ) {}

  async issueForAppointment(
    clinicId: string,
    appointmentId: string,
    actor: { actorType: 'SYSTEM' } | { actorType: 'USER'; actorUserId: string },
  ): Promise<IssuedPortalGrant> {
    for (let attempt = 0; attempt < 3; attempt += 1) {
      const portalToken = createPortalCredential();
      try {
        return await this.database.client.$transaction((transaction) =>
          this.issueInTransaction(
            transaction,
            clinicId,
            appointmentId,
            actor,
            portalToken,
          ),
        );
      } catch (error: unknown) {
        if (!this.isUniqueConflict(error) || attempt === 2) throw error;
      }
    }
    throw new Error('Portal grant generation failed.');
  }

  async issueInTransaction(
    transaction: Prisma.TransactionClient,
    clinicId: string,
    appointmentId: string,
    actor: { actorType: 'SYSTEM' } | { actorType: 'USER'; actorUserId: string },
    portalToken = createPortalCredential(),
    initialStatus: 'ACTIVE' | 'PENDING' = 'ACTIVE',
  ): Promise<IssuedPortalGrant> {
    await transaction.$queryRaw`
            SELECT "id" FROM "appointments"
            WHERE "clinic_id" = ${clinicId}::uuid
              AND "id" = ${appointmentId}::uuid
            FOR UPDATE
          `;
    const appointment = await transaction.appointment.findFirst({
      include: {
        tokenQueueEntry: {
          include: { queueSession: { select: { endsAt: true } } },
        },
      },
      where: { clinicId, id: appointmentId },
    });
    if (appointment === null) throw invalidPortalLink();
    const expiresAt = new Date(
      this.appointmentAccessEnd(appointment).getTime() +
        PORTAL_GRANT_RETENTION_DAYS * 24 * 60 * 60 * 1000,
    );
    if (expiresAt <= new Date()) throw invalidPortalLink();
    const active = await transaction.appointmentPortalGrant.findFirst({
      where: { appointmentId, clinicId, status: 'ACTIVE' },
    });
    if (active !== null && initialStatus === 'ACTIVE') {
      const revokedAt = new Date();
      await transaction.appointmentPortalSession.updateMany({
        data: { revokedAt },
        where: { clinicId, grantId: active.id, revokedAt: null },
      });
      await transaction.appointmentPortalGrant.update({
        data: { revokedAt, status: 'REVOKED' },
        where: { id: active.id },
      });
    }
    const grant = await transaction.appointmentPortalGrant.create({
      data: {
        appointmentId,
        clinicId,
        expiresAt,
        status: initialStatus,
        tokenHash: hashPortalCredential(portalToken),
      },
    });
    if (initialStatus === 'PENDING') {
      await transaction.appointmentPortalGrant.updateMany({
        data: { revokedAt: new Date(), status: 'REVOKED' },
        where: {
          appointmentId,
          clinicId,
          id: { not: grant.id },
          status: 'PENDING',
        },
      });
    }
    await this.audit.record(transaction, {
      action:
        initialStatus === 'PENDING'
          ? 'PORTAL_GRANT_REPLACEMENT_STAGED'
          : active === null
            ? 'PORTAL_GRANT_ISSUED'
            : 'PORTAL_GRANT_ROTATED',
      actorType: actor.actorType,
      ...(actor.actorType === 'USER' ? { actorUserId: actor.actorUserId } : {}),
      after: {
        appointmentId,
        expiresAt: expiresAt.toISOString(),
        grantId: grant.id,
        status: initialStatus,
      },
      before:
        active === null ? {} : { grantId: active.id, status: active.status },
      clinicId,
      entityId: grant.id,
      entityType: 'APPOINTMENT_PORTAL_GRANT',
      requestId: currentRequestId(),
    });
    return {
      expiresAt,
      grantId: grant.id,
      previousGrantId: active?.id ?? null,
      portalToken,
      portalUrl: this.portalUrl(portalToken),
    };
  }

  private appointmentAccessEnd(appointment: {
    endAt: Date;
    bookingMode: 'TIME_SLOT' | 'TOKEN_QUEUE';
    tokenQueueEntry: { queueSession: { endsAt: Date } } | null;
  }): Date {
    return appointment.bookingMode === 'TOKEN_QUEUE' &&
      appointment.tokenQueueEntry !== null
      ? appointment.tokenQueueEntry.queueSession.endsAt
      : appointment.endAt;
  }

  private portalUrl(portalToken: string): string {
    const base = this.config.get<string>('PATIENT_PORTAL_BASE_URL');
    const fallback = this.config.get<string>('ADMIN_BASE_URL');
    const url = new URL('/a', base ?? fallback ?? 'http://localhost:3000');
    url.hash = `p=${portalToken}`;
    return url.toString();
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
