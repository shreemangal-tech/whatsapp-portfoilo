import { Module } from '@nestjs/common';

import { EntitlementsModule } from '../entitlements/entitlements.module.js';
import { PlansModule } from '../plans/plans.module.js';
import { PaymentService } from './payment.service.js';

@Module({
  exports: [PaymentService],
  imports: [EntitlementsModule, PlansModule],
  providers: [PaymentService],
})
export class PaymentsModule {}
