import {
  Injectable,
  type OnApplicationBootstrap,
  type OnApplicationShutdown,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { PinoLogger } from 'nestjs-pino';

import {
  payloadRetentionResultSchema,
  type PayloadRetentionResult,
} from '@clinic/contracts';
import { Prisma } from '@clinic/database';

import { DatabaseService } from '../database/database.service.js';

const DAY_MS = 24 * 60 * 60_000;

@Injectable()
export class PayloadRetentionService
  implements OnApplicationBootstrap, OnApplicationShutdown
{
  private timer: NodeJS.Timeout | undefined;

  constructor(
    private readonly database: DatabaseService,
    private readonly config: ConfigService,
    private readonly logger: PinoLogger,
  ) {
    logger.setContext(PayloadRetentionService.name);
  }

  onApplicationBootstrap(): void {
    if (
      !this.enabled() ||
      this.config.get<string>('QUEUE_WORKERS_ENABLED') !== 'true'
    )
      return;
    void this.run().catch((error: unknown) => {
      this.logger.error({ err: error }, 'Provider payload retention failed');
    });
    this.timer = setInterval(() => {
      void this.run().catch((error: unknown) => {
        this.logger.error({ err: error }, 'Provider payload retention failed');
      });
    }, DAY_MS);
    this.timer.unref();
  }

  onApplicationShutdown(): void {
    if (this.timer !== undefined) clearInterval(this.timer);
  }

  async run(clinicId?: string): Promise<PayloadRetentionResult> {
    const cutoff = new Date(Date.now() - this.retentionDays() * DAY_MS);
    const result = await this.database.client.$transaction(async (tx) => {
      const [lock] = await tx.$queryRaw<
        { acquired: boolean }[]
      >`SELECT pg_try_advisory_xact_lock(hashtextextended('provider-payload-retention', 0)) AS acquired`;
      if (!lock?.acquired) {
        return { messagePayloadsRedacted: 0, webhookPayloadsRedacted: 0 };
      }
      const webhooks = await tx.webhookEvent.updateMany({
        data: { payloadJson: { retained: false } },
        where: {
          ...(clinicId === undefined ? {} : { clinicId }),
          processingStatus: { in: ['IGNORED', 'PROCESSED', 'FAILED'] },
          NOT: { payloadJson: { equals: { retained: false } } },
          receivedAt: { lt: cutoff },
        },
      });
      const messages = await tx.message.updateMany({
        data: { providerPayloadJson: Prisma.DbNull },
        where: {
          ...(clinicId === undefined ? {} : { clinicId }),
          providerPayloadJson: { not: Prisma.DbNull },
          updatedAt: { lt: cutoff },
        },
      });
      return {
        messagePayloadsRedacted: messages.count,
        webhookPayloadsRedacted: webhooks.count,
      };
    });
    return payloadRetentionResultSchema.parse(result);
  }

  private enabled(): boolean {
    const configured = this.config.get<string>('PAYLOAD_RETENTION_ENABLED');
    if (configured !== undefined) {
      if (configured !== 'true' && configured !== 'false') {
        throw new Error('PAYLOAD_RETENTION_ENABLED must be true or false.');
      }
      return configured === 'true';
    }
    return this.config.get<string>('NODE_ENV') === 'production';
  }

  private retentionDays(): number {
    const days = Number(
      this.config.get<string>('RAW_PROVIDER_PAYLOAD_RETENTION_DAYS') ?? '30',
    );
    if (!Number.isInteger(days) || days < 1 || days > 365) {
      throw new Error(
        'RAW_PROVIDER_PAYLOAD_RETENTION_DAYS must be an integer from 1 to 365.',
      );
    }
    return days;
  }
}
