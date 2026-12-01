import type {
  DeletionRecord,
  DeletionResource,
  DeletionPreview,
} from '@clinic/contracts';
import type { Prisma } from '@clinic/database';
import { deletionRecordNotFound } from './deletion.errors.js';

export async function listDeletionRecords(
  tx: Prisma.TransactionClient,
  resource: DeletionResource,
  clinicId: string,
  archived: boolean,
  after?: string,
): Promise<DeletionRecord[]> {
  switch (resource) {
    case 'patients':
      return (
        await tx.patient.findMany({
          where: { clinicId, deletedAt: archived ? { not: null } : null },
          orderBy: { id: 'asc' },
          take: 250,
          ...(after === undefined ? {} : { cursor: { id: after }, skip: 1 }),
        })
      ).map((p) => ({
        id: p.id,
        name: p.name ?? p.whatsappE164,
        archived: p.deletedAt !== null,
      }));
    case 'doctors':
      return (
        await tx.doctor.findMany({
          where: { clinicId, isActive: !archived },
          orderBy: { id: 'asc' },
          take: 250,
          ...(after === undefined ? {} : { cursor: { id: after }, skip: 1 }),
        })
      ).map((p) => ({ id: p.id, name: p.name, archived: !p.isActive }));
    case 'services':
      return (
        await tx.service.findMany({
          where: { clinicId, isActive: !archived },
          orderBy: { id: 'asc' },
          take: 250,
          ...(after === undefined ? {} : { cursor: { id: after }, skip: 1 }),
        })
      ).map((p) => ({ id: p.id, name: p.name, archived: !p.isActive }));
    case 'staff':
      return (
        await tx.clinicUser.findMany({
          include: { user: { select: { name: true } } },
          where: {
            clinicId,
            role: { not: 'OWNER' },
            status: archived ? 'DISABLED' : 'ACTIVE',
          },
          orderBy: { id: 'asc' },
          take: 250,
          ...(after === undefined ? {} : { cursor: { id: after }, skip: 1 }),
        })
      ).map((p) => ({
        id: p.id,
        name: p.user.name,
        archived: p.status === 'DISABLED',
      }));
    case 'clinics':
      return (
        await tx.clinic.findMany({
          where: { deletedAt: archived ? { not: null } : null },
          orderBy: { id: 'asc' },
          take: 250,
          ...(after === undefined ? {} : { cursor: { id: after }, skip: 1 }),
        })
      ).map((p) => ({
        id: p.id,
        name: p.name,
        archived: p.deletedAt !== null,
      }));
    case 'plans':
      return (
        await tx.plan.findMany({
          where: { isActive: !archived },
          orderBy: { id: 'asc' },
          take: 250,
          ...(after === undefined ? {} : { cursor: { id: after }, skip: 1 }),
        })
      ).map((p) => ({ id: p.id, name: p.name, archived: !p.isActive }));
  }
}

