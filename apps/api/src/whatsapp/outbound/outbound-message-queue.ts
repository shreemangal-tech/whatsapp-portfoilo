import { Injectable, Logger, type OnApplicationShutdown } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Queue } from 'bullmq';
import {
  BULLMQ_PREFIX,
  bullMqProducerConnection,
} from '../../common/bullmq-connection.js';

export const OUTBOUND_MESSAGE_QUEUE = Symbol('OUTBOUND_MESSAGE_QUEUE');
export const OUTBOUND_QUEUE_NAME = 'whatsapp-outbound';
export const SEND_OUTBOUND_JOB = 'send-outbound-message';
export const OUTBOUND_WORKER_LOCK_DURATION_MS = 30_000;

export interface OutboundMessageJobData {
  clinicId: string;
  messageId: string;
  whatsappConnectionId: string;
}

export interface OutboundMessageQueue {
  enqueue(data: OutboundMessageJobData): Promise<void>;
  replay?(data: OutboundMessageJobData): Promise<void>;
}

@Injectable()
export class BullMqOutboundMessageQueue
  implements OutboundMessageQueue, OnApplicationShutdown
{
  private readonly logger = new Logger(BullMqOutboundMessageQueue.name);
  private queue: Queue<OutboundMessageJobData> | undefined;
  private readonly connection;

  constructor(config: ConfigService) {
    this.connection = bullMqProducerConnection(config);
  }

  async enqueue(data: OutboundMessageJobData): Promise<void> {
    const queue = this.getQueue();
    await queue.waitUntilReady();
    await queue.add(SEND_OUTBOUND_JOB, data, {
      attempts: 8,
      backoff: { delay: 1_000, jitter: 0.25, type: 'exponential' },
      jobId: data.messageId,
      removeOnComplete: { age: 86_400, count: 10_000 },
      removeOnFail: { age: 604_800, count: 10_000 },
    });
  }

  async replay(data: OutboundMessageJobData): Promise<void> {
    const queue = this.getQueue();
    await queue.waitUntilReady();
    const job = await queue.getJob(data.messageId);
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

  private getQueue(): Queue<OutboundMessageJobData> {
    if (!this.queue) {
      this.queue = new Queue<OutboundMessageJobData>(OUTBOUND_QUEUE_NAME, {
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
