import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module.js';
import { TenancyModule } from '../tenancy/tenancy.module.js';
import { PortfolioBookingController } from './portfolio-booking.controller.js';
import { PortfolioBookingService } from './portfolio-booking.service.js';
import { PortfolioMeetingsController } from './portfolio-meetings.controller.js';
import { PortfolioMeetingsService } from './portfolio-meetings.service.js';
import { PortfolioOwnerSummaryController } from './portfolio-owner-summary.controller.js';
import { PortfolioOwnerSummaryService } from './portfolio-owner-summary.service.js';

@Module({
  imports: [AuthModule, TenancyModule],
  controllers: [
    PortfolioBookingController,
    PortfolioMeetingsController,
    PortfolioOwnerSummaryController,
  ],
  providers: [
    PortfolioBookingService,
    PortfolioMeetingsService,
    PortfolioOwnerSummaryService,
  ],
})
export class PortfolioBookingModule {}
