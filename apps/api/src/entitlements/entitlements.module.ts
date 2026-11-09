import { Module } from '@nestjs/common';

import { EntitlementService } from './entitlement.service.js';
import { FeatureEntitlementGuard } from './feature-entitlement.guard.js';

@Module({
  exports: [EntitlementService, FeatureEntitlementGuard],
  providers: [EntitlementService, FeatureEntitlementGuard],
})
export class EntitlementsModule {}
