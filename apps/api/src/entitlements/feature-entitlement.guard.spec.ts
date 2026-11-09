import type { ExecutionContext, Type } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import type { ClinicContextRequest } from '../tenancy/clinic-context.types.js';
import {
  REQUIRED_BODY_PERMISSIONS,
  REQUIRED_PERMISSIONS,
} from '../tenancy/tenancy.constants.js';
import { REQUIRED_PLAN_FEATURES } from './entitlement.constants.js';
import type { EntitlementService } from './entitlement.service.js';
import { FeatureEntitlementGuard } from './feature-entitlement.guard.js';

class ProtectedController {
  marker(): boolean {
    return true;
  }
}
function protectedHandler(): void {
  return undefined;
}

function context(body: Record<string, unknown> = {}): ExecutionContext {
  const request = {
    body,
    clinicContext: {
      clinicId: 'clinic-id',
      currency: 'INR',
      membershipId: 'membership-id',
      permissions: ['APPOINTMENT_READ'],
      role: 'RECEPTIONIST',
      timezone: 'Asia/Kolkata',
    },
  } as ClinicContextRequest;
  return {
    getClass: () => ProtectedController as Type,
    getHandler: () => protectedHandler,
    switchToHttp: () => ({
      getNext: () => undefined,
      getRequest: () => request,
      getResponse: () => undefined,
    }),
  } as unknown as ExecutionContext;
}

const assertFeatures = vi.fn();
const entitlements = { assertFeatures } as unknown as EntitlementService;

describe('FeatureEntitlementGuard', () => {
  const reflector = new Reflector();
  const guard = new FeatureEntitlementGuard(reflector, entitlements);

  beforeEach(() => {
    assertFeatures.mockReset();
    assertFeatures.mockResolvedValue(undefined);
    Reflect.deleteMetadata(REQUIRED_PERMISSIONS, protectedHandler);
    Reflect.deleteMetadata(REQUIRED_BODY_PERMISSIONS, protectedHandler);
    Reflect.deleteMetadata(REQUIRED_PLAN_FEATURES, protectedHandler);
  });

  it('derives required plan features from permission metadata', async () => {
    Reflect.defineMetadata(
      REQUIRED_PERMISSIONS,
      ['APPOINTMENT_READ', 'PATIENT_READ'],
      protectedHandler,
    );

    await expect(guard.canActivate(context())).resolves.toBe(true);
    expect(assertFeatures).toHaveBeenCalledWith('clinic-id', [
      'appointments',
      'patients',
    ]);
  });

  it('combines explicit and permission-derived plan features without duplicates', async () => {
    Reflect.defineMetadata(
      REQUIRED_PERMISSIONS,
      ['APPOINTMENT_WRITE'],
      protectedHandler,
    );
    Reflect.defineMetadata(
      REQUIRED_PLAN_FEATURES,
      ['appointments', 'token_queue'],
      protectedHandler,
    );

    await guard.canActivate(context());
    expect(assertFeatures).toHaveBeenCalledWith('clinic-id', [
      'appointments',
      'token_queue',
    ]);
  });

  it('does not query entitlements when no feature-bearing metadata exists', async () => {
    Reflect.defineMetadata(
      REQUIRED_PERMISSIONS,
      ['CLINIC_READ'],
      protectedHandler,
    );

    await expect(guard.canActivate(context())).resolves.toBe(true);
    expect(assertFeatures).not.toHaveBeenCalled();
  });

  it('requires plan features for permission-gated body fields only when supplied', async () => {
    Reflect.defineMetadata(
      REQUIRED_BODY_PERMISSIONS,
      { scheduleMode: 'SCHEDULE_WRITE', serviceIds: 'SERVICE_WRITE' },
      protectedHandler,
    );

    await guard.canActivate(context({ name: 'Profile only' }));
    expect(assertFeatures).not.toHaveBeenCalled();

    await guard.canActivate(context({ serviceIds: [] }));
    expect(assertFeatures).toHaveBeenLastCalledWith('clinic-id', ['services']);
  });
});
