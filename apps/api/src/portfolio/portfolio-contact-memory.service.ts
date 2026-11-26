import { randomUUID } from 'node:crypto';
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { z } from 'zod';
import { AuditService } from '../audit/audit.service.js';
import { currentRequestId } from '../common/request-context.js';
import { DatabaseService } from '../database/database.service.js';
import { withTenantTransaction } from '../database/tenant-transaction-context.js';
import { assertSafeMemoryText } from './turns/memory-policy.js';
import { eraseContactMemoryInTransaction } from './turns/memory-store.js';

export interface OwnerMemoryAccess {
  role: string;
  readOnlySupport?: boolean | undefined;
}

const correctFactSchema = z.strictObject({
  valueText: z.string().trim().min(1).max(1000),
  expectedRevision: z.number().int().nonnegative().optional(),
});

const eraseMemoryInputSchema = z.strictObject({
  factId: z.uuid().optional(),
  field: z.string().trim().min(1).max(64).optional(),
  inquiryId: z.uuid().optional(),
  expectedEpoch: z.number().int().nonnegative().optional(),
});

@Injectable()
export class PortfolioContactMemoryService {
  constructor(
    private readonly database: DatabaseService,
    private readonly audit: AuditService,
  ) {}

  private assertOwnerWrite(access: OwnerMemoryAccess) {
    if (access.role !== 'OWNER' || access.readOnlySupport) {
      throw new ForbiddenException(
        'Only the authenticated owner can modify customer memory.',
      );
    }
  }

  private assertOwnerRead(access: OwnerMemoryAccess) {
    if (access.role !== 'OWNER') {
      throw new ForbiddenException(
        'Only the owner can inspect customer memory.',
      );
    }
  }

  async getContactMemory(
    clinicId: string,
    contactId: string,
    access: OwnerMemoryAccess,
  ) {
    this.assertOwnerRead(access);
    return withTenantTransaction(this.database.client, clinicId, async (tx) => {
      const contact = await tx.patient.findFirst({
        where: { clinicId, id: contactId, deletedAt: null },
        select: {
          id: true,
          name: true,
          whatsappE164: true,
          memoryEpoch: true,
          memoryRevision: true,
        },
      });
      if (!contact) throw new NotFoundException('Contact not found.');
      const [facts, tombstones, objectives] = await Promise.all([
        tx.customerMemoryFact.findMany({
          where: {
            clinicId,
            contactId,
            memoryEpoch: contact.memoryEpoch,
            status: { in: ['ACTIVE', 'CONFLICT', 'SUPERSEDED'] },
          },
          select: {
            id: true,
            inquiryId: true,
            field: true,
            value: true,
            provenance: true,
            status: true,
            revision: true,
            memoryEpoch: true,
            observedAt: true,
            recordedAt: true,
          },
          orderBy: [{ recordedAt: 'desc' }, { id: 'desc' }],
          take: 100,
        }),
        tx.customerMemoryTombstone.findMany({
          where: { clinicId, contactId },
          select: {
            id: true,
            field: true,
            inquiryId: true,
            sourceWatermark: true,
            memoryEpoch: true,
            actorKind: true,
            createdAt: true,
          },
          orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
          take: 50,
        }),
        tx.portfolioInquiry.findMany({
          where: { clinicId, contactId },
          select: {
            id: true,
            subject: true,
            status: true,
            updatedAt: true,
          },
          orderBy: [{ updatedAt: 'desc' }, { id: 'asc' }],
          take: 50,
        }),
      ]);
      return {
        contact: {
          id: contact.id,
          name: access.readOnlySupport ? null : contact.name,
          whatsappE164: access.readOnlySupport ? null : contact.whatsappE164,
          memoryEpoch: contact.memoryEpoch,
          memoryRevision: contact.memoryRevision,
        },
        facts: access.readOnlySupport ? [] : facts,
        tombstones,
        objectives,
      };
    });
  }

