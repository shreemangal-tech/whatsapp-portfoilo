import {
  Injectable,
  type OnApplicationBootstrap,
  type OnApplicationShutdown,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Worker } from 'bullmq';

import {
  READ_RECEIPT_QUEUE_NAME,
  SEND_READ_RECEIPT_JOB,
  type ReadReceiptJobData,
} from './read-receipt-queue.js';
import { ReadReceiptProcessor } from './read-receipt-processor.service.js';

@Injectable()
export class ReadReceiptWorker
  implements OnApplicationBootstrap, OnApplicationShutdown
{
  private worker: Worker<ReadReceiptJobData> | undefined;

  constructor(
    private readonly config: ConfigService,
    private readonly processor: ReadReceiptProcessor,
  ) {}

  onApplicationBootstrap(): void {
    if (!this.workersEnabled()) return;
    this.worker = new Worker<ReadReceiptJobData>(
      READ_RECEIPT_QUEUE_NAME,
      async (job) => {
        if (job.name !== SEND_READ_RECEIPT_JOB) {
          throw new Error('Unsupported WhatsApp read-receipt job.');
        }
        await this.processor.process(job.data);
      },
      {
        connection: {
          maxRetriesPerRequest: null,
          url: this.config.get<string>('REDIS_URL') ?? 'redis://localhost:6379',
        },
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
