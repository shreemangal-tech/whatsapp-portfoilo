import { Module } from '@nestjs/common';

import { AuditModule } from '../audit/audit.module.js';
import { AuthModule } from '../auth/auth.module.js';
import { ReminderModule } from '../reminders/reminder.module.js';
import { TenancyModule } from '../tenancy/tenancy.module.js';
import { WhatsAppModule } from '../whatsapp/whatsapp.module.js';
import { OperationsController } from './operations.controller.js';
import { OperationsService } from './operations.service.js';
import { PayloadRetentionService } from './payload-retention.service.js';

@Module({
  controllers: [OperationsController],
  imports: [
    AuditModule,
    AuthModule,
    ReminderModule,
    TenancyModule,
    WhatsAppModule,
  ],
  providers: [OperationsService, PayloadRetentionService],
})
export class OperationsModule {}
