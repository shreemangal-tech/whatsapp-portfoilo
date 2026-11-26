import {
  ForbiddenException,
  Injectable,
  NotFoundException,
  BadRequestException,
} from '@nestjs/common';
import {
  responseObligationQuerySchema,
  responseObligationSchema,
  type ClinicRole,
} from '@clinic/contracts';
import { z } from 'zod';
import { DatabaseService } from '../../database/database.service.js';

@Injectable()
export class PortfolioObligationQueryService {
  constructor(private readonly database: DatabaseService) {}

  async list(
    clinicId: string,
    role: ClinicRole,
    conversationId: string,
    raw: unknown,
  ) {
    if (role !== 'OWNER')
      throw new ForbiddenException('Owner access required.');
    const query = responseObligationQuerySchema.safeParse(raw);
    if (!query.success)
      throw new BadRequestException(z.flattenError(query.error));
    const lane = await this.database.client.conversation.findFirst({
      where: {
        clinicId,
        id: conversationId,
        patient: { deletedAt: null },
        clinic: { deletedAt: null, portfolioActivatedAt: { not: null } },
      },
      select: { id: true },
    });
    if (!lane) throw new NotFoundException('Conversation not found.');
    const { limit, before, beforeId } = query.data;
    const rows = await this.database.client.responseObligation.findMany({
      where: {
        clinicId,
        conversationId,
        ...(before && beforeId
          ? {
              OR: [
                { createdAt: { lt: new Date(before) } },
                { createdAt: new Date(before), id: { lt: beforeId } },
              ],
            }
          : {}),
      },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: limit,
      select: {
        id: true,
        sourceTurnId: true,
        sourceSpanId: true,
        sourceMessageId: true,
        startUtf16: true,
        endUtf16: true,
        kind: true,
        state: true,
        createdAt: true,
        updatedAt: true,
      },
    });
    return rows.map((row) =>
      responseObligationSchema.parse({
        ...row,
        createdAt: row.createdAt.toISOString(),
        updatedAt: row.updatedAt.toISOString(),
      }),
    );
  }
}
