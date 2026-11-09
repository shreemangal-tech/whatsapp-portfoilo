import { Module } from '@nestjs/common';

import { AppointmentsModule } from '../appointments/appointments.module.js';
import { AuditModule } from '../audit/audit.module.js';
import { AuthModule } from '../auth/auth.module.js';
import { BookingRulesModule } from '../booking-rules/booking-rules.module.js';
import { CatalogModule } from '../catalog/catalog.module.js';
import { EntitlementsModule } from '../entitlements/entitlements.module.js';
import { SchedulesModule } from '../schedules/schedules.module.js';
import { TenancyModule } from '../tenancy/tenancy.module.js';
import { TokenQueueModule } from '../token-queue/token-queue.module.js';
import { DoctorContextGuard } from './doctor-context.guard.js';
import { DoctorSelfController } from './doctor-self.controller.js';
import { DoctorsController } from './doctors.controller.js';
import { DoctorsService } from './doctors.service.js';

@Module({
  exports: [DoctorsService],
  controllers: [DoctorsController, DoctorSelfController],
  imports: [
    AppointmentsModule,
    AuditModule,
    AuthModule,
    BookingRulesModule,
    CatalogModule,
    EntitlementsModule,
    SchedulesModule,
    TenancyModule,
    TokenQueueModule,
  ],
  providers: [DoctorContextGuard, DoctorsService],
})
export class DoctorsModule {}
