import { Module } from '@nestjs/common';

import { WhatsAppModule } from '../whatsapp/whatsapp.module.js';
import { EntitlementsModule } from '../entitlements/entitlements.module.js';
import { BullMqReminderQueue, REMINDER_QUEUE } from './reminder-queue.js';
import { ReminderPolicyModule } from './reminder-policy.module.js';
import { ReminderProcessor } from './reminder-processor.service.js';
import { ReminderReconciler } from './reminder-reconciler.service.js';
import { ReminderWorker } from './reminder.worker.js';

@Module({
  exports: [REMINDER_QUEUE],
  imports: [EntitlementsModule, ReminderPolicyModule, WhatsAppModule],
  providers: [
    BullMqReminderQueue,
    { provide: REMINDER_QUEUE, useExisting: BullMqReminderQueue },
    ReminderProcessor,
    ReminderReconciler,
    ReminderWorker,
  ],
})
export class ReminderModule {}
