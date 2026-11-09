import { appointmentSchema, type Appointment } from '@clinic/contracts';
import type { Prisma } from '@clinic/database';

export const appointmentInclude = {
  doctor: { select: { id: true, name: true } },
  events: { orderBy: [{ createdAt: 'asc' }, { id: 'asc' }] },
  patient: { select: { id: true, name: true, whatsappE164: true } },
  service: { select: { id: true, name: true } },
  tokenQueueEntry: {
    include: {
      queueSession: {
        select: {
          endsAt: true,
          startsAt: true,
          status: true,
          timezone: true,
        },
      },
    },
  },
} as const satisfies Prisma.AppointmentInclude;

export type AppointmentRecord = Prisma.AppointmentGetPayload<{
  include: typeof appointmentInclude;
}>;

export async function loadAppointment(
  transaction: Prisma.TransactionClient,
  clinicId: string,
  appointmentId: string,
): Promise<AppointmentRecord | null> {
  return transaction.appointment.findFirst({
    include: appointmentInclude,
    where: { clinicId, id: appointmentId },
  });
}

export function serializeAppointment(record: AppointmentRecord): Appointment {
  return appointmentSchema.parse({
    ...record,
    cancelledAt: record.cancelledAt?.toISOString() ?? null,
    createdAt: record.createdAt.toISOString(),
    endAt: record.endAt.toISOString(),
    events: record.events.map((event) => ({
      actorType: event.actorType,
      actorUserId: event.actorUserId,
      createdAt: event.createdAt.toISOString(),
      eventType: event.eventType,
      id: event.id,
      metadata: metadataRecord(event.metadataJson),
    })),
    startAt: record.startAt.toISOString(),
    tokenQueue:
      record.tokenQueueEntry === null
        ? null
        : {
            queueSessionId: record.tokenQueueEntry.queueSessionId,
            session: {
              endsAt: record.tokenQueueEntry.queueSession.endsAt.toISOString(),
              startsAt:
                record.tokenQueueEntry.queueSession.startsAt.toISOString(),
              status: record.tokenQueueEntry.queueSession.status,
              timezone: record.tokenQueueEntry.queueSession.timezone,
            },
            status: record.tokenQueueEntry.status,
            tokenNumber: record.tokenQueueEntry.tokenNumber,
          },
    updatedAt: record.updatedAt.toISOString(),
  });
}

export function appointmentSnapshot(
  appointment: Appointment,
): Prisma.InputJsonObject {
  return {
    ...appointment,
    doctor: { ...appointment.doctor },
    events: appointment.events.map((event): Prisma.InputJsonObject => ({
      ...event,
      metadata: event.metadata as Prisma.InputJsonObject,
    })),
    patient: { ...appointment.patient },
    service: appointment.service === null ? null : { ...appointment.service },
    tokenQueue:
      appointment.tokenQueue === null
        ? null
        : {
            ...appointment.tokenQueue,
            session: { ...appointment.tokenQueue.session },
          },
  };
}

function metadataRecord(value: Prisma.JsonValue): Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? value
    : {};
}
