import { Injectable, Logger, type OnApplicationShutdown } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Queue } from 'bullmq';
import {
  BULLMQ_PREFIX,
  bullMqProducerConnection,
} from '../common/bullmq-connection.js';

export const REMINDER_QUEUE = Symbol('REMINDER_QUEUE');
export const REMINDER_QUEUE_NAME = 'appointment-reminders';
export const SEND_REMINDER_JOB = 'send-appointment-reminder';

export interface ReminderJobData {
  clinicId: string;
  reminderId: string;
}

export interface ReminderQueue {
  cancel(reminderId: string): Promise<void>;
  enqueue(data: ReminderJobData, scheduledFor: Date): Promise<void>;
}

@Injectable()
export class BullMqReminderQueue
  implements ReminderQueue, OnApplicationShutdown
{
  private readonly logger = new Logger(BullMqReminderQueue.name);
  private queue: Queue<ReminderJobData> | undefined;
  private readonly connection;

  constructor(config: ConfigService) {
    this.connection = bullMqProducerConnection(config);
  }

  async enqueue(data: ReminderJobData, scheduledFor: Date): Promise<void> {
    const queue = this.getQueue();
    await queue.waitUntilReady();
    await queue.add(SEND_REMINDER_JOB, data, {
      attempts: 8,
      backoff: { delay: 30_000, jitter: 0.25, type: 'exponential' },
      delay: Math.max(0, scheduledFor.getTime() - Date.now()),
      jobId: data.reminderId,
      removeOnComplete: { age: 86_400, count: 10_000 },
      removeOnFail: { age: 604_800, count: 10_000 },
    });
  }

  async cancel(reminderId: string): Promise<void> {
    const queue = this.getQueue();
    await queue.waitUntilReady();
    const job = await queue.getJob(reminderId);
    if (job !== undefined) await job.remove();
  }

  async onApplicationShutdown(): Promise<void> {
    await this.queue?.close();
  }

  private getQueue(): Queue<ReminderJobData> {
    if (!this.queue) {
      this.queue = new Queue<ReminderJobData>(REMINDER_QUEUE_NAME, {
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
