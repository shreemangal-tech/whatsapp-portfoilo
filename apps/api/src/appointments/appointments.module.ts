import { Module } from '@nestjs/common';

import { AuditModule } from '../audit/audit.module.js';
import { AuthModule } from '../auth/auth.module.js';
import { BookingRulesModule } from '../booking-rules/booking-rules.module.js';
import { TenancyModule } from '../tenancy/tenancy.module.js';
import { ReminderPolicyModule } from '../reminders/reminder-policy.module.js';
import { PortalGrantModule } from '../patient-portal/portal-grant.module.js';
import { AppointmentsController } from './appointments.controller.js';
import { AppointmentsService } from './appointments.service.js';
import { AppointmentTransactionService } from './appointment-transaction.service.js';

@Module({
  controllers: [AppointmentsController],
  exports: [AppointmentsService, AppointmentTransactionService],
  imports: [
    AuditModule,
    AuthModule,
    BookingRulesModule,
    PortalGrantModule,
    ReminderPolicyModule,
    TenancyModule,
  ],
  providers: [AppointmentsService, AppointmentTransactionService],
})
export class AppointmentsModule {}
