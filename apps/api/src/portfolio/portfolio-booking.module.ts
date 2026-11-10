import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module.js';
import { TenancyModule } from '../tenancy/tenancy.module.js';
import { PortfolioProfileController } from './portfolio-profile.controller.js';
import { PortfolioProfileService } from './portfolio-profile.service.js';
import { PortfolioBookingController } from './portfolio-booking.controller.js';
import { PortfolioBookingService } from './portfolio-booking.service.js';

@Module({
  imports: [AuthModule, TenancyModule],
  controllers: [PortfolioBookingController, PortfolioProfileController],
  providers: [PortfolioBookingService, PortfolioProfileService],
})
export class PortfolioBookingModule {}
