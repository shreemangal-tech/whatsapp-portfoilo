import {
  BadRequestException,
  ConflictException,
  NotFoundException,
} from '@nestjs/common';

export function paymentClinicNotFound(): NotFoundException {
  return new NotFoundException({
    code: 'PAYMENT_CLINIC_NOT_FOUND',
    message: 'Clinic was not found.',
    statusCode: 404,
  });
}

export function paymentSubscriptionNotFound(): NotFoundException {
  return new NotFoundException({
    code: 'PAYMENT_SUBSCRIPTION_NOT_FOUND',
    message: 'Subscription was not found for this clinic.',
    statusCode: 404,
  });
}

export function paymentNotFound(): NotFoundException {
  return new NotFoundException({
    code: 'PAYMENT_NOT_FOUND',
    message: 'Payment was not found.',
    statusCode: 404,
  });
}

export function paymentInputInvalid(): BadRequestException {
  return new BadRequestException({
    code: 'PAYMENT_INPUT_INVALID',
    message: 'Payment input is invalid.',
    statusCode: 400,
  });
}

export function paymentCurrencyMismatch(
  expectedCurrency: string,
): BadRequestException {
  return new BadRequestException({
    code: 'PAYMENT_CURRENCY_MISMATCH',
    expectedCurrency,
    message: `Payment currency must be ${expectedCurrency}.`,
    statusCode: 400,
  });
}

export function paymentPeriodInvalid(): BadRequestException {
  return new BadRequestException({
    code: 'PAYMENT_PERIOD_INVALID',
    message: 'Payment period end must be on or after its start.',
    statusCode: 400,
  });
}

export function paymentDateRangeInvalid(): BadRequestException {
  return new BadRequestException({
    code: 'PAYMENT_DATE_RANGE_INVALID',
    message: 'Payment date range end must be on or after its start.',
    statusCode: 400,
  });
}

export function paymentIdempotencyConflict(): ConflictException {
  return new ConflictException({
    code: 'PAYMENT_IDEMPOTENCY_CONFLICT',
    message:
      'That payment request key was already used with different details.',
    statusCode: 409,
  });
}
