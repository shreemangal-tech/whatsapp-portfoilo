import type { DeletionResource } from '@clinic/contracts';
import { Prisma } from '@clinic/database';

const tables: Record<DeletionResource, string> = {
  patients: 'patients',
  doctors: 'doctors',
  services: 'services',
  staff: 'clinic_users',
  clinics: 'clinics',
  plans: 'plans',
};

export async function lockDeletionRecord(
  tx: Prisma.TransactionClient,
  resource: DeletionResource,
  id: string,
  clinicId: string,
): Promise<void> {
  // Table names come exclusively from this enum map, never from request text.
  await tx.$queryRaw(Prisma.sql`SELECT id FROM ${Prisma.raw(tables[resource])}
    WHERE id = ${id}::uuid ${resource !== 'clinics' && resource !== 'plans' ? Prisma.sql`AND clinic_id = ${clinicId}::uuid` : Prisma.empty} FOR UPDATE`);
}

export async function purgeRecord(
  tx: Prisma.TransactionClient,
  resource: DeletionResource,
  id: string,
  clinicId: string,
): Promise<void> {
  switch (resource) {
    case 'patients': {
      const messages = await tx.message.findMany({
        where: {
          clinicId,
          direction: 'OUTBOUND',
          conversation: { patientId: id },
        },
        select: { id: true, providerMessageId: true },
      });
      if (messages.length > 0)
        await tx.purgedMessageReference.createMany({
          data: messages.map((message) => ({
            clinicId,
            messageId: message.id,
            providerMessageId: message.providerMessageId,
          })),
          skipDuplicates: true,
        });
      await tx.appointment.deleteMany({ where: { clinicId, patientId: id } });
      await tx.conversation.deleteMany({ where: { clinicId, patientId: id } });
      await tx.patient.deleteMany({ where: { clinicId, id } });
      break;
    }
    case 'doctors':
      await tx.doctor.deleteMany({ where: { clinicId, id } });
      break;
    case 'services':
      await tx.service.deleteMany({ where: { clinicId, id } });
      break;
    case 'staff': {
      const member = await tx.clinicUser.findFirstOrThrow({
        where: { clinicId, id },
      });
      await tx.doctor.updateMany({
        where: { clinicId, userId: member.userId },
        data: { userId: null },
      });
      await tx.clinicUser.deleteMany({
        where: { clinicId, id, role: { not: 'OWNER' } },
      });
      break;
    }
    case 'plans':
      await tx.plan.delete({ where: { id } });
      break;
    case 'clinics':
      await tx.webhookEvent.deleteMany({ where: { clinicId: id } });
      await tx.appointment.deleteMany({ where: { clinicId: id } });
      await tx.conversation.deleteMany({ where: { clinicId: id } });
      await tx.tokenQueueSession.deleteMany({ where: { clinicId: id } });
      await tx.doctor.deleteMany({ where: { clinicId: id } });
      await tx.clinicSubscription.deleteMany({ where: { clinicId: id } });
      await tx.auditLog.updateMany({
        where: { clinicId: id },
        data: { deletedClinicId: id },
      });
      await tx.clinic.delete({ where: { id } });
      break;
  }
}
