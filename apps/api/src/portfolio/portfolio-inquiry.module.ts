import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module.js';
import { TenancyModule } from '../tenancy/tenancy.module.js';
import { PortfolioInquiryController } from './portfolio-inquiry.controller.js';
import { PortfolioInquiryService } from './portfolio-inquiry.service.js';

@Module({
  imports: [AuthModule, TenancyModule],
  controllers: [PortfolioInquiryController],
  providers: [PortfolioInquiryService],
  exports: [PortfolioInquiryService],
})
export class PortfolioInquiryModule {}
