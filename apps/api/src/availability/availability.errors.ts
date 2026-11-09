import { BadRequestException, NotFoundException } from '@nestjs/common';

export function invalidAvailability(details?: unknown): BadRequestException {
  return new BadRequestException({
    code: 'INVALID_AVAILABILITY_QUERY',
    details,
    message: 'Availability query is invalid.',
    statusCode: 400,
  });
}

export function availabilityResourceNotFound(): NotFoundException {
  return new NotFoundException({
    code: 'RESOURCE_NOT_FOUND',
    message: 'The requested availability resource was not found.',
    statusCode: 404,
  });
}
