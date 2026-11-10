import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module.js';
import { AuditModule } from '../audit/audit.module.js';
import { TenancyModule } from '../tenancy/tenancy.module.js';
import { WhatsAppModule } from '../whatsapp/whatsapp.module.js';
import { PortfolioBookingController } from './portfolio-booking.controller.js';
import { PortfolioBookingService } from './portfolio-booking.service.js';
import { PortfolioMeetingsController } from './portfolio-meetings.controller.js';
import { PortfolioMeetingsService } from './portfolio-meetings.service.js';
import { PortfolioMeetingNotificationService } from './portfolio-meeting-notification.service.js';

@Module({
  imports: [AuditModule, AuthModule, TenancyModule, WhatsAppModule],
  controllers: [
    PortfolioBookingController,
    PortfolioMeetingsController,
  ],
  providers: [
    PortfolioBookingService,
    PortfolioMeetingsService,
    PortfolioMeetingNotificationService,
  ],
})
export class PortfolioBookingModule {}
