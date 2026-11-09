import { Module } from '@nestjs/common';

import { AuditModule } from '../audit/audit.module.js';
import { AuthModule } from '../auth/auth.module.js';
import { TenancyModule } from '../tenancy/tenancy.module.js';
import { SchedulesController } from './schedules.controller.js';
import { SchedulesService } from './schedules.service.js';

@Module({
  controllers: [SchedulesController],
  exports: [SchedulesService],
  imports: [AuditModule, AuthModule, TenancyModule],
  providers: [SchedulesService],
})
export class SchedulesModule {}
