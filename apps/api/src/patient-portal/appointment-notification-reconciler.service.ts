import {
  Injectable,
  Logger,
  OnModuleDestroy,
  OnModuleInit,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';

import { AppointmentNotificationService } from './appointment-notification.service.js';

@Injectable()
export class AppointmentNotificationReconciler
  implements OnModuleInit, OnModuleDestroy
{
  private readonly logger = new Logger(AppointmentNotificationReconciler.name);
  private interval?: ReturnType<typeof setInterval>;
  private running = false;

  constructor(
    private readonly notifications: AppointmentNotificationService,
    private readonly config: ConfigService,
  ) {}

  onModuleInit(): void {
    if (
      this.config.get<string>(
        'APPOINTMENT_NOTIFICATION_RECONCILER_DISABLED',
      ) === 'true'
    ) {
      return;
    }
    void this.run();
    this.interval = setInterval(() => void this.run(), 30_000);
    this.interval.unref();
  }

  onModuleDestroy(): void {
    if (this.interval !== undefined) clearInterval(this.interval);
  }

  private async run(): Promise<void> {
    if (this.running) return;
    this.running = true;
    try {
      await this.notifications.reconcile();
    } catch {
      this.logger.error({
        event: 'appointment_notification_reconcile_failed',
        retryable: true,
      });
    } finally {
      this.running = false;
    }
  }
}
