import {
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';

import {
  patientHistory,
  patientPresentationStart,
  createPatientSchema,
  patientDetailSchema,
  patientSummarySchema,
  type CreatePatient,
  type PatientAppointmentSummary,
  type PatientDetail,
  type PatientSummary,
} from '@clinic/contracts';

import { AuditService } from '../audit/audit.service.js';
import { currentRequestId } from '../common/request-context.js';
import { DatabaseService } from '../database/database.service.js';

@Injectable()
export class PatientsService {
  constructor(
    private readonly database: DatabaseService,
    private readonly audit: AuditService,
  ) {}

  async create(
    clinicId: string,
    actorUserId: string,
    rawInput: CreatePatient,
  ): Promise<PatientSummary> {
    const input = createPatientSchema.parse(rawInput);
    const duplicate = await this.database.client.patient.findUnique({
      where: {
        clinicId_whatsappE164: {
          clinicId,
          whatsappE164: input.whatsappE164,
        },
      },
    });
    if (duplicate !== null) {
      throw new ConflictException({
        code: 'PATIENT_ALREADY_EXISTS',
        message:
          'A patient with this WhatsApp number already exists in this clinic.',
        patientId: duplicate.id,
      });
    }

    const patient = await this.database.client.$transaction(
      async (transaction) => {
        const created = await transaction.patient.create({
          data: {
            clinicId,
            email: input.email ?? null,
            name: input.name,
            whatsappE164: input.whatsappE164,
          },
        });
        await this.audit.record(transaction, {
          action: 'PATIENT_CREATED',
          actorUserId,
          after: {
            email: created.email,
            name: created.name,
            status: created.status,
            whatsappE164: created.whatsappE164,
          },
          before: {},
          clinicId,
          entityId: created.id,
          entityType: 'PATIENT',
          requestId: currentRequestId(),
        });
        return created;
      },
    );

    return patientSummarySchema.parse({
      appointmentCount: 0,
      email: patient.email,
      firstSeenAt: patient.firstSeenAt.toISOString(),
      id: patient.id,
      lastAppointmentAt: null,
      lastDoctor: null,
      lastSeenAt: patient.lastSeenAt.toISOString(),
      name: patient.name,
      nextAppointmentAt: null,
      status: patient.status,
      whatsappE164: patient.whatsappE164,
    });
  }

  async list(clinicId: string, search?: string): Promise<PatientSummary[]> {
    const query = search?.trim();
    const now = new Date();
    const patients = await this.database.client.patient.findMany({
      include: {
        _count: { select: { appointments: true } },
        appointments: {
          orderBy: { startAt: 'asc' },
          select: {
            bookingMode: true,
            startAt: true,
            tokenQueueEntry: {
              select: {
                queueSession: { select: { startsAt: true } },
              },
            },
          },
          take: 1,
          where: {
            OR: [
              { bookingMode: 'TIME_SLOT', startAt: { gte: now } },
              {
                bookingMode: 'TOKEN_QUEUE',
                tokenQueueEntry: {
                  is: { queueSession: { endsAt: { gte: now } } },
                },
              },
            ],
            status: { in: ['HELD', 'CONFIRMED'] },
          },
        },
      },
      orderBy: [{ lastSeenAt: 'desc' }, { id: 'asc' }],
      take: 250,
      where: {
        clinicId,
        deletedAt: null,
        ...(query === undefined || query === ''
          ? {}
          : {
              OR: [
                { name: { contains: query, mode: 'insensitive' } },
                { whatsappE164: { contains: query } },
                { email: { contains: query, mode: 'insensitive' } },
              ],
            }),
      },
    });
    const previousAppointments =
      await this.database.client.appointment.findMany({
        distinct: ['patientId'],
        include: {
          doctor: { select: { id: true, name: true } },
          tokenQueueEntry: {
            select: { queueSession: { select: { startsAt: true } } },
          },
        },
        orderBy: [{ patientId: 'asc' }, { startAt: 'desc' }, { id: 'desc' }],
        where: {
          clinicId,
          patientId: { in: patients.map((patient) => patient.id) },
          OR: [
            { bookingMode: 'TIME_SLOT', startAt: { lt: now } },
            {
              bookingMode: 'TOKEN_QUEUE',
              tokenQueueEntry: {
                is: { queueSession: { endsAt: { lt: now } } },
              },
            },
          ],
        },
      });
    const previousByPatient = new Map(
      previousAppointments.map((appointment) => [
        appointment.patientId,
        appointment,
      ]),
    );
    return patients.map((patient) =>
      patientSummarySchema.parse({
        appointmentCount: patient._count.appointments,
        email: patient.email,
        firstSeenAt: patient.firstSeenAt.toISOString(),
        id: patient.id,
        lastAppointmentAt:
          this.presentationStart(previousByPatient.get(patient.id)) ?? null,
        lastDoctor: previousByPatient.get(patient.id)?.doctor ?? null,
        lastSeenAt: patient.lastSeenAt.toISOString(),
        name: patient.name,
        nextAppointmentAt:
          this.presentationStart(patient.appointments[0]) ?? null,
        status: patient.status,
        whatsappE164: patient.whatsappE164,
      }),
    );
  }

  async get(clinicId: string, patientId: string): Promise<PatientDetail> {
    const now = new Date();
    const patient = await this.database.client.patient.findFirst({
      include: {
        _count: { select: { appointments: true } },
        appointments: {
          include: {
            doctor: true,
            service: true,
            tokenQueueEntry: { include: { queueSession: true } },
          },
          orderBy: [{ startAt: 'desc' }, { id: 'desc' }],
          take: 100,
        },
        conversations: {
          orderBy: { updatedAt: 'desc' },
          select: { id: true },
          take: 1,
        },
      },
      where: { clinicId, id: patientId },
    });
    if (patient === null) {
      throw new NotFoundException({
        code: 'PATIENT_NOT_FOUND',
        message: 'Patient was not found in this clinic.',
      });
    }

    const appointments = patient.appointments.map((appointment) =>
      this.serializeAppointment(appointment),
    );
    const {
      upcomingAppointments,
      previousAppointments,
      lastAppointment,
      doctorsSeen,
      servicesUsed,
    } = patientHistory(appointments, now.getTime());
    return patientDetailSchema.parse({
      appointmentCount: patient._count.appointments,
      conversationId: patient.conversations[0]?.id ?? null,
      doctorsSeen,
      email: patient.email,
      firstSeenAt: patient.firstSeenAt.toISOString(),
      id: patient.id,
      lastAppointmentAt:
        lastAppointment === undefined
          ? null
          : patientPresentationStart(lastAppointment),
      lastDoctor: lastAppointment?.doctor ?? null,
      lastSeenAt: patient.lastSeenAt.toISOString(),
      name: patient.name,
      nextAppointmentAt:
        upcomingAppointments[0]?.tokenQueue?.session.startsAt ??
        upcomingAppointments[0]?.startAt ??
        null,
      previousAppointments,
      servicesUsed,
      status: patient.status,
      upcomingAppointments,
      whatsappE164: patient.whatsappE164,
    });
  }

  private serializeAppointment(appointment: {
    bookingMode: 'TIME_SLOT' | 'TOKEN_QUEUE';
    bookingReference: string;
    doctor: { id: string; name: string };
    endAt: Date;
    id: string;
    service: { id: string; name: string } | null;
    startAt: Date;
    status: 'HELD' | 'CONFIRMED' | 'CANCELLED' | 'COMPLETED' | 'NO_SHOW';
    tokenQueueEntry: {
      queueSessionId: string;
      status: 'WAITING' | 'CURRENT' | 'COMPLETED' | 'CANCELLED' | 'NO_SHOW';
      tokenNumber: number;
      queueSession: {
        endsAt: Date;
        startsAt: Date;
        status: 'OPEN' | 'CLOSED';
        timezone: string;
      };
    } | null;
  }): PatientAppointmentSummary {
    return {
      bookingMode: appointment.bookingMode,
      bookingReference: appointment.bookingReference,
      doctor: appointment.doctor,
      endAt: appointment.endAt.toISOString(),
      id: appointment.id,
      service: appointment.service,
      startAt: appointment.startAt.toISOString(),
      status: appointment.status,
      tokenQueue:
        appointment.tokenQueueEntry === null
          ? null
          : {
              queueSessionId: appointment.tokenQueueEntry.queueSessionId,
              session: {
                endsAt:
                  appointment.tokenQueueEntry.queueSession.endsAt.toISOString(),
                startsAt:
                  appointment.tokenQueueEntry.queueSession.startsAt.toISOString(),
                status: appointment.tokenQueueEntry.queueSession.status,
                timezone: appointment.tokenQueueEntry.queueSession.timezone,
              },
              status: appointment.tokenQueueEntry.status,
              tokenNumber: appointment.tokenQueueEntry.tokenNumber,
            },
    };
  }

  private presentationStart(
    appointment:
      | {
          bookingMode: 'TIME_SLOT' | 'TOKEN_QUEUE';
          startAt: Date;
          tokenQueueEntry: {
            queueSession: { startsAt: Date };
          } | null;
        }
      | null
      | undefined,
  ): string | null {
    if (appointment === null || appointment === undefined) return null;
    return patientPresentationStart({
      bookingMode: appointment.bookingMode,
      startAt: appointment.startAt.toISOString(),
      tokenQueue:
        appointment.tokenQueueEntry === null
          ? null
          : {
              session: {
                startsAt:
                  appointment.tokenQueueEntry.queueSession.startsAt.toISOString(),
              },
            },
    });
  }
}
