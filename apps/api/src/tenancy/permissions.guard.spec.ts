import {
  ForbiddenException,
  type ExecutionContext,
  type Type,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { describe, expect, it } from 'vitest';

import type { ClinicPermission, ClinicRole } from '@clinic/contracts';

import type { ClinicContextRequest } from './clinic-context.types.js';
import { permissionsForRole } from './permissions.js';
import { PermissionsGuard } from './permissions.guard.js';
import {
  REQUIRED_BODY_PERMISSIONS,
  REQUIRED_PERMISSIONS,
} from './tenancy.constants.js';

class ProtectedController {
  readonly scope = 'test';
}

function ownerOnlyHandler(): string {
  return 'owner-only';
}

Reflect.defineMetadata(REQUIRED_PERMISSIONS, ['TEAM_MANAGE'], ownerOnlyHandler);

function contextFor(
  role: ClinicRole,
  permissions: readonly ClinicPermission[] = permissionsForRole(role),
): ExecutionContext {
  const request = {
    clinicContext: {
      clinicId: 'clinic-id',
      currency: 'USD',
      membershipId: 'membership-id',
      permissions: [...permissions],
      role,
      timezone: 'UTC',
    },
  } as ClinicContextRequest;
  return {
    getClass: () => ProtectedController as Type,
    getHandler: () => ownerOnlyHandler,
    switchToHttp: () => ({
      getNext: () => undefined,
      getRequest: () => request,
      getResponse: () => undefined,
    }),
  } as unknown as ExecutionContext;
}

describe('PermissionsGuard', () => {
  const guard = new PermissionsGuard(new Reflector());

  it('allows a context with every required effective permission', () => {
    expect(guard.canActivate(contextFor('OWNER'))).toBe(true);
  });

  it('allows a receptionist when an explicit effective grant is present', () => {
    expect(
      guard.canActivate(
        contextFor('RECEPTIONIST', [
          ...permissionsForRole('RECEPTIONIST'),
          'TEAM_MANAGE',
        ]),
      ),
    ).toBe(true);
  });

  it('returns the stable forbidden error when the effective permission is absent', () => {
    try {
      guard.canActivate(contextFor('RECEPTIONIST'));
      throw new Error('Expected permission denial.');
    } catch (error: unknown) {
      expect(error).toBeInstanceOf(ForbiddenException);
      if (!(error instanceof ForbiddenException)) throw error;
      expect(error.getResponse()).toMatchObject({ code: 'FORBIDDEN' });
    }
  });

  it('protects schedule fields without blocking ordinary profile changes', () => {
    Reflect.defineMetadata(
      REQUIRED_BODY_PERMISSIONS,
      { scheduleMode: 'SCHEDULE_WRITE' },
      ownerOnlyHandler,
    );
    try {
      const context = contextFor('RECEPTIONIST', ['TEAM_MANAGE']);
      const request = context.switchToHttp().getRequest<ClinicContextRequest>();
      request.body = { name: 'Profile edit' };
      expect(guard.canActivate(context)).toBe(true);
      request.body = { scheduleMode: 'INHERIT_CLINIC' };
      expect(() => guard.canActivate(context)).toThrow(ForbiddenException);
      request.clinicContext?.permissions.push('SCHEDULE_WRITE');
      expect(guard.canActivate(context)).toBe(true);
    } finally {
      Reflect.deleteMetadata(REQUIRED_BODY_PERMISSIONS, ownerOnlyHandler);
    }
  });
});
