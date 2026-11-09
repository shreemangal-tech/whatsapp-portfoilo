import { Module } from '@nestjs/common';

import { EntitlementsModule } from '../entitlements/entitlements.module.js';
import { PlansModule } from '../plans/plans.module.js';
import { SubscriptionService } from './subscription.service.js';

@Module({
  exports: [SubscriptionService],
  imports: [EntitlementsModule, PlansModule],
  providers: [SubscriptionService],
})
export class SubscriptionsModule {}
