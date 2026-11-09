import {
  Injectable,
  type OnApplicationBootstrap,
  type OnApplicationShutdown,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Worker } from 'bullmq';

import {
  OUTBOUND_QUEUE_NAME,
  OUTBOUND_WORKER_LOCK_DURATION_MS,
  SEND_OUTBOUND_JOB,
  type OutboundMessageJobData,
} from './outbound-message-queue.js';
import { OutboundMessageProcessor } from './outbound-message-processor.service.js';

export function isFinalAttempt(
  attemptsMade: number,
  configuredAttempts: number | undefined,
): boolean {
  return attemptsMade + 1 >= (configuredAttempts ?? 1);
}

@Injectable()
export class OutboundMessageWorker
  implements OnApplicationBootstrap, OnApplicationShutdown
{
  private worker: Worker<OutboundMessageJobData> | undefined;

  constructor(
    private readonly config: ConfigService,
    private readonly processor: OutboundMessageProcessor,
  ) {}

  onApplicationBootstrap(): void {
    if (!this.workersEnabled()) return;
    const redisUrl =
      this.config.get<string>('REDIS_URL') ?? 'redis://localhost:6379';
    this.worker = new Worker<OutboundMessageJobData>(
      OUTBOUND_QUEUE_NAME,
      async (job) => {
        if (job.name !== SEND_OUTBOUND_JOB) {
          throw new Error('Unsupported WhatsApp outbound job.');
        }
        try {
          await this.processor.process(job.data);
        } catch (error: unknown) {
          if (isFinalAttempt(job.attemptsMade, job.opts.attempts)) {
            await this.processor.markRetryExhausted(job.data);
          }
          throw error;
        }
      },
      {
        connection: { maxRetriesPerRequest: null, url: redisUrl },
        lockDuration: OUTBOUND_WORKER_LOCK_DURATION_MS,
        prefix: 'clinic',
      },
    );
  }

  async onApplicationShutdown(): Promise<void> {
    await this.worker?.close();
  }

  private workersEnabled(): boolean {
    const configured = this.config.get<string>('QUEUE_WORKERS_ENABLED');
    if (configured === undefined) {
      return this.config.get<string>('NODE_ENV') !== 'test';
    }
    if (configured !== 'true' && configured !== 'false') {
      throw new Error('QUEUE_WORKERS_ENABLED must be true or false.');
    }
    return configured === 'true';
  }
}
