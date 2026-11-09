import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  UnauthorizedException,
} from '@nestjs/common';

export function authenticationFailed(): UnauthorizedException {
  return new UnauthorizedException({
    code: 'AUTHENTICATION_FAILED',
    message: 'Authentication credentials are invalid.',
    statusCode: 401,
  });
}

export function passwordChangeRequired(): ForbiddenException {
  return new ForbiddenException({
    code: 'PASSWORD_CHANGE_REQUIRED',
    message: 'Change your temporary password before continuing.',
    statusCode: 403,
  });
}

export function passwordChangeNotRequired(): ConflictException {
  return new ConflictException({
    code: 'PASSWORD_CHANGE_NOT_REQUIRED',
    message: 'A temporary-password change is not required for this account.',
    statusCode: 409,
  });
}

export function passwordMustDiffer(): BadRequestException {
  return new BadRequestException({
    code: 'PASSWORD_MUST_DIFFER',
    message: 'Choose a password different from the temporary password.',
    statusCode: 400,
  });
}
