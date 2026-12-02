import {
  Inject,
  Injectable,
  Logger,
  type OnApplicationBootstrap,
  type OnApplicationShutdown,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';

import { DatabaseService } from '../database/database.service.js';
import { REMINDER_QUEUE, type ReminderQueue } from './reminder-queue.js';

@Injectable()
export class ReminderReconciler
  implements OnApplicationBootstrap, OnApplicationShutdown
{
  private readonly logger = new Logger(ReminderReconciler.name);
  private interval: ReturnType<typeof setInterval> | undefined;
  private reconciling = false;

  constructor(
    private readonly config: ConfigService,
    private readonly database: DatabaseService,
    @Inject(REMINDER_QUEUE) private readonly queue: ReminderQueue,
  ) {}

  onApplicationBootstrap(): void {
    if (!this.workersEnabled()) return;
    const tick = () => {
      void this.reconcile().catch(() => {
        this.logger.error('REMINDER_RECONCILIATION_FAILED');
      });
    };
    tick();
    this.interval = setInterval(tick, 30_000);
    this.interval.unref();
  }

  onApplicationShutdown(): void {
    if (this.interval !== undefined) clearInterval(this.interval);
  }

  async reconcile(): Promise<void> {
    if (this.reconciling) return;
    this.reconciling = true;
    try {
      const scheduled = await this.database.client.reminderRecord.findMany({
        orderBy: [{ scheduledFor: 'asc' }, { id: 'asc' }],
        take: 5_000,
        where: { status: 'SCHEDULED' },
      });
      const cancelled = await this.database.client.reminderRecord.findMany({
        orderBy: [{ updatedAt: 'desc' }, { id: 'asc' }],
        take: 5_000,
        where: {
          status: 'CANCELLED',
          updatedAt: { gte: new Date(Date.now() - 7 * 86_400_000) },
        },
      });
      for (const record of [...scheduled, ...cancelled]) {
        try {
          if (record.status === 'CANCELLED') {
            await this.queue.cancel(record.id);
          } else {
            await this.queue.enqueue(
              { clinicId: record.clinicId, reminderId: record.id },
              record.scheduledFor,
            );
            if (record.lastError !== null) {
              await this.database.client.reminderRecord.updateMany({
                data: { lastError: null },
                where: {
                  clinicId: record.clinicId,
                  id: record.id,
                  status: 'SCHEDULED',
                },
              });
            }
          }
        } catch {
          if (record.status === 'SCHEDULED') {
            await this.database.client.reminderRecord.updateMany({
              data: { lastError: 'REMINDER_QUEUE_UNAVAILABLE' },
              where: {
                clinicId: record.clinicId,
                id: record.id,
                status: 'SCHEDULED',
              },
            });
          }
        }
      }
    } finally {
      this.reconciling = false;
    }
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
