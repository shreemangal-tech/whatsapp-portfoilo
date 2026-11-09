import { Module } from '@nestjs/common';

import { PlanService } from './plan.service.js';
import { PlatformAuditService } from './platform-audit.service.js';

@Module({
  exports: [PlanService, PlatformAuditService],
  providers: [PlanService, PlatformAuditService],
})
export class PlansModule {}
