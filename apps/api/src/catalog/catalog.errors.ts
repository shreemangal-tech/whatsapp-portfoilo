import {
  BadRequestException,
  ConflictException,
  NotFoundException,
} from '@nestjs/common';

export function invalidCatalogInput(details?: unknown): BadRequestException {
  return new BadRequestException({
    code: 'INVALID_CATALOG_INPUT',
    details,
    message: 'Doctor or service data is invalid.',
    statusCode: 400,
  });
}

export function resourceNotFound(
  resource: 'doctor' | 'service' | 'specialization',
): NotFoundException {
  return new NotFoundException({
    code: 'RESOURCE_NOT_FOUND',
    message: `The requested ${resource} was not found.`,
    statusCode: 404,
  });
}

export function resourceConflict(message: string): ConflictException {
  return new ConflictException({
    code: 'RESOURCE_CONFLICT',
    message,
    statusCode: 409,
  });
}

export function doctorBookingModeChangeBlocked(): ConflictException {
  return new ConflictException({
    code: 'DOCTOR_BOOKING_MODE_CHANGE_BLOCKED',
    message:
      'Booking mode cannot change while the doctor has future active appointments.',
    statusCode: 409,
  });
}
