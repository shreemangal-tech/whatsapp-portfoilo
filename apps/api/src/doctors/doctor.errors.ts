import { ForbiddenException } from '@nestjs/common';

export const doctorProfileAccessDenied = () =>
  new ForbiddenException({
    code: 'DOCTOR_PROFILE_ACCESS_DENIED',
    message: 'An active linked Doctor profile is required.',
  });
