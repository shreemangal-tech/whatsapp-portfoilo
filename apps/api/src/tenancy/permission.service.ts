import { Injectable } from '@nestjs/common';

import type {
  ClinicPermission,
  ClinicRole,
  GrantableClinicPermission,
  StaffPermissionOverride,
  StaffPermissionSet,
} from '@clinic/contracts';

import {
  describeStaffPermissions,
  effectivePermissions,
  overridesForDesiredPermissions,
  permissionsForRole,
  type StoredPermissionOverride,
} from './permissions.js';

@Injectable()
export class PermissionService {
  defaults(role: ClinicRole): readonly ClinicPermission[] {
    return permissionsForRole(role);
  }

  effective(
    role: ClinicRole,
    overrides: readonly StoredPermissionOverride[],
  ): ClinicPermission[] {
    return effectivePermissions(role, overrides);
  }

  describe(
    membershipId: string,
    role: ClinicRole,
    overrides: readonly StoredPermissionOverride[],
  ): StaffPermissionSet {
    return describeStaffPermissions(membershipId, role, overrides);
  }

  overridesForDesired(
    role: ClinicRole,
    desired: readonly GrantableClinicPermission[],
  ): StaffPermissionOverride[] {
    return overridesForDesiredPermissions(role, desired);
  }
}
