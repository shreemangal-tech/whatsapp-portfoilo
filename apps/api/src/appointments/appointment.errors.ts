import {
  BadRequestException,
  ConflictException,
  NotFoundException,
} from '@nestjs/common';

export function invalidAppointmentInput(
  details?: unknown,
): BadRequestException {
  return new BadRequestException({
    code: 'INVALID_APPOINTMENT_INPUT',
    details,
    message: 'Appointment data is invalid.',
    statusCode: 400,
  });
}

export function appointmentNotFound(): NotFoundException {
  return new NotFoundException({
    code: 'APPOINTMENT_NOT_FOUND',
    message: 'The requested appointment was not found.',
    statusCode: 404,
  });
}

export function appointmentResourceNotFound(): NotFoundException {
  return new NotFoundException({
    code: 'RESOURCE_NOT_FOUND',
    message: 'A requested appointment resource was not found.',
    statusCode: 404,
  });
}

export function slotUnavailable(): ConflictException {
  return new ConflictException({
    code: 'SLOT_UNAVAILABLE',
    message: 'The selected slot is no longer available.',
    statusCode: 409,
  });
}

export function bookingTermsChanged(): ConflictException {
  return new ConflictException({
    code: 'BOOKING_TERMS_CHANGED',
    message: 'The appointment price or duration has changed.',
    statusCode: 409,
  });
}

export function invalidAppointmentTransition(): ConflictException {
  return new ConflictException({
    code: 'INVALID_APPOINTMENT_TRANSITION',
    message:
      'The appointment cannot perform that transition from its current state.',
    statusCode: 409,
  });
}

export function appointmentSelfServiceWindowClosed(): ConflictException {
  return new ConflictException({
    code: 'APPOINTMENT_SELF_SERVICE_WINDOW_CLOSED',
    message: 'This appointment can no longer be changed online.',
    statusCode: 409,
  });
}

export function tokenQueueActionRequired(): ConflictException {
  return new ConflictException({
    code: 'TOKEN_QUEUE_ACTION_REQUIRED',
    message: 'Use the token queue action for this appointment.',
    statusCode: 409,
  });
}
