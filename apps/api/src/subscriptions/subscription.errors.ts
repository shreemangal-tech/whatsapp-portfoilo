import {
  BadRequestException,
  ConflictException,
  NotFoundException,
} from '@nestjs/common';

export function clinicSubscriptionAlreadyExists(): ConflictException {
  return new ConflictException({
    code: 'CLINIC_SUBSCRIPTION_ALREADY_EXISTS',
    message: 'This clinic already has a subscription.',
    statusCode: 409,
  });
}

export function clinicSubscriptionNotFound(): NotFoundException {
  return new NotFoundException({
    code: 'CLINIC_SUBSCRIPTION_NOT_FOUND',
    message: 'No subscription is assigned to this clinic.',
    statusCode: 404,
  });
}

export function subscriptionPlanNotFound(): NotFoundException {
  return new NotFoundException({
    code: 'PLAN_NOT_FOUND',
    message: 'The requested plan was not found.',
    statusCode: 404,
  });
}

export function subscriptionPlanNotActive(): ConflictException {
  return new ConflictException({
    code: 'PLAN_NOT_ACTIVE',
    message: 'An archived plan cannot be newly assigned to a clinic.',
    statusCode: 409,
  });
}

export function subscriptionPeriodInvalid(): BadRequestException {
  return new BadRequestException({
    code: 'SUBSCRIPTION_PERIOD_INVALID',
    message: 'Subscription end must be after its start.',
    statusCode: 400,
  });
}

export function subscriptionStaffLimitBelowActiveCount(input: {
  activeDoctorCount: number;
  activeReceptionistCount: number;
  doctorLimit: number;
  receptionistLimit: number;
}): ConflictException {
  return new ConflictException({
    code: 'SUBSCRIPTION_STAFF_LIMIT_BELOW_ACTIVE_COUNT',
    details: input,
    message:
      'Deactivate staff before applying subscription limits below current active usage.',
    statusCode: 409,
  });
}
