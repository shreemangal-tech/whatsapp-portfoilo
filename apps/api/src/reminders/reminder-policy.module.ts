import { Module } from '@nestjs/common';

import { EntitlementsModule } from '../entitlements/entitlements.module.js';

import { ReminderPolicyService } from './reminder-policy.service.js';

@Module({
  exports: [ReminderPolicyService],
  imports: [EntitlementsModule],
  providers: [ReminderPolicyService],
})
export class ReminderPolicyModule {}
