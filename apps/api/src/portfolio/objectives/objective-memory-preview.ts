import type { PrismaClient } from '@clinic/database';
import { withTenantTransaction } from '../../database/tenant-transaction-context.js';

/** Internal, owner-authorized preview only; not a model prompt or public export. */
export async function readObjectiveMemoryPreview(
  db: PrismaClient,
  clinicId: string,
  inquiryId: string,
) {
  return withTenantTransaction(db, clinicId, async (tx) => {
    await tx.$queryRaw`SELECT id FROM clinics WHERE id = ${clinicId}::uuid FOR UPDATE`;
    const inquiry = await tx.portfolioInquiry.findFirst({
      where: { clinicId, id: inquiryId },
      select: { contactId: true },
    });
    if (!inquiry?.contactId) return { status: 'UNLINKED' as const };
    const contactId = inquiry.contactId;
    await tx.$queryRaw`SELECT id FROM patients WHERE clinic_id = ${clinicId}::uuid AND id = ${contactId}::uuid FOR UPDATE`;
    const contact = await tx.patient.findFirst({
      where: { clinicId, id: contactId, deletedAt: null },
      select: { memoryEpoch: true },
    });
    if (
      !contact ||
      (await tx.customerMemoryTombstone.findFirst({
        where: { clinicId, contactId },
        select: { id: true },
      }))
    )
      return { status: 'REDACTION_REQUIRED' as const };
    const [clock] = await tx.$queryRaw<
      { now: Date }[]
    >`SELECT clock_timestamp() AS now`;
    if (!clock) throw new Error('OBJECTIVE_MEMORY_CLOCK_UNAVAILABLE');
    const scope = { clinicId, contactId };
    const related = await tx.portfolioInquiry.findMany({
      where: {
        ...scope,
        id: { not: inquiryId },
        status: { in: ['NEW', 'FOLLOW_UP'] },
      },
      select: { id: true, subject: true, status: true, updatedAt: true },
      orderBy: [{ updatedAt: 'desc' }, { id: 'asc' }],
      take: 21,
    });
    const facts = await tx.customerMemoryFact.findMany({
      where: {
        ...scope,
        memoryEpoch: contact.memoryEpoch,
        status: { in: ['ACTIVE', 'CONFLICT'] },
        AND: [
          { OR: [{ inquiryId: null }, { inquiryId }] },
          { OR: [{ validUntil: null }, { validUntil: { gt: clock.now } }] },
        ],
      },
      select: {
        id: true,
        field: true,
        inquiryId: true,
        value: true,
        status: true,
        provenance: true,
        observedAt: true,
      },
      orderBy: [{ field: 'asc' }, { observedAt: 'desc' }, { id: 'asc' }],
      take: 51,
    });
    const evidence = await tx.portfolioObjectiveEvidence.findMany({
      where: { ...scope, inquiryId },
      select: {
        id: true,
        sourceMessageId: true,
        startUtf16: true,
        endUtf16: true,
        observedAt: true,
      },
      orderBy: [{ observedAt: 'desc' }, { id: 'asc' }],
      take: 51,
    });
    const pending = await tx.responseObligation.count({
      where: {
        ...scope,
        inquiryId,
        state: {
          in: [
            'OPEN',
            'PLANNED',
            'DISPATCHED',
            'CAPTURED_FOR_OWNER',
            'DELIVERY_FAILED_NEEDS_RECOVERY',
          ],
        },
      },
    });
    return {
      status: 'READY' as const,
      related: related.slice(0, 20),
      facts: facts.slice(0, 50).map(({ value, ...fact }) => ({
        ...fact,
        text:
          value !== null &&
          typeof value === 'object' &&
          !Array.isArray(value) &&
          value.kind === 'CUSTOMER_STATED_TEXT' &&
          typeof value.text === 'string'
            ? value.text
            : null,
      })),
      evidence: evidence.slice(0, 50),
      pending,
      limited: related.length > 20 || facts.length > 50 || evidence.length > 50,
    };
  });
}
