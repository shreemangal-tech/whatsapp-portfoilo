import { PortfolioApprovedRecoveryService } from './portfolio-approved-recovery.service.js';
import { Module } from '@nestjs/common';

import { AuditModule } from '../audit/audit.module.js';
import { AuthModule } from '../auth/auth.module.js';
import { TenancyModule } from '../tenancy/tenancy.module.js';
import { PortfolioAssistantController } from './portfolio-assistant.controller.js';
import { PortfolioAssistantService } from './portfolio-assistant.service.js';
import { PortfolioProfileController } from './portfolio-profile.controller.js';
import { PortfolioWorkspaceController } from './portfolio-workspace.controller.js';
import { PortfolioWorkspaceService } from './portfolio-workspace.service.js';
import { PortfolioProfileService } from './portfolio-profile.service.js';
import { PortfolioIntentIndexerService } from './portfolio-intent-indexer.service.js';
import { PortfolioMeetingsService } from './portfolio-meetings.service.js';

@Module({
  imports: [AuditModule, AuthModule, TenancyModule],
  controllers: [
    PortfolioProfileController,
    PortfolioAssistantController,
    PortfolioWorkspaceController,
  ],
  providers: [
    PortfolioProfileService,
    PortfolioIntentIndexerService,
    PortfolioAssistantService,
    PortfolioApprovedRecoveryService,
    PortfolioWorkspaceService,
    PortfolioMeetingsService,
  ],
})
export class PortfolioProfileModule {}
