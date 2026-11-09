import {
  BadRequestException,
  ConflictException,
  NotFoundException,
} from '@nestjs/common';

export function invalidSchedule(details?: unknown): BadRequestException {
  return new BadRequestException({
    code: 'INVALID_SCHEDULE',
    details,
    message: 'Schedule data is invalid.',
    statusCode: 400,
  });
}

export function scheduleResourceNotFound(
  resource: 'doctor' | 'exception',
): NotFoundException {
  return new NotFoundException({
    code: 'RESOURCE_NOT_FOUND',
    message: `The requested ${resource} was not found.`,
    statusCode: 404,
  });
}

export function scheduleExceptionConflict(): ConflictException {
  return new ConflictException({
    code: 'SCHEDULE_EXCEPTION_CONFLICT',
    message: 'An exception already exists for this doctor and local date.',
    statusCode: 409,
  });
}
