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
import { DatabaseService } from '../database/database.service.js';

const inboundSchema = z.strictObject({
  customerPhone: z.string().trim().min(5).max(30),
  customerName: z.string().trim().min(1).max(120).optional(),
  subject: z.string().trim().max(500),
  sourceMessageId: z.string().trim().min(1).max(255),
  receivedAt: z.iso.datetime({ offset: true }).optional(),
});

/**
 * Shared persistence adapter for the existing verified WhatsApp webhook worker.
 * Do not expose recordInbound as a public unauthenticated HTTP endpoint.
 */
@Injectable()
export class PortfolioInquiryService {
  constructor(private readonly database: DatabaseService) {}

  async list(clinicId: string, rawQuery: unknown) {
    const parsed = listBusinessInquiriesQuerySchema.safeParse(rawQuery);
    if (!parsed.success)
      throw new BadRequestException(z.treeifyError(parsed.error));
    return this.database.client.portfolioInquiry.findMany({
      where: {
        clinicId,
        ...(parsed.data.status ? { status: parsed.data.status } : {}),
      },
      orderBy: { updatedAt: 'desc' },
      take: parsed.data.limit,
    });
  }

  async get(clinicId: string, id: string) {
    const inquiry = await this.database.client.portfolioInquiry.findFirst({
      where: { clinicId, id },
    });
    if (!inquiry) throw new NotFoundException('Inquiry not found.');
    return inquiry;
  }

  async update(clinicId: string, role: string, id: string, raw: unknown) {
    if (role !== 'OWNER')
      throw new ForbiddenException('Only the owner can update inquiries.');
    const parsed = updateBusinessInquirySchema.safeParse(raw);
    if (!parsed.success)
      throw new BadRequestException(z.treeifyError(parsed.error));
    const updated = await this.database.client.portfolioInquiry.updateMany({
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
    if (updated.count !== 1) throw new NotFoundException('Inquiry not found.');
    return this.get(clinicId, id);
  }

  async recordInbound(clinicId: string, raw: unknown) {
    const parsed = inboundSchema.safeParse(raw);
    if (!parsed.success)
      throw new BadRequestException(z.treeifyError(parsed.error));
    const input = parsed.data;
    const receivedAt = input.receivedAt
      ? new Date(input.receivedAt)
      : new Date();
    // One lead per business/customer. Repeated webhook deliveries must not reset status or notes.
    return this.database.client.portfolioInquiry.upsert({
      where: {
        clinicId_customerPhone: {
          clinicId,
          customerPhone: input.customerPhone,
        },
      },
      create: {
        clinicId,
        customerPhone: input.customerPhone,
        customerName: input.customerName ?? null,
        subject: input.subject,
        sourceMessageId: input.sourceMessageId,
        lastMessageAt: receivedAt,
      },
      update: {
        // Leave owner-maintained status and notes untouched on subsequent inbound messages.
        ...(input.customerName ? { customerName: input.customerName } : {}),
        lastMessageAt: receivedAt,
      },
    });
  }
}
