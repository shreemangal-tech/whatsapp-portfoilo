import {
  Injectable,
  type OnApplicationBootstrap,
  type OnApplicationShutdown,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Worker } from 'bullmq';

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
  private worker: Worker<ReminderJobData> | undefined;

  constructor(
    private readonly config: ConfigService,
    private readonly processor: ReminderProcessor,
  ) {}

  onApplicationBootstrap(): void {
    if (!this.workersEnabled()) return;
    const redisUrl =
      this.config.get<string>('REDIS_URL') ?? 'redis://localhost:6379';
    this.worker = new Worker<ReminderJobData>(
      REMINDER_QUEUE_NAME,
      async (job) => {
        if (job.name !== SEND_REMINDER_JOB) {
          throw new Error('Unsupported reminder job.');
        }
        await this.processor.process(job.data);
      },
      {
        connection: { maxRetriesPerRequest: null, url: redisUrl },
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
