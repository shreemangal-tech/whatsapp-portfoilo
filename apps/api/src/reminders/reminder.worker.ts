import {
  Injectable,
  Logger,
  type OnApplicationBootstrap,
  type OnApplicationShutdown,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { UnrecoverableError, Worker } from 'bullmq';
import {
  BULLMQ_PREFIX,
  bullMqWorkerConcurrency,
  bullMqWorkerConnection,
  isFinalAttempt,
} from '../common/bullmq-connection.js';

import {
  REMINDER_QUEUE_NAME,
  SEND_REMINDER_JOB,
  type ReminderJobData,
} from './reminder-queue.js';
import { ReminderProcessor } from './reminder-processor.service.js';

@Injectable()
export class ReminderWorker
  implements OnApplicationBootstrap, OnApplicationShutdown
{
  private readonly logger = new Logger(ReminderWorker.name);
  private worker: Worker<ReminderJobData> | undefined;

  constructor(
    private readonly config: ConfigService,
    private readonly processor: ReminderProcessor,
  ) {}

  onApplicationBootstrap(): void {
    if (!this.workersEnabled()) return;
    this.worker = new Worker<ReminderJobData>(
      REMINDER_QUEUE_NAME,
      async (job) => {
        if (job.name !== SEND_REMINDER_JOB) {
          throw new Error('Unsupported reminder job.');
        }
        try {
          await this.processor.process(job.data);
        } catch (error: unknown) {
          if (
            error instanceof UnrecoverableError ||
            isFinalAttempt(job.attemptsMade, job.opts.attempts)
          ) {
            await this.processor.markRetryExhausted(job.data);
          }
          throw error;
        }
      },
      {
        connection: bullMqWorkerConnection(this.config),
        concurrency: bullMqWorkerConcurrency(this.config),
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
