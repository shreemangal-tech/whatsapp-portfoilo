import { applyDecorators, UseGuards } from '@nestjs/common';

import { AccessTokenGuard } from '../auth/access-token.guard.js';
import { FeatureEntitlementGuard } from '../entitlements/feature-entitlement.guard.js';
import { ClinicContextGuard } from '../tenancy/clinic-context.guard.js';
import { DoctorContextGuard } from './doctor-context.guard.js';

export function RequireDoctorContext(): MethodDecorator & ClassDecorator {
  return applyDecorators(
    UseGuards(
      AccessTokenGuard,
      ClinicContextGuard,
      FeatureEntitlementGuard,
      DoctorContextGuard,
    ),
  );
}
