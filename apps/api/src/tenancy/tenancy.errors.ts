import { BadRequestException, ForbiddenException } from '@nestjs/common';

export function clinicContextRequired(): BadRequestException {
  return new BadRequestException({
    code: 'CLINIC_CONTEXT_REQUIRED',
    message: 'A valid clinic context is required.',
    statusCode: 400,
  });
}

export function tenantMismatch(): ForbiddenException {
  return new ForbiddenException({
    code: 'TENANT_MISMATCH',
    message: 'The requested clinic is not available to this user.',
    statusCode: 403,
  });
}

export function permissionDenied(): ForbiddenException {
  return new ForbiddenException({
    code: 'FORBIDDEN',
    message: 'The current clinic role does not allow this operation.',
    statusCode: 403,
  });
}
