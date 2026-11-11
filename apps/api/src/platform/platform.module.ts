import { Module } from '@nestjs/common';

import { AuditModule } from '../audit/audit.module.js';
import { BusinessCommerceController } from '../business-commerce/business-commerce.controller.js';
import { BusinessCommerceService } from '../business-commerce/business-commerce.service.js';
import { AuthModule } from '../auth/auth.module.js';
import { PaymentsModule } from '../payments/payments.module.js';
import { PlansModule } from '../plans/plans.module.js';
import { SubscriptionsModule } from '../subscriptions/subscriptions.module.js';
import { WhatsAppModule } from '../whatsapp/whatsapp.module.js';
import { TenancyModule } from '../tenancy/tenancy.module.js';
import { BusinessWhatsAppSignupController } from './business-whatsapp-signup.controller.js';
import { PlatformController } from './platform.controller.js';
import { PlatformOwnerGuard } from './platform-owner.guard.js';
import { PlatformPaymentsController } from './platform-payments.controller.js';
import { PlatformPlansController } from './platform-plans.controller.js';
import { PlatformService } from './platform.service.js';
import { PlatformSubscriptionsController } from './platform-subscriptions.controller.js';
import { ProviderTemplateReviewController } from './provider-template-review.controller.js';

@Module({
  controllers: [
    BusinessCommerceController,
    BusinessWhatsAppSignupController,
    PlatformController,
    PlatformPaymentsController,
    PlatformPlansController,
    PlatformSubscriptionsController,
    ProviderTemplateReviewController,
  ],
  imports: [
    AuditModule,
    AuthModule,
    PaymentsModule,
    PlansModule,
    SubscriptionsModule,
    TenancyModule,
    WhatsAppModule,
  ],
  providers: [BusinessCommerceService, PlatformOwnerGuard, PlatformService],
})
export class PlatformModule {}
