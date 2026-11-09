import { ConflictException, NotFoundException } from '@nestjs/common';

export const planNotFound = () =>
  new NotFoundException({
    code: 'PLAN_NOT_FOUND',
    message: 'Plan not found.',
  });

export const planCodeConflict = () =>
  new ConflictException({
    code: 'PLAN_CODE_CONFLICT',
    message: 'That plan code is already in use.',
  });

export const planImmutable = (reason: 'ARCHIVED' | 'ASSIGNED') =>
  new ConflictException({
    code: 'PLAN_IMMUTABLE',
    message:
      reason === 'ARCHIVED'
        ? 'Archived plans cannot be edited. Create a new plan version instead.'
        : 'Plans assigned to clinics cannot be edited in place. Create a new plan version and reassign clinics deliberately.',
    reason,
    statusCode: 409,
  });
