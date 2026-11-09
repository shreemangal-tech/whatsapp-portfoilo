import { Module } from '@nestjs/common';

import { AuditModule } from '../audit/audit.module.js';
import { AuthModule } from '../auth/auth.module.js';
import { ReminderPolicyModule } from '../reminders/reminder-policy.module.js';
import { TenancyModule } from '../tenancy/tenancy.module.js';
import { ClinicController } from './clinic.controller.js';
import { ClinicService } from './clinic.service.js';

@Module({
  controllers: [ClinicController],
  imports: [AuditModule, AuthModule, ReminderPolicyModule, TenancyModule],
  providers: [ClinicService],
})
export class ClinicModule {}
