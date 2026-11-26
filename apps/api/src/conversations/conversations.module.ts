import { PortfolioObligationResolutionService } from '../portfolio/turns/portfolio-obligation-resolution.service.js';
import { PortfolioObligationQueryService } from '../portfolio/turns/portfolio-obligation-query.service.js';
import { Module } from '@nestjs/common';

import { AuditModule } from '../audit/audit.module.js';
import { AppointmentsModule } from '../appointments/appointments.module.js';
import { AuthModule } from '../auth/auth.module.js';
import { TenancyModule } from '../tenancy/tenancy.module.js';
import { LiveEventsModule } from '../live-events/live-events.module.js';
import { WhatsAppModule } from '../whatsapp/whatsapp.module.js';
import { ConversationsController } from './conversations.controller.js';
import { ConversationsService } from './conversations.service.js';

@Module({
  controllers: [ConversationsController],
  exports: [ConversationsService],
  imports: [
    AppointmentsModule,
    AuditModule,
    AuthModule,
    LiveEventsModule,
    TenancyModule,
    WhatsAppModule,
  ],
  providers: [
    ConversationsService,
    PortfolioObligationQueryService,
    PortfolioObligationResolutionService,
  ],
})
export class ConversationsModule {}
