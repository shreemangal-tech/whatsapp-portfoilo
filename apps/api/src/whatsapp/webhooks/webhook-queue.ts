import { Injectable, Logger, type OnApplicationShutdown } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Queue } from 'bullmq';
import {
  BULLMQ_PREFIX,
  bullMqProducerConnection,
} from '../../common/bullmq-connection.js';

export const WEBHOOK_QUEUE = Symbol('WEBHOOK_QUEUE');
export const WEBHOOK_QUEUE_NAME = 'whatsapp-inbound';
export const PROCESS_WEBHOOK_JOB = 'process-webhook';

export interface WebhookJobData {
  clinicId: string;
  webhookEventId: string;
  whatsappConnectionId: string;
}

export interface WebhookQueue {
  enqueue(data: WebhookJobData): Promise<void>;
  replay?(data: WebhookJobData): Promise<void>;
}

@Injectable()
export class BullMqWebhookQueue implements WebhookQueue, OnApplicationShutdown {
  private readonly logger = new Logger(BullMqWebhookQueue.name);
  private queue: Queue<WebhookJobData> | undefined;
  private readonly connection;

  constructor(config: ConfigService) {
    this.connection = bullMqProducerConnection(config);
  }

  async enqueue(data: WebhookJobData): Promise<void> {
    const queue = this.getQueue();
    await queue.waitUntilReady();
    await queue.add(PROCESS_WEBHOOK_JOB, data, {
      attempts: 8,
      backoff: { delay: 1_000, jitter: 0.25, type: 'exponential' },
      jobId: data.webhookEventId,
      removeOnComplete: { age: 86_400, count: 10_000 },
      removeOnFail: { age: 604_800, count: 10_000 },
    });
  }

  async replay(data: WebhookJobData): Promise<void> {
    const queue = this.getQueue();
    await queue.waitUntilReady();
    const job = await queue.getJob(data.webhookEventId);
    if (job === undefined) {
      await this.enqueue(data);
      return;
    }
    const state = await job.getState();
    if (state === 'failed') {
      await job.retry('failed');
      return;
    }
    if (state === 'completed') {
      await job.remove();
      await this.enqueue(data);
    }
  }

  async onApplicationShutdown(): Promise<void> {
    await this.queue?.close();
  }

  private getQueue(): Queue<WebhookJobData> {
    if (!this.queue) {
      this.queue = new Queue<WebhookJobData>(WEBHOOK_QUEUE_NAME, {
        connection: this.connection,
        prefix: BULLMQ_PREFIX,
      });
      this.queue.on('error', () => {
        this.logger.error('QUEUE_PRODUCER_CONNECTION_ERROR');
      });
    }
    return this.queue;
  }
}
