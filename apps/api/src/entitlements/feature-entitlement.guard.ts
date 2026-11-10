import { CanActivate, ExecutionContext, Injectable } from '@nestjs/common';
import { Reflector } from '@nestjs/core';

import type { ClinicPermission, PlanFeatureKey } from '@clinic/contracts';

import type { ClinicContextRequest } from '../tenancy/clinic-context.types.js';
import {
  REQUIRED_BODY_PERMISSIONS,
  REQUIRED_PERMISSIONS,
} from '../tenancy/tenancy.constants.js';
import { REQUIRED_PLAN_FEATURES } from './entitlement.constants.js';
import { EntitlementService } from './entitlement.service.js';
import { featuresForPermissions } from './permission-feature-map.js';

@Injectable()
export class FeatureEntitlementGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly entitlements: EntitlementService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const explicitFeatures =
      this.reflector.getAllAndOverride<PlanFeatureKey[] | undefined>(
        REQUIRED_PLAN_FEATURES,
        [context.getHandler(), context.getClass()],
      ) ?? [];
    const requiredPermissions =
      this.reflector.getAllAndOverride<ClinicPermission[] | undefined>(
        REQUIRED_PERMISSIONS,
        [context.getHandler(), context.getClass()],
      ) ?? [];
    const bodyPermissions =
      this.reflector.getAllAndOverride<
        Readonly<Record<string, ClinicPermission>> | undefined
      >(REQUIRED_BODY_PERMISSIONS, [
        context.getHandler(),
        context.getClass(),
      ]) ?? {};
    const request = context.switchToHttp().getRequest<ClinicContextRequest>();
    const body =
      typeof request.body === 'object' && request.body !== null
        ? (request.body as Record<string, unknown>)
        : {};
    const activeBodyPermissions = Object.entries(bodyPermissions).flatMap(
      ([field, permission]) =>
        Object.prototype.hasOwnProperty.call(body, field) ? [permission] : [],
    );
    const requiredFeatures = [
      ...new Set([
        ...explicitFeatures,
        ...featuresForPermissions([
          ...requiredPermissions,
          ...activeBodyPermissions,
        ]),
      ]),
    ];

    if (requiredFeatures.length === 0) return true;

    if (request.clinicContext === undefined) {
      throw new Error(
        'FeatureEntitlementGuard requires ClinicContextGuard first.',
      );
    }
    if (request.clinicContext.readOnlySupport) return true;
    await this.entitlements.assertFeatures(
      request.clinicContext.clinicId,
      requiredFeatures,
    );
    return true;
  }
}
