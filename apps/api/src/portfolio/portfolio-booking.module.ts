import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module.js';
import { TenancyModule } from '../tenancy/tenancy.module.js';
import { PortfolioBookingController } from './portfolio-booking.controller.js';
import { PortfolioBookingService } from './portfolio-booking.service.js';
import { PortfolioMeetingsController } from './portfolio-meetings.controller.js';
import { PortfolioMeetingsService } from './portfolio-meetings.service.js';

@Module({
  imports: [AuthModule, TenancyModule],
  controllers: [
    PortfolioBookingController,
    PortfolioMeetingsController,
  ],
  providers: [
    PortfolioBookingService,
    PortfolioMeetingsService,
  ],
})
export class PortfolioBookingModule {}
