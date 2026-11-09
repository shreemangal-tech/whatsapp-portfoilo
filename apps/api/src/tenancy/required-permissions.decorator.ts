import { applyDecorators, SetMetadata, UseGuards } from '@nestjs/common';

import type { ClinicPermission } from '@clinic/contracts';

import { AccessTokenGuard } from '../auth/access-token.guard.js';
import { FeatureEntitlementGuard } from '../entitlements/feature-entitlement.guard.js';
import { ClinicContextGuard } from './clinic-context.guard.js';
import { PermissionsGuard } from './permissions.guard.js';
import {
  REQUIRED_BODY_PERMISSIONS,
  REQUIRED_PERMISSIONS,
} from './tenancy.constants.js';

/** Additional authorization for sensitive fields on otherwise shared endpoints. */
export function RequireBodyPermissions(
  fields: Readonly<Record<string, ClinicPermission>>,
): MethodDecorator {
  return SetMetadata(REQUIRED_BODY_PERMISSIONS, fields);
}

export function RequireClinicPermissions(
  ...permissions: ClinicPermission[]
): MethodDecorator & ClassDecorator {
  return applyDecorators(
    SetMetadata(REQUIRED_PERMISSIONS, permissions),
    UseGuards(
      AccessTokenGuard,
      ClinicContextGuard,
      PermissionsGuard,
      FeatureEntitlementGuard,
    ),
  );
}
