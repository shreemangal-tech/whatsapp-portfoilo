import { Injectable } from '@nestjs/common';
import { DateTime } from 'luxon';
import {
  portalClinicAddress,
  maskPortalPatientName,
  maskPortalWhatsapp,
} from '@clinic/security';

import {
  patientPortalAppointmentSchema,
  portalExchangeSchema,
  type PatientPortalAppointment,
  type PortalExchange,
} from '@clinic/contracts';
import type { Prisma } from '@clinic/database';

import { DatabaseService } from '../database/database.service.js';
import {
  PORTAL_SESSION_ABSOLUTE_HOURS,
  PORTAL_SESSION_IDLE_MINUTES,
  PORTAL_SESSION_TOUCH_MINUTES,
} from './patient-portal.constants.js';
import {
  expiredPortalSession,
  invalidPortalInput,
  invalidPortalLink,
  invalidPortalSession,
} from './patient-portal.errors.js';
import {
  createPortalCredential,
  hashPortalCredential,
} from './portal-credential.js';

const portalAppointmentInclude = {
  clinic: true,
  doctor: { select: { name: true, specialization: true } },
  patient: { select: { name: true, whatsappE164: true } },
  service: { select: { name: true } },
  tokenQueueEntry: { include: { queueSession: true } },
} as const satisfies Prisma.AppointmentInclude;

type PortalAppointmentRecord = Prisma.AppointmentGetPayload<{
  include: typeof portalAppointmentInclude;
}>;

export interface PortalExchangeResult {
  appointment: PatientPortalAppointment;
  cookieExpiresAt: Date;
  sessionToken: string;
}

@Injectable()
export class PortalSessionService {
  constructor(private readonly database: DatabaseService) {}

  async exchange(rawInput: PortalExchange): Promise<PortalExchangeResult> {
    const parsed = portalExchangeSchema.safeParse(rawInput);
    if (!parsed.success) throw invalidPortalInput();
    const now = new Date();
    const portalTokenHash = hashPortalCredential(parsed.data.portalToken);
    const sessionToken = createPortalCredential();
    const sessionHash = hashPortalCredential(sessionToken);

    const result = await this.database.client.$transaction(
      async (transaction) => {
        const grant = await transaction.appointmentPortalGrant.findUnique({
          include: {
            appointment: { include: portalAppointmentInclude },
          },
          where: { tokenHash: portalTokenHash },
        });
        if (
          grant?.status !== 'ACTIVE' ||
          grant.appointment.clinic.status !== 'ACTIVE'
        ) {
          throw invalidPortalLink();
        }
        if (grant.expiresAt <= now) {
          await transaction.appointmentPortalGrant.update({
            data: { status: 'EXPIRED' },
            where: { id: grant.id },
          });
          await transaction.appointmentPortalSession.updateMany({
            data: { revokedAt: now },
            where: { grantId: grant.id, revokedAt: null },
          });
          return { expired: true as const };
        }
        const absoluteExpiresAt = new Date(
          Math.min(
            grant.expiresAt.getTime(),
            now.getTime() + PORTAL_SESSION_ABSOLUTE_HOURS * 60 * 60 * 1000,
          ),
        );
        await transaction.appointmentPortalSession.create({
          data: {
            absoluteExpiresAt,
            appointmentId: grant.appointmentId,
            clinicId: grant.clinicId,
            grantId: grant.id,
            lastSeenAt: now,
            sessionTokenHash: sessionHash,
          },
        });
        await transaction.appointmentPortalGrant.update({
          data: { lastUsedAt: now },
          where: { id: grant.id },
        });
        return {
          appointment: await this.serializeReadModel(
            transaction,
            grant.appointment,
          ),
          absoluteExpiresAt,
          expired: false as const,
        };
      },
    );
    if (result.expired) throw invalidPortalLink();
    return {
      appointment: result.appointment,
      cookieExpiresAt: result.absoluteExpiresAt,
      sessionToken,
    };
  }

  async read(
    sessionToken: string | undefined,
  ): Promise<PatientPortalAppointment> {
    const result = await this.database.client.$transaction(
      async (transaction) => {
        const authenticated = await this.requireActiveSession(
          transaction,
          sessionToken,
        );
        if (authenticated.status !== 'ACTIVE') return authenticated;
        const { session } = authenticated;
        const appointment = await transaction.appointment.findFirst({
          include: portalAppointmentInclude,
          where: { clinicId: session.clinicId, id: session.appointmentId },
        });
        if (appointment === null) throw invalidPortalSession();
        return {
          appointment: await this.serializeReadModel(transaction, appointment),
          status: 'ACTIVE' as const,
        };
      },
    );
    if (result.status === 'EXPIRED') throw expiredPortalSession();
    if (result.status === 'INVALID') throw invalidPortalSession();
    return result.appointment;
  }

  async logout(sessionToken: string | undefined): Promise<void> {
    if (sessionToken === undefined) return;
    await this.database.client.appointmentPortalSession.updateMany({
      data: { revokedAt: new Date() },
      where: {
        revokedAt: null,
        sessionTokenHash: hashPortalCredential(sessionToken),
      },
    });
  }

