import { createHash } from 'node:crypto';

import { Injectable, Logger, type OnApplicationShutdown } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Queue } from 'bullmq';
import {
  BULLMQ_PREFIX,
  bullMqProducerConnection,
} from '../../common/bullmq-connection.js';

export const READ_RECEIPT_QUEUE = Symbol('READ_RECEIPT_QUEUE');
export const READ_RECEIPT_QUEUE_NAME = 'whatsapp-read-receipts';
export const SEND_READ_RECEIPT_JOB = 'send-provider-read-receipt';

export interface ReadReceiptJobData {
  clinicId: string;
  providerMessageId: string;
  whatsappConnectionId: string;
}

export interface ReadReceiptQueue {
  enqueue(data: ReadReceiptJobData): Promise<void>;
}

@Injectable()
export class BullMqReadReceiptQueue
  implements ReadReceiptQueue, OnApplicationShutdown
{
  private readonly logger = new Logger(BullMqReadReceiptQueue.name);
  private queue: Queue<ReadReceiptJobData> | undefined;
  private readonly connection;

  constructor(config: ConfigService) {
    this.connection = bullMqProducerConnection(config);
  }

  async enqueue(data: ReadReceiptJobData): Promise<void> {
    const queue = this.getQueue();
    await queue.waitUntilReady();
    await queue.add(SEND_READ_RECEIPT_JOB, data, {
      attempts: 5,
      backoff: { delay: 1_000, type: 'exponential' },
      jobId: createHash('sha256')
        .update(data.whatsappConnectionId)
        .update('\0')
        .update(data.providerMessageId)
        .digest('hex'),
      removeOnComplete: { age: 86_400, count: 10_000 },
      removeOnFail: { age: 604_800, count: 10_000 },
    });
  }

  async onApplicationShutdown(): Promise<void> {
    await this.queue?.close();
  }

  private getQueue(): Queue<ReadReceiptJobData> {
    if (!this.queue) {
      this.queue = new Queue(READ_RECEIPT_QUEUE_NAME, {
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
