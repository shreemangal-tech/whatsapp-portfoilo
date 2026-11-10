import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module.js';
import { AuditModule } from '../audit/audit.module.js';
import { TenancyModule } from '../tenancy/tenancy.module.js';
import { PortfolioInquiryController } from './portfolio-inquiry.controller.js';
import { PortfolioInquiryService } from './portfolio-inquiry.service.js';
import { PortfolioOwnerSummaryController } from './portfolio-owner-summary.controller.js';
import { PortfolioOwnerSummaryService } from './portfolio-owner-summary.service.js';

@Module({
  imports: [AuditModule, AuthModule, TenancyModule],
  controllers: [PortfolioInquiryController, PortfolioOwnerSummaryController],
  providers: [PortfolioInquiryService, PortfolioOwnerSummaryService],
  exports: [PortfolioInquiryService],
})
export class PortfolioInquiryModule {}
