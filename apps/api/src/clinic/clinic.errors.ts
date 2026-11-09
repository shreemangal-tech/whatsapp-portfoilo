import { BadRequestException, ConflictException } from '@nestjs/common';

export function invalidClinicSettings(details?: unknown): BadRequestException {
  return new BadRequestException({
    code: 'INVALID_CLINIC_SETTINGS',
    details,
    message: 'Clinic settings are invalid.',
    statusCode: 400,
  });
}

export function timezoneChangeBlocked(): ConflictException {
  return new ConflictException({
    code: 'CLINIC_TIMEZONE_CHANGE_BLOCKED',
    message:
      'The clinic timezone cannot be changed while future appointments exist. Reschedule or cancel them first.',
    statusCode: 409,
  });
}
