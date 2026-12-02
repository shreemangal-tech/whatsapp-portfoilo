import {
  Injectable,
  Logger,
  type OnApplicationBootstrap,
  type OnApplicationShutdown,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Worker } from 'bullmq';
import {
  BULLMQ_PREFIX,
  bullMqWorkerConcurrency,
  bullMqWorkerConnection,
  isFinalAttempt,
} from '../../common/bullmq-connection.js';

import {
  OUTBOUND_QUEUE_NAME,
  OUTBOUND_WORKER_LOCK_DURATION_MS,
  SEND_OUTBOUND_JOB,
  type OutboundMessageJobData,
} from './outbound-message-queue.js';
import { OutboundMessageProcessor } from './outbound-message-processor.service.js';

export { isFinalAttempt } from '../../common/bullmq-connection.js';

@Injectable()
export class OutboundMessageWorker
  implements OnApplicationBootstrap, OnApplicationShutdown
{
  private readonly logger = new Logger(OutboundMessageWorker.name);
  private worker: Worker<OutboundMessageJobData> | undefined;

  constructor(
    private readonly config: ConfigService,
    private readonly processor: OutboundMessageProcessor,
  ) {}

  onApplicationBootstrap(): void {
    if (!this.workersEnabled()) return;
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
        connection: bullMqWorkerConnection(this.config),
        concurrency: bullMqWorkerConcurrency(this.config),
        lockDuration: OUTBOUND_WORKER_LOCK_DURATION_MS,
        prefix: BULLMQ_PREFIX,
      },
    );
    // Redis and BullMQ errors must be observed; never log raw job payloads.
    this.worker.on('error', () => {
      this.logger.error('QUEUE_WORKER_CONNECTION_ERROR');
    });
    this.worker.on('failed', (job) => {
      this.logger.warn({
        event: 'QUEUE_JOB_FAILED',
        attemptsMade: job?.attemptsMade,
        maxAttempts: job?.opts.attempts,
      });
    });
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
