import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module.js';
import { AuditModule } from '../audit/audit.module.js';
import { TenancyModule } from '../tenancy/tenancy.module.js';
import { PortfolioContactMemoryController } from './portfolio-contact-memory.controller.js';
import { PortfolioContactMemoryService } from './portfolio-contact-memory.service.js';
import { PortfolioInquiryController } from './portfolio-inquiry.controller.js';
import { PortfolioInquiryService } from './portfolio-inquiry.service.js';
import { PortfolioLeadIntelligenceService } from './portfolio-lead-intelligence.service.js';
import { PortfolioOwnerSummaryController } from './portfolio-owner-summary.controller.js';
import { PortfolioOwnerSummaryService } from './portfolio-owner-summary.service.js';

import { PortfolioTasksController } from './portfolio-tasks.controller.js';
import { PortfolioTasksService } from './portfolio-tasks.service.js';

@Module({
  imports: [AuditModule, AuthModule, TenancyModule],
  controllers: [
    PortfolioContactMemoryController,
    PortfolioInquiryController,
    PortfolioOwnerSummaryController,
    PortfolioTasksController,
  ],
  providers: [
    PortfolioContactMemoryService,
    PortfolioInquiryService,
    PortfolioLeadIntelligenceService,
    PortfolioOwnerSummaryService,
    PortfolioTasksService,
  ],
  exports: [PortfolioInquiryService, PortfolioContactMemoryService],
})
export class PortfolioInquiryModule {}
