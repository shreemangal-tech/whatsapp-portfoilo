import {
  Injectable,
  type OnApplicationBootstrap,
  type OnApplicationShutdown,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Worker } from 'bullmq';

import {
  PROCESS_WEBHOOK_JOB,
  WEBHOOK_QUEUE_NAME,
  type WebhookJobData,
} from '../webhooks/webhook-queue.js';
import { WebhookEventProcessor } from './webhook-event-processor.service.js';

@Injectable()
export class WebhookWorker
  implements OnApplicationBootstrap, OnApplicationShutdown
{
  private worker: Worker<WebhookJobData> | undefined;

  constructor(
    private readonly config: ConfigService,
    private readonly processor: WebhookEventProcessor,
  ) {}

  onApplicationBootstrap(): void {
    if (!this.workersEnabled()) return;
    const redisUrl =
      this.config.get<string>('REDIS_URL') ?? 'redis://localhost:6379';
    this.worker = new Worker<WebhookJobData>(
      WEBHOOK_QUEUE_NAME,
      async (job) => {
        if (job.name !== PROCESS_WEBHOOK_JOB) {
          throw new Error('Unsupported WhatsApp webhook job.');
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