  async requireActiveSession(
    transaction: Prisma.TransactionClient,
    sessionToken: string | undefined,
  ) {
    if (sessionToken === undefined) throw invalidPortalSession();
    const now = new Date();
    const session = await transaction.appointmentPortalSession.findUnique({
      include: { grant: true },
      where: { sessionTokenHash: hashPortalCredential(sessionToken) },
    });
    if (session?.revokedAt !== null) throw invalidPortalSession();
    const idleExpiresAt = new Date(
      session.lastSeenAt.getTime() + PORTAL_SESSION_IDLE_MINUTES * 60 * 1000,
    );
    if (session.absoluteExpiresAt <= now || idleExpiresAt <= now) {
      await transaction.appointmentPortalSession.update({
        data: { revokedAt: now },
        where: { id: session.id },
      });
      return { status: 'EXPIRED' as const };
    }
    if (session.grant.status !== 'ACTIVE') {
      throw invalidPortalSession();
    }
    if (session.grant.expiresAt <= now) {
      await transaction.appointmentPortalGrant.update({
        data: { status: 'EXPIRED' },
        where: { id: session.grant.id },
      });
      await transaction.appointmentPortalSession.updateMany({
        data: { revokedAt: now },
        where: { grantId: session.grant.id, revokedAt: null },
      });
      return { status: 'INVALID' as const };
    }
    if (
      session.lastSeenAt.getTime() + PORTAL_SESSION_TOUCH_MINUTES * 60 * 1000 <=
      now.getTime()
    ) {
      await transaction.appointmentPortalSession.update({
        data: { lastSeenAt: now },
        where: { id: session.id },
      });
    }
    return { session, status: 'ACTIVE' as const };
  }

  private async serializeReadModel(
    transaction: Prisma.TransactionClient,
    appointment: PortalAppointmentRecord,
  ): Promise<PatientPortalAppointment> {
    const zone = appointment.timezone;
    const localStart = DateTime.fromJSDate(appointment.startAt, { zone });
    const localEnd = DateTime.fromJSDate(appointment.endAt, { zone });
    const common = {
      bookingReference: appointment.bookingReference,
      clinic: {
        address: this.address(appointment.clinic),
        latitude: appointment.clinic.latitude?.toNumber() ?? null,
        longitude: appointment.clinic.longitude?.toNumber() ?? null,
        name: appointment.clinic.name,
        phone: appointment.clinic.phone,
      },
      doctor: appointment.doctor,
      localDate: localStart.toISODate(),
      patient: {
        displayName: this.maskName(appointment.patient.name),
        maskedWhatsapp: this.maskWhatsapp(appointment.patient.whatsappE164),
      },
      service:
        appointment.service === null
          ? null
          : {
              currency: appointment.currency,
              feeMinor: appointment.feeMinor,
              name: appointment.service.name,
            },
      status: appointment.status,
    };
    const appointmentCanMutate = ['HELD', 'CONFIRMED'].includes(
      appointment.status,
    );
    const lastUpdatedAt = new Date().toISOString();

    if (
      appointment.bookingMode === 'TOKEN_QUEUE' &&
      appointment.tokenQueueEntry === null
    ) {
      throw invalidPortalSession();
    }

    if (appointment.tokenQueueEntry !== null) {
      const entry = appointment.tokenQueueEntry;
      const current = await transaction.tokenQueueEntry.findFirst({
        select: { tokenNumber: true },
        where: {
          clinicId: appointment.clinicId,
          queueSessionId: entry.queueSessionId,
          status: 'CURRENT',
        },
      });
      const patientsAhead = await transaction.tokenQueueEntry.count({
        where: {
          clinicId: appointment.clinicId,
          queueSessionId: entry.queueSessionId,
          status: { in: ['WAITING', 'CURRENT'] },
          tokenNumber: { lt: entry.tokenNumber },
        },
      });
      const sessionStart = DateTime.fromJSDate(entry.queueSession.startsAt, {
        zone: entry.queueSession.timezone,
      });
      const sessionEnd = DateTime.fromJSDate(entry.queueSession.endsAt, {
        zone: entry.queueSession.timezone,
      });
      const canMutate = appointmentCanMutate && entry.status === 'WAITING';
      const capabilities = {
        canCancel: canMutate,
        canReschedule: canMutate,
        requiresStepUp: canMutate,
      };
      return patientPortalAppointmentSchema.parse({
        appointment: {
          ...common,
          bookingMode: 'TOKEN_QUEUE',
          timeSlot: null,
          token: {
            currentTokenNumber: current?.tokenNumber ?? null,
            patientsAhead,
            queueStatus: entry.queueSession.status,
            yourTokenNumber: entry.tokenNumber,
          },
          tokenSession: {
            endLocalTime: sessionEnd.toFormat('HH:mm'),
            startLocalTime: sessionStart.toFormat('HH:mm'),
          },
        },
        capabilities,
        lastUpdatedAt,
      });
    }

    const capabilities = {
      canCancel: appointmentCanMutate,
      canReschedule: appointmentCanMutate,
      requiresStepUp: appointmentCanMutate,
    };
    return patientPortalAppointmentSchema.parse({
      appointment: {
        ...common,
        bookingMode: 'TIME_SLOT',
        timeSlot: {
          endLocalTime: localEnd.toFormat('HH:mm'),
          startLocalTime: localStart.toFormat('HH:mm'),
        },
        token: null,
        tokenSession: null,
      },
      capabilities,
      lastUpdatedAt,
    });
  }

  private address(clinic: {
    addressLine1: string | null;
    addressLine2: string | null;
    city: string | null;
    country: string | null;
    postalCode: string | null;
    state: string | null;
  }): string | null {
    return portalClinicAddress(clinic);
  }

  private maskName(name: string | null): string | null {
    return maskPortalPatientName(name);
  }

  private maskWhatsapp(value: string): string {
    return maskPortalWhatsapp(value);
  }
}
