import { Module } from '@nestjs/common';

import { AuditModule } from '../audit/audit.module.js';
import { AuthModule } from '../auth/auth.module.js';
import { TenancyModule } from '../tenancy/tenancy.module.js';
import { PortfolioAssistantController } from './portfolio-assistant.controller.js';
import { PortfolioAssistantService } from './portfolio-assistant.service.js';
import { PortfolioProfileController } from './portfolio-profile.controller.js';
import { PortfolioProfileService } from './portfolio-profile.service.js';

@Module({
  imports: [AuditModule, AuthModule, TenancyModule],
  controllers: [PortfolioProfileController, PortfolioAssistantController],
  providers: [PortfolioProfileService, PortfolioAssistantService],
})
export class PortfolioProfileModule {}
