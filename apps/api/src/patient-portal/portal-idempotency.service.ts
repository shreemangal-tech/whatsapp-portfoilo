import { createHash } from 'node:crypto';

import { ConflictException, Injectable } from '@nestjs/common';

import {
  portalIdempotencyKeySchema,
  portalMutationResultSchema,
  type PortalMutationResult,
} from '@clinic/contracts';
import type { Prisma } from '@clinic/database';

@Injectable()
export class PortalIdempotencyService {
  digest(value: unknown): string {
    return createHash('sha256')
      .update(JSON.stringify(value), 'utf8')
      .digest('hex');
  }

  async replay(
    transaction: Prisma.TransactionClient,
    portalSessionId: string,
    rawKey: string | undefined,
    requestDigest: string,
  ): Promise<PortalMutationResult | null> {
    const key = portalIdempotencyKeySchema.safeParse(rawKey);
    if (!key.success) throw this.conflict();
    const existing =
      await transaction.appointmentPortalIdempotencyResult.findUnique({
        where: {
          portalSessionId_idempotencyKey: {
            idempotencyKey: key.data,
            portalSessionId,
          },
        },
      });
    if (existing === null) return null;
    if (existing.requestDigest.trim() !== requestDigest) throw this.conflict();
    const result = portalMutationResultSchema.safeParse(existing.resultJson);
    if (!result.success) throw this.conflict();
    return result.data;
  }

  async record(
    transaction: Prisma.TransactionClient,
    input: {
      clinicId: string;
      intentId: string;
      key: string;
      portalSessionId: string;
      requestDigest: string;
      result: PortalMutationResult;
    },
  ): Promise<void> {
    const key = portalIdempotencyKeySchema.safeParse(input.key);
    const result = portalMutationResultSchema.safeParse(input.result);
    if (!key.success || !result.success) throw this.conflict();
    await transaction.appointmentPortalIdempotencyResult.create({
      data: {
        clinicId: input.clinicId,
        expiresAt: new Date(Date.now() + 24 * 60 * 60_000),
        idempotencyKey: key.data,
        intentId: input.intentId,
        portalSessionId: input.portalSessionId,
        requestDigest: input.requestDigest,
        resultJson: result.data,
      },
    });
  }

  private conflict(): ConflictException {
    return new ConflictException({
      code: 'PORTAL_IDEMPOTENCY_CONFLICT',
      message: 'This request cannot be replayed.',
      statusCode: 409,
    });
  }
}
