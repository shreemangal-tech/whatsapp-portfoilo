import { SetMetadata } from '@nestjs/common';

import type { PlanFeatureKey } from '@clinic/contracts';

import { REQUIRED_PLAN_FEATURES } from './entitlement.constants.js';

export function RequireClinicFeatures(
  ...features: PlanFeatureKey[]
): MethodDecorator & ClassDecorator {
  return SetMetadata(REQUIRED_PLAN_FEATURES, features);
}
