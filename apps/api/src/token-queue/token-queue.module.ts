import { Module } from '@nestjs/common';

import { AppointmentsModule } from '../appointments/appointments.module.js';
import { AuditModule } from '../audit/audit.module.js';
import { AuthModule } from '../auth/auth.module.js';
import { ReminderPolicyModule } from '../reminders/reminder-policy.module.js';
import { PortalGrantModule } from '../patient-portal/portal-grant.module.js';
import { TenancyModule } from '../tenancy/tenancy.module.js';
import { TokenQueueSessionService } from './token-queue-session.service.js';
import { TokenQueueService } from './token-queue.service.js';
import { TokenQueueController } from './token-queue.controller.js';

@Module({
  controllers: [TokenQueueController],
  exports: [TokenQueueService, TokenQueueSessionService],
  imports: [
    AppointmentsModule,
    AuditModule,
    AuthModule,
    PortalGrantModule,
    ReminderPolicyModule,
    TenancyModule,
  ],
  providers: [TokenQueueService, TokenQueueSessionService],
})
export class TokenQueueModule {}
