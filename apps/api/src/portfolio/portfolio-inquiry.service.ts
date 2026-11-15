import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  listBusinessInquiriesQuerySchema,
  updateBusinessInquirySchema,
} from '@clinic/contracts';
import { z } from 'zod';
import type { Prisma } from '@clinic/database';
import { DatabaseService } from '../database/database.service.js';
import { AuditService } from '../audit/audit.service.js';
import { currentRequestId } from '../common/request-context.js';

const inboundSchema = z.strictObject({
  customerPhone: z.string().trim().min(5).max(30),
  customerName: z.string().trim().min(1).max(120).optional(),
  subject: z.string().trim().max(500),
  sourceMessageId: z.string().trim().min(1).max(255),
  receivedAt: z.iso.datetime({ offset: true }).optional(),
});

function whatsappPhone(raw: string): string {
  const digits = raw.replace(/\D/g, '');
  if (digits.length < 8 || digits.length > 15) {
    throw new BadRequestException(
      'A valid international WhatsApp number is required.',
    );
  }
  return `+${digits}`;
}

/**
 * Persistence adapter for the existing signed, tenant-resolved webhook worker.
 * A provider event is stored once; a closed customer case can be followed by
 * a separate new inquiry. No unauthenticated HTTP entry point is added.
 */
@Injectable()
export class PortfolioInquiryService {
  constructor(
    private readonly database: DatabaseService,
    private readonly audit: AuditService,
  ) {}

  async list(clinicId: string, rawQuery: unknown) {
    const parsed = listBusinessInquiriesQuerySchema.safeParse(rawQuery);
    if (!parsed.success) {
      throw new BadRequestException(z.treeifyError(parsed.error));
    }
    const { status, group, beforeUpdatedAt, beforeId, limit } = parsed.data;
    const statuses = group === 'OPEN' ? ['NEW', 'FOLLOW_UP'] : ['WON', 'LOST'];
    const before =
      beforeUpdatedAt && beforeId
        ? { updatedAt: new Date(beforeUpdatedAt), id: beforeId }
        : null;
    return this.database.client.portfolioInquiry.findMany({
      where: {
        clinicId,
        ...(status ? { status } : group ? { status: { in: statuses } } : {}),
        ...(before
          ? {
              OR: [
                { updatedAt: { lt: before.updatedAt } },
                { updatedAt: before.updatedAt, id: { lt: before.id } },
              ],
            }
          : {}),
      },
      orderBy: [{ updatedAt: 'desc' }, { id: 'desc' }],
      take: limit,
    });
  }

  async get(clinicId: string, id: string) {
    const inquiry = await this.database.client.portfolioInquiry.findFirst({
      where: { clinicId, id },
      include: {
        events: {
          orderBy: [{ receivedAt: 'desc' }, { id: 'desc' }],
          take: 100,
        },
      },
    });
    if (!inquiry) throw new NotFoundException('Inquiry not found.');
    const message = inquiry.sourceMessageId
      ? await this.database.client.message.findFirst({
          where: {
            clinicId,
            providerMessageId: inquiry.sourceMessageId,
            direction: 'INBOUND',
          },
          select: { conversationId: true },
        })
      : null;
    return { ...inquiry, conversationId: message?.conversationId ?? null };
  }

  async update(
    clinicId: string,
    role: string,
    id: string,
    raw: unknown,
    actorUserId: string,
  ) {
    if (role !== 'OWNER') {
      throw new ForbiddenException('Only the owner can update inquiries.');
    }
    const parsed = updateBusinessInquirySchema.safeParse(raw);
    if (!parsed.success) {
      throw new BadRequestException(z.treeifyError(parsed.error));
    }
    await this.database.client.$transaction(async (tx) => {
      // All owner edits for this tenant are ordered with incoming WhatsApp events.
      await tx.$queryRaw`SELECT id FROM clinics WHERE id = ${clinicId}::uuid FOR UPDATE`;
      const before = await tx.portfolioInquiry.findFirst({
        where: { clinicId, id },
        select: { status: true, notes: true },
      });
      if (!before) throw new NotFoundException('Inquiry not found.');
      const updated = await tx.portfolioInquiry.updateMany({
        where: { clinicId, id },
        data: {
          ...(parsed.data.status !== undefined
            ? { status: parsed.data.status }
            : {}),
          ...(parsed.data.notes !== undefined
            ? { notes: parsed.data.notes }
            : {}),
        },
      });
      if (updated.count !== 1)
        throw new NotFoundException('Inquiry not found.');
      await this.audit.record(tx, {
        action: 'BUSINESS_INQUIRY_UPDATED',
        actorUserId,
        before,
        after: {
          status: parsed.data.status ?? before.status,
          notes: parsed.data.notes ?? before.notes,
        },
        clinicId,
        entityId: id,
        entityType: 'BusinessInquiry',
        requestId: currentRequestId(),
      });
    });
    return this.get(clinicId, id);
  }

