import { ConflictException, ForbiddenException } from '@nestjs/common';

import type { PlanFeatureKey, SubscriptionStatus } from '@clinic/contracts';

export function planFeatureNotIncluded(
  feature: PlanFeatureKey,
): ForbiddenException {
  return new ForbiddenException({
    code: 'PLAN_FEATURE_NOT_AVAILABLE',
    feature,
    message: 'This feature is not included in the clinic plan.',
    statusCode: 403,
  });
}

export function clinicSubscriptionInactive(
  status: SubscriptionStatus | 'EXPIRED' | 'NOT_STARTED' | 'UNASSIGNED',
): ForbiddenException {
  return new ForbiddenException({
    code: 'CLINIC_SUBSCRIPTION_INACTIVE',
    message: 'The clinic subscription is not active for operational access.',
    status,
    statusCode: 403,
  });
}

export function doctorLimitReached(limit: number): ConflictException {
  return new ConflictException({
    code: 'PLAN_DOCTOR_LIMIT_REACHED',
    limit,
    message: 'The clinic has reached its active Doctor plan limit.',
    statusCode: 409,
  });
}

export function receptionistLimitReached(limit: number): ConflictException {
  return new ConflictException({
    code: 'PLAN_RECEPTIONIST_LIMIT_REACHED',
    limit,
    message: 'The clinic has reached its active Receptionist plan limit.',
    statusCode: 409,
  });
}
