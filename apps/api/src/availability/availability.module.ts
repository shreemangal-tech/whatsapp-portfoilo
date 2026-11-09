import { Module } from '@nestjs/common';

import { AuthModule } from '../auth/auth.module.js';
import { BookingRulesModule } from '../booking-rules/booking-rules.module.js';
import { TenancyModule } from '../tenancy/tenancy.module.js';
import { AvailabilityController } from './availability.controller.js';
import { AvailabilityService } from './availability.service.js';

@Module({
  controllers: [AvailabilityController],
  exports: [AvailabilityService],
  imports: [AuthModule, BookingRulesModule, TenancyModule],
  providers: [AvailabilityService],
})
export class AvailabilityModule {}
