import { Module } from '@nestjs/common';

import { EffectiveBookingPolicyService } from './effective-booking-policy.service.js';
import { EffectiveBookingReadinessService } from './effective-booking-readiness.service.js';
import { EffectiveBookingTermsResolver } from './effective-booking-terms.resolver.js';

@Module({
  exports: [
    EffectiveBookingPolicyService,
    EffectiveBookingReadinessService,
    EffectiveBookingTermsResolver,
  ],
  providers: [
    EffectiveBookingPolicyService,
    EffectiveBookingReadinessService,
    EffectiveBookingTermsResolver,
  ],
})
export class BookingRulesModule {}