export async function deletionPreview(
  tx: Prisma.TransactionClient,
  resource: DeletionResource,
  id: string,
  clinicId: string,
): Promise<DeletionPreview> {
  let record: DeletionRecord | null = null;
  let patientPhone: string | undefined;
  switch (resource) {
    case 'patients': {
      const p = await tx.patient.findFirst({ where: { clinicId, id } });
      if (p) {
        patientPhone = p.whatsappE164;
        record = {
          id,
          name: p.name ?? p.whatsappE164,
          archived: p.deletedAt !== null,
        };
      }
      break;
    }
    case 'doctors': {
      const p = await tx.doctor.findFirst({ where: { clinicId, id } });
      if (p) record = { id, name: p.name, archived: !p.isActive };
      break;
    }
    case 'services': {
      const p = await tx.service.findFirst({ where: { clinicId, id } });
      if (p) record = { id, name: p.name, archived: !p.isActive };
      break;
    }
    case 'staff': {
      const p = await tx.clinicUser.findFirst({
        include: { user: { select: { name: true } } },
        where: { clinicId, id, role: { not: 'OWNER' } },
      });
      if (p)
        record = { id, name: p.user.name, archived: p.status === 'DISABLED' };
      break;
    }
    case 'clinics': {
      const p = await tx.clinic.findUnique({ where: { id } });
      if (p) record = { id, name: p.name, archived: p.deletedAt !== null };
      break;
    }
    case 'plans': {
      const p = await tx.plan.findUnique({ where: { id } });
      if (p) record = { id, name: p.name, archived: !p.isActive };
      break;
    }
  }
  if (record === null) throw deletionRecordNotFound();
  const blockers: string[] = [];
  const relatedRecords: Record<string, number> = {};
  if (!record.archived)
    blockers.push('Delete reversibly before permanent deletion.');
  if (
    resource === 'patients' ||
    resource === 'doctors' ||
    resource === 'services' ||
    resource === 'clinics'
  ) {
    const where: Prisma.AppointmentWhereInput = {
      clinicId: resource === 'clinics' ? id : clinicId,
      ...(resource === 'patients'
        ? { patientId: id }
        : resource === 'doctors'
          ? { doctorId: id }
          : resource === 'services'
            ? { serviceId: id }
            : {}),
    };
    relatedRecords.appointments = await tx.appointment.count({ where });
    relatedRecords.activeAppointments = await tx.appointment.count({
      where: {
        ...where,
        status: { in: ['HELD', 'CONFIRMED'] },
        OR: [
          { bookingMode: 'TIME_SLOT', endAt: { gte: new Date() } },
          {
            bookingMode: 'TOKEN_QUEUE',
            tokenQueueEntry: {
              is: { queueSession: { endsAt: { gte: new Date() } } },
            },
          },
        ],
      },
    });
    if (resource === 'patients' || resource === 'clinics') {
      const meetingWhere: Prisma.PortfolioMeetingWhereInput = {
        clinicId: resource === 'clinics' ? id : clinicId,
        ...(resource === 'patients' && patientPhone
          ? { customerPhone: patientPhone }
          : {}),
      };
      const portfolioMeetings = await tx.portfolioMeeting.count({
        where: meetingWhere,
      });
      const activePortfolioMeetings = await tx.portfolioMeeting.count({
        where: {
          ...meetingWhere,
          status: { in: ['PENDING', 'CONFIRMED'] },
          endsAt: { gte: new Date() },
        },
      });
      relatedRecords.portfolioMeetings = portfolioMeetings;
      relatedRecords.activePortfolioMeetings = activePortfolioMeetings;
      relatedRecords.appointments += portfolioMeetings;
      relatedRecords.activeAppointments += activePortfolioMeetings;
    }
    if (relatedRecords.activeAppointments > 0)
      blockers.push('Cancel or complete active appointments first.');
    if (
      (resource === 'doctors' || resource === 'services') &&
      relatedRecords.appointments > 0
    )
      blockers.push(
        'Appointment history references this record. Keep it reversibly deleted.',
      );
  }
  if (resource === 'doctors') {
    relatedRecords.queueSessions = await tx.tokenQueueSession.count({
      where: { clinicId, doctorId: id },
    });
    if (relatedRecords.queueSessions > 0)
      blockers.push('Queue history references this doctor. Keep it inactive.');
  }
  if (resource === 'patients' || resource === 'clinics') {
    const conversationWhere = {
      clinicId: resource === 'clinics' ? id : clinicId,
      ...(resource === 'patients' ? { patientId: id } : {}),
    };
    relatedRecords.conversations = await tx.conversation.count({
      where: conversationWhere,
    });
    relatedRecords.messages = await tx.message.count({
      where: { conversation: conversationWhere },
    });
    relatedRecords.pendingMessages = await tx.message.count({
      where: {
        conversation: conversationWhere,
        direction: 'OUTBOUND',
        OR: [
          { status: 'QUEUED' },
          { outboundSendState: { in: ['SENDING', 'UNCERTAIN'] } },
        ],
      },
    });
    if (relatedRecords.pendingMessages > 0)
      blockers.push(
        'Wait for pending or uncertain outbound messages to finish.',
      );
  }
  if (resource === 'clinics') {
    relatedRecords.payments = await tx.payment.count({
      where: { clinicId: id },
    });
    relatedRecords.businessPayments = await tx.businessPayment.count({
      where: { businessId: id },
    });
    relatedRecords.businessSubscriptions = await tx.businessSubscription.count({
      where: { businessId: id },
    });
    relatedRecords.payments += relatedRecords.businessPayments;
    if (relatedRecords.payments > 0)
      blockers.push(
        'Payment receipts are immutable. Keep this clinic reversibly deleted.',
      );
    relatedRecords.pendingWebhooks = await tx.webhookEvent.count({
      where: { clinicId: id, processingStatus: { in: ['RECEIVED', 'FAILED'] } },
    });
    if (relatedRecords.pendingWebhooks > 0)
      blockers.push(
        'Resolve pending webhook work before permanent clinic deletion.',
      );
  }
  if (resource === 'plans') {
    relatedRecords.subscriptions = await tx.clinicSubscription.count({
      where: { planId: id },
    });
    if (relatedRecords.subscriptions > 0)
      blockers.push(
        'Assigned plans preserve subscription history. Keep this plan archived.',
      );
  }
  return {
    ...record,
    resource,
    relatedRecords,
    blockers,
    permanentAllowed: blockers.length === 0,
  };
}
