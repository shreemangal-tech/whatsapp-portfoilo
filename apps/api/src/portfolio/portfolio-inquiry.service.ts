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
import { readObjectiveMemoryPreview } from './objectives/objective-memory-preview.js';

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
    const { status, group, search, dueOnly, beforeUpdatedAt, beforeId, limit } =
      parsed.data;
    const statuses = group === 'OPEN' ? ['NEW', 'FOLLOW_UP'] : ['WON', 'LOST'];
    const before =
      beforeUpdatedAt && beforeId
        ? { updatedAt: new Date(beforeUpdatedAt), id: beforeId }
        : null;
    const where: Prisma.PortfolioInquiryWhereInput = {
      clinicId,
      ...(status ? { status } : group ? { status: { in: statuses } } : {}),
      ...(dueOnly
        ? {
            followUpAt: { lte: new Date() },
            status: { in: ['NEW', 'FOLLOW_UP'] },
          }
        : {}),
      AND: [
        ...(search
          ? [
              {
                OR: [
                  {
                    customerName: {
                      contains: search,
                      mode: 'insensitive' as const,
                    },
                  },
                  { customerPhone: { contains: search } },
                  {
                    subject: { contains: search, mode: 'insensitive' as const },
                  },
                  {
                    aiPurpose: {
                      contains: search,
                      mode: 'insensitive' as const,
                    },
                  },
                  {
                    aiSummary: {
                      contains: search,
                      mode: 'insensitive' as const,
                    },
                  },
                ],
              },
            ]
          : []),
        ...(before
          ? [
              {
                OR: [
                  { updatedAt: { lt: before.updatedAt } },
                  { updatedAt: before.updatedAt, id: { lt: before.id } },
                ],
              },
            ]
          : []),
      ],
    };
    return this.database.client.portfolioInquiry.findMany({
      where,
      orderBy: [{ updatedAt: 'desc' }, { id: 'desc' }],
      take: limit,
    });
  }

  async stats(clinicId: string) {
    const now = new Date();
    const [newCount, followUp, won, lost, due] = await Promise.all([
      this.database.client.portfolioInquiry.count({
        where: { clinicId, status: 'NEW' },
      }),
      this.database.client.portfolioInquiry.count({
        where: { clinicId, status: 'FOLLOW_UP' },
      }),
      this.database.client.portfolioInquiry.count({
        where: { clinicId, status: 'WON' },
      }),
      this.database.client.portfolioInquiry.count({
        where: { clinicId, status: 'LOST' },
      }),
      this.database.client.portfolioInquiry.count({
        where: {
          clinicId,
          status: { in: ['NEW', 'FOLLOW_UP'] },
          followUpAt: { lte: now },
        },
      }),
    ]);
    return {
      active: newCount + followUp,
      new: newCount,
      followUp,
      won,
      lost,
      due,
    };
  }

  async get(clinicId: string, id: string, ownerPreview = false) {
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
    const conversationId =
      inquiry.conversationId ?? message?.conversationId ?? null;
    const evidenceIds = z
      .array(z.uuid())
      .max(10)
      .safeParse(inquiry.aiEvidenceMessageIds);
    const evidence =
      evidenceIds.success && conversationId
        ? await this.database.client.message.findMany({
            where: {
              clinicId,
              conversationId,
              id: { in: evidenceIds.data },
              direction: 'INBOUND',
              messageType: 'TEXT',
            },
            select: { id: true, textBody: true, createdAt: true },
            orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
            take: 10,
          })
        : [];
    // A global switch alone must not opt every customer into an unaccepted path.
    const previewTenants = (
      process.env.PORTFOLIO_P2_MEMORY_PREVIEW_TENANTS ?? ''
    )
      .split(',')
      .map((value) => value.trim());
    const memoryPreview =
      ownerPreview &&
      process.env.PORTFOLIO_P2_MEMORY_PREVIEW === 'true' &&
      previewTenants.includes(clinicId)
        ? await readObjectiveMemoryPreview(this.database.client, clinicId, id)
        : undefined;
    return {
      ...inquiry,
      ...(memoryPreview === undefined ? {} : { memoryPreview }),
      conversationId,
      evidence: evidence.map(({ id, textBody, createdAt }) => ({
        id,
        text: textBody ?? '',
        receivedAt: createdAt,
      })),
    };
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
        select: { status: true, notes: true, followUpAt: true },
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
          ...(parsed.data.followUpAt !== undefined
            ? {
                followUpAt:
                  parsed.data.followUpAt === null
                    ? null
                    : new Date(parsed.data.followUpAt),
              }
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
          followUpAt:
            parsed.data.followUpAt === undefined
              ? before.followUpAt
              : parsed.data.followUpAt,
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
    input: {
      sourceMessageId: string;
      customerPhone: string;
      customerName: string;
      subject: string;
      details: string;
      receivedAt: string;
    },
  ): Promise<string> {
    const { details, ...inquiry } = input;
    const saved = await this.recordInboundInTransaction(
      tx,
      clinicId,
      inquiry,
      details,
    );
    return saved.id;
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
    details?: string,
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
            ...(details === undefined ? {} : { subject: input.subject }),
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
        content: details ?? input.subject,
        receivedAt,
      },
    });
    return inquiry;
  }
}