  async completeGuidedInquiry(
    tx: Prisma.TransactionClient,
    clinicId: string,
    sourceMessageId: string,
    customerName: string,
    subject: string,
  ): Promise<string> {
    const event = await tx.portfolioInquiryEvent.findUniqueOrThrow({
      where: { clinicId_sourceMessageId: { clinicId, sourceMessageId } },
      select: { inquiryId: true },
    });
    const updated = await tx.portfolioInquiry.updateMany({
      where: { clinicId, id: event.inquiryId },
      data: { customerName, subject },
    });
    if (updated.count !== 1) throw new NotFoundException('Inquiry not found.');
    return event.inquiryId;
  }

  async recordInbound(clinicId: string, raw: unknown) {
    const parsed = inboundSchema.safeParse(raw);
    if (!parsed.success)
      throw new BadRequestException(z.treeifyError(parsed.error));
    return this.database.client.$transaction((tx) =>
      this.recordInboundInTransaction(tx, clinicId, parsed.data),
    );
  }

  /** Reuses the signed webhook's transaction; avoids re-entering Prisma transactions. */
  async recordInboundInTransaction(
    tx: Prisma.TransactionClient,
    clinicId: string,
    raw: unknown,
  ) {
    const parsed = inboundSchema.safeParse(raw);
    if (!parsed.success)
      throw new BadRequestException(z.treeifyError(parsed.error));
    const input = parsed.data;
    const customerPhone = whatsappPhone(input.customerPhone);
    const receivedAt = input.receivedAt
      ? new Date(input.receivedAt)
      : new Date();
    // Serialize same-business inbound case selection and deduplication.
    await tx.$queryRaw`SELECT id FROM clinics WHERE id = ${clinicId}::uuid FOR UPDATE`;
    const duplicate = await tx.portfolioInquiryEvent.findUnique({
      where: {
        clinicId_sourceMessageId: {
          clinicId,
          sourceMessageId: input.sourceMessageId,
        },
      },
    });
    if (duplicate) {
      return tx.portfolioInquiry.findFirstOrThrow({
        where: { clinicId, id: duplicate.inquiryId },
      });
    }

    const active = await tx.portfolioInquiry.findFirst({
      where: {
        clinicId,
        customerPhone,
        status: { in: ['NEW', 'FOLLOW_UP'] },
      },
      orderBy: [{ lastMessageAt: 'desc' }, { createdAt: 'desc' }],
    });
    const inquiry = active
      ? await tx.portfolioInquiry.update({
          where: { id: active.id },
          data: {
            ...(input.customerName ? { customerName: input.customerName } : {}),
            lastMessageAt:
              active.lastMessageAt && active.lastMessageAt > receivedAt
                ? active.lastMessageAt
                : receivedAt,
          },
        })
      : await tx.portfolioInquiry.create({
          data: {
            clinicId,
            customerPhone,
            customerName: input.customerName ?? null,
            subject: input.subject,
            sourceMessageId: input.sourceMessageId,
            lastMessageAt: receivedAt,
          },
        });

    await tx.portfolioInquiryEvent.create({
      data: {
        clinicId,
        inquiryId: inquiry.id,
        sourceMessageId: input.sourceMessageId,
        content: input.subject,
        receivedAt,
      },
    });
    return inquiry;
  }
}
