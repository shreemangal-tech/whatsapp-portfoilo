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
      const patient = await tx.patient.findFirst({
        where: { clinicId, id },
        select: { whatsappE164: true },
      });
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
      const inquiryScope: Prisma.PortfolioInquiryWhereInput = {
        clinicId,
        OR: [
          { contactId: id },
          ...(patient?.whatsappE164
            ? [{ customerPhone: patient.whatsappE164 }]
            : []),
        ],
      };
      const inquiries = await tx.portfolioInquiry.findMany({
        where: inquiryScope,
        select: { id: true },
      });
      const inquiryIds = inquiries.map((item) => item.id);
      const conversations = await tx.conversation.findMany({
        where: { clinicId, patientId: id },
        select: { id: true },
      });
      const conversationIds = conversations.map((item) => item.id);
      await tx.portfolioObjectiveEvidence.deleteMany({
        where: {
          clinicId,
          OR: [
            { contactId: id },
            ...(inquiryIds.length ? [{ inquiryId: { in: inquiryIds } }] : []),
          ],
        },
      });
      await tx.customerMemoryFact.deleteMany({
        where: {
          clinicId,
          OR: [
            { contactId: id },
            ...(inquiryIds.length ? [{ inquiryId: { in: inquiryIds } }] : []),
          ],
        },
      });
      await tx.customerMemoryTombstone.deleteMany({
        where: {
          clinicId,
          OR: [
            { contactId: id },
            ...(inquiryIds.length ? [{ inquiryId: { in: inquiryIds } }] : []),
          ],
        },
      });
      await tx.responseObligation.deleteMany({
        where: {
          clinicId,
          OR: [
            { contactId: id },
            ...(inquiryIds.length ? [{ inquiryId: { in: inquiryIds } }] : []),
          ],
        },
      });
      if (inquiryIds.length) {
        await tx.portfolioInquiry.deleteMany({
          where: { clinicId, id: { in: inquiryIds } },
        });
      }
      if (patient?.whatsappE164) {
        const webhookScope: Prisma.WebhookEventWhereInput = {
          clinicId,
          OR: [
            {
              payloadJson: {
                path: ['fromE164'],
                equals: patient.whatsappE164,
              },
            },
            {
              payloadJson: {
                path: ['recipientE164'],
                equals: patient.whatsappE164,
              },
            },
          ],
        };
        // Stored provider events are normalized. Prevent unfinished events from
        // recreating an erased contact, then redact their personal payloads.
        await tx.webhookEvent.updateMany({
          where: {
            ...webhookScope,
            processingStatus: { in: ['RECEIVED', 'FAILED'] },
          },
          data: {
            processingStatus: 'IGNORED',
            processedAt: new Date(),
            error: null,
          },
        });
        await tx.webhookEvent.updateMany({
          where: webhookScope,
          data: { payloadJson: { retained: false } },
        });
        await tx.portfolioMeeting.deleteMany({
          where: { clinicId, customerPhone: patient.whatsappE164 },
        });
      }
      if (conversationIds.length) {
        await tx.portfolioTurnAdmission.deleteMany({
          where: { clinicId, conversationId: { in: conversationIds } },
        });
        await tx.portfolioAiReplyAttempt.deleteMany({
          where: { clinicId, conversationId: { in: conversationIds } },
        });
      }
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
      await tx.portfolioObjectiveEvidence.deleteMany({
        where: { clinicId: id },
      });
      await tx.customerMemoryFact.deleteMany({ where: { clinicId: id } });
      await tx.customerMemoryTombstone.deleteMany({ where: { clinicId: id } });
      await tx.responseObligation.deleteMany({ where: { clinicId: id } });
      await tx.portfolioTurnAdmission.deleteMany({ where: { clinicId: id } });
      await tx.portfolioAiReplyAttempt.deleteMany({ where: { clinicId: id } });
      await tx.portfolioInquiry.deleteMany({ where: { clinicId: id } });
      await tx.portfolioMeeting.deleteMany({ where: { clinicId: id } });
      await tx.portfolioTask.deleteMany({ where: { clinicId: id } });
      await tx.webhookEvent.deleteMany({ where: { clinicId: id } });
      await tx.appointment.deleteMany({ where: { clinicId: id } });
      await tx.conversation.deleteMany({ where: { clinicId: id } });
      await tx.tokenQueueSession.deleteMany({ where: { clinicId: id } });
      await tx.doctor.deleteMany({ where: { clinicId: id } });
      // Paid receipts are immutable and are blocked by the deletion preview.
      await tx.businessSubscription.deleteMany({ where: { businessId: id } });
      await tx.clinicSubscription.deleteMany({ where: { clinicId: id } });
      await tx.auditLog.updateMany({
        where: { clinicId: id },
        data: { deletedClinicId: id },
      });
      await tx.clinic.delete({ where: { id } });
      break;
  }
}
