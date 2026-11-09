import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  HttpException,
  ServiceUnavailableException,
  UnauthorizedException,
} from '@nestjs/common';

export function invalidPortalInput(): BadRequestException {
  return new BadRequestException({
    code: 'INVALID_PORTAL_INPUT',
    message: 'The portal request is invalid.',
    statusCode: 400,
  });
}

export function invalidPortalLink(): UnauthorizedException {
  return new UnauthorizedException({
    code: 'PORTAL_LINK_INVALID',
    message: 'This appointment link is invalid or no longer available.',
    statusCode: 401,
  });
}

export function invalidPortalSession(): UnauthorizedException {
  return new UnauthorizedException({
    code: 'PORTAL_SESSION_INVALID',
    message: 'This portal session is invalid or no longer available.',
    statusCode: 401,
  });
}

export function expiredPortalSession(): UnauthorizedException {
  return new UnauthorizedException({
    code: 'PORTAL_SESSION_EXPIRED',
    message: 'This portal session has expired.',
    statusCode: 401,
  });
}

export function portalSecurityRequired(): ForbiddenException {
  return new ForbiddenException({
    code: 'PORTAL_SECURITY_REQUIRED',
    message: 'Refresh this page and try again.',
    statusCode: 403,
  });
}

export function portalStepUpRequired(): ForbiddenException {
  return new ForbiddenException({
    code: 'PORTAL_VERIFICATION_REQUIRED',
    message: 'Verify your WhatsApp number before continuing.',
    statusCode: 403,
  });
}

export function portalVerificationUnavailable(): ServiceUnavailableException {
  return new ServiceUnavailableException({
    code: 'PORTAL_VERIFICATION_UNAVAILABLE',
    message: 'Verification is unavailable. Contact the clinic for help.',
    statusCode: 503,
  });
}

export function portalVerificationLimited(): HttpException {
  return new HttpException(
    {
      code: 'PORTAL_VERIFICATION_LIMITED',
      message: 'Please wait before requesting another verification code.',
      statusCode: 429,
    },
    429,
  );
}

export function portalVerificationInvalid(): BadRequestException {
  return new BadRequestException({
    code: 'PORTAL_VERIFICATION_INVALID',
    message: 'The verification code is invalid or expired.',
    statusCode: 400,
  });
}

export function portalActionUnavailable(): ConflictException {
  return new ConflictException({
    code: 'PORTAL_ACTION_UNAVAILABLE',
    message: 'This appointment can no longer be changed.',
    statusCode: 409,
  });
}