  async correctFact(
    clinicId: string,
    contactId: string,
    factId: string,
    rawBody: unknown,
    actorUserId: string,
    access: OwnerMemoryAccess,
  ) {
    this.assertOwnerWrite(access);
    const parsed = correctFactSchema.safeParse(rawBody);
    if (!parsed.success) {
      throw new BadRequestException(z.treeifyError(parsed.error));
    }
    let cleanText: string;
    try {
      cleanText = assertSafeMemoryText(parsed.data.valueText);
    } catch {
      throw new BadRequestException('Invalid customer memory value.');
    }

    return withTenantTransaction(this.database.client, clinicId, async (tx) => {
      await tx.$queryRaw`SELECT id FROM clinics WHERE id = ${clinicId}::uuid FOR UPDATE`;
      await tx.$queryRaw`SELECT id FROM patients WHERE clinic_id = ${clinicId}::uuid AND id = ${contactId}::uuid FOR UPDATE`;
      const patient = await tx.patient.findFirst({
        where: { clinicId, id: contactId, deletedAt: null },
        select: {
          id: true,
          name: true,
          memoryEpoch: true,
          memoryRevision: true,
        },
      });
      if (!patient) throw new NotFoundException('Contact not found.');
      if (
        parsed.data.expectedRevision !== undefined &&
        patient.memoryRevision !== parsed.data.expectedRevision
      ) {
        throw new ConflictException(
          'Customer memory changed concurrently. Refresh and retry.',
        );
      }

      const priorFact = await tx.customerMemoryFact.findFirst({
        where: {
          clinicId,
          contactId,
          id: factId,
          memoryEpoch: patient.memoryEpoch,
          status: { in: ['ACTIVE', 'CONFLICT'] },
        },
        select: {
          id: true,
          inquiryId: true,
          conversationId: true,
          sourceTurnId: true,
          field: true,
          value: true,
        },
      });
      if (!priorFact) throw new NotFoundException('Memory fact not found.');

      const sameScopeActive = await tx.customerMemoryFact.findMany({
        where: {
          clinicId,
          contactId,
          inquiryId: priorFact.inquiryId,
          field: priorFact.field,
          memoryEpoch: patient.memoryEpoch,
          status: { in: ['ACTIVE', 'CONFLICT'] },
        },
        select: { id: true },
      });
      const targets =
        priorFact.field === 'requirement'
          ? [priorFact.id]
          : sameScopeActive.map((item) => item.id);

      const [{ now }] = await tx.$queryRaw<[{ now: Date }]>`
        SELECT clock_timestamp() AS now
      `;
      const nextRevision = patient.memoryRevision + 1;
      const inserted = await tx.customerMemoryFact.create({
        data: {
          clinicId,
          contactId,
          inquiryId: priorFact.inquiryId,
          conversationId: priorFact.conversationId,
          sourceTurnId: priorFact.sourceTurnId,
          field: priorFact.field,
          value: { kind: 'OWNER_CORRECTED_TEXT', text: cleanText },
          provenance: 'OWNER_CONFIRMED',
          sourceSpans: [],
          observedAt: now,
          status: 'CONFLICT',
          revision: nextRevision,
          memoryEpoch: patient.memoryEpoch,
          idempotencyKey: `owner-correct:${randomUUID()}`,
        },
        select: {
          id: true,
          inquiryId: true,
          field: true,
          value: true,
          provenance: true,
          revision: true,
          memoryEpoch: true,
        },
      });
      await tx.customerMemoryFact.updateMany({
        where: {
          clinicId,
          contactId,
          id: { in: targets },
          memoryEpoch: patient.memoryEpoch,
          status: { in: ['ACTIVE', 'CONFLICT'] },
        },
        data: { status: 'SUPERSEDED', supersededById: inserted.id },
      });
      const active = await tx.customerMemoryFact.update({
        where: { id: inserted.id },
        data: { status: 'ACTIVE' },
        select: {
          id: true,
          inquiryId: true,
          field: true,
          value: true,
          provenance: true,
          status: true,
          revision: true,
          memoryEpoch: true,
        },
      });
      await tx.patient.update({
        where: { clinicId_id: { clinicId, id: contactId } },
        data: {
          memoryRevision: { increment: 1 },
          ...(priorFact.field === 'customerName' ? { name: cleanText } : {}),
        },
      });
      if (priorFact.field === 'customerName') {
        await tx.portfolioInquiry.updateMany({
          where: {
            clinicId,
            contactId,
            status: { in: ['NEW', 'FOLLOW_UP'] },
          },
          data: {
            customerName: cleanText,
            revision: { increment: 1 },
          },
        });
      }
      await this.audit.record(tx, {
        action: 'CUSTOMER_MEMORY_OWNER_CORRECTED',
        actorUserId,
        before: {
          priorFactId: priorFact.id,
          field: priorFact.field,
          value: priorFact.value,
          memoryRevision: patient.memoryRevision,
        },
        after: {
          factId: active.id,
          field: active.field,
          value: active.value,
          memoryRevision: nextRevision,
        },
        clinicId,
        entityId: active.id,
        entityType: 'CustomerMemoryFact',
        requestId: currentRequestId(),
      });
      return {
        fact: active,
        memoryEpoch: patient.memoryEpoch,
        memoryRevision: nextRevision,
      };
    });
  }

  async eraseMemory(
    clinicId: string,
    contactId: string,
    rawInput: unknown,
    actorUserId: string,
    access: OwnerMemoryAccess,
  ) {
    this.assertOwnerWrite(access);
    const parsed = eraseMemoryInputSchema.safeParse(rawInput ?? {});
    if (!parsed.success) {
      throw new BadRequestException(z.treeifyError(parsed.error));
    }
    return withTenantTransaction(this.database.client, clinicId, async (tx) => {
      await tx.$queryRaw`SELECT id FROM clinics WHERE id = ${clinicId}::uuid FOR UPDATE`;
      await tx.$queryRaw`SELECT id FROM patients WHERE clinic_id = ${clinicId}::uuid AND id = ${contactId}::uuid FOR UPDATE`;
      const patient = await tx.patient.findFirst({
        where: { clinicId, id: contactId, deletedAt: null },
        select: { id: true, memoryEpoch: true },
      });
      if (!patient) throw new NotFoundException('Contact not found.');
      if (
        parsed.data.expectedEpoch !== undefined &&
        patient.memoryEpoch !== parsed.data.expectedEpoch
      ) {
        throw new ConflictException(
          'Customer memory changed concurrently. Refresh and retry.',
        );
      }
      if (parsed.data.factId) {
        const fact = await tx.customerMemoryFact.findFirst({
          where: {
            clinicId,
            contactId,
            id: parsed.data.factId,
            status: { in: ['ACTIVE', 'CONFLICT'] },
          },
          select: { id: true },
        });
        if (!fact) throw new NotFoundException('Memory fact not found.');
      }
      const result = await eraseContactMemoryInTransaction(
        tx,
        clinicId,
        contactId,
        'OWNER',
        {
          ...(parsed.data.factId ? { factId: parsed.data.factId } : {}),
          ...(parsed.data.field ? { field: parsed.data.field } : {}),
          ...(parsed.data.inquiryId
            ? { inquiryId: parsed.data.inquiryId }
            : {}),
        },
      );
      await this.audit.record(tx, {
        action: 'CUSTOMER_MEMORY_OWNER_ERASED',
        actorUserId,
        before: {
          memoryEpoch: patient.memoryEpoch,
          factId: parsed.data.factId ?? null,
          field: parsed.data.field ?? null,
          inquiryId: parsed.data.inquiryId ?? null,
        },
        after: {
          epoch: result.epoch,
          field: result.field,
          scope: result.scope,
        },
        clinicId,
        entityId: contactId,
        entityType: 'Patient',
        requestId: currentRequestId(),
      });
      return { contactId, ...result };
    });
  }
}
