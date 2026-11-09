import type {
  ClinicPermission,
  ClinicRole,
  GrantableClinicPermission,
  StaffPermissionOverride,
  StaffPermissionSet,
} from './tenancy.js';
import {
  clinicPermissionValues,
  grantableClinicPermissionValues,
  staffPermissionSetSchema,
} from './tenancy.js';

const ownerPermissions = [
  'CLINIC_READ',
  'CLINIC_UPDATE',
  'TEAM_MANAGE',
  'STAFF_PERMISSIONS_MANAGE',
  'WHATSAPP_MANAGE',
  'DOCTOR_READ',
  'DOCTOR_WRITE',
  'SERVICE_READ',
  'SERVICE_WRITE',
  'SCHEDULE_READ',
  'SCHEDULE_WRITE',
  'APPOINTMENT_READ',
  'APPOINTMENT_WRITE',
  'TOKEN_QUEUE_READ',
  'TOKEN_QUEUE_WRITE',
  'PATIENT_READ',
  'PATIENT_WRITE',
  'CONVERSATION_READ',
  'CONVERSATION_WRITE',
  'DASHBOARD_READ',
  'AUDIT_READ',
] as const satisfies readonly ClinicPermission[];

const adminPermissions = ownerPermissions.filter(
  (permission) =>
    permission !== 'TEAM_MANAGE' &&
    permission !== 'STAFF_PERMISSIONS_MANAGE' &&
    permission !== 'WHATSAPP_MANAGE',
);

const receptionistPermissions = [
  'CLINIC_READ',
  'DOCTOR_READ',
  'SERVICE_READ',
  'SCHEDULE_READ',
  'APPOINTMENT_READ',
  'APPOINTMENT_WRITE',
  'TOKEN_QUEUE_READ',
  'TOKEN_QUEUE_WRITE',
  'PATIENT_READ',
  'PATIENT_WRITE',
  'CONVERSATION_READ',
  'CONVERSATION_WRITE',
] as const satisfies readonly ClinicPermission[];

const permissionMatrix: Readonly<
  Record<ClinicRole, readonly ClinicPermission[]>
> = {
  OWNER: ownerPermissions,
  // ADMIN remains only for the guarded legacy-data transition. The migration
  // converts these memberships to RECEPTIONIST and persists the equivalent
  // manager grants before normal application traffic uses the new evaluator.
  ADMIN: adminPermissions,
  RECEPTIONIST: receptionistPermissions,
  // Doctor-own profile, appointment, schedule, and queue access is enforced by
  // DoctorContextGuard. Any permission below is therefore an additional
  // clinic-wide grant rather than an escape hatch from Doctor own-scope.
  DOCTOR: ['CLINIC_READ'],
};

const grantablePermissionSet = new Set<string>(grantableClinicPermissionValues);

export interface StoredPermissionOverride {
  permissionKey: string;
  allowed: boolean;
}

export function permissionsForRole(
  role: ClinicRole,
): readonly ClinicPermission[] {
  return permissionMatrix[role];
}

export function effectivePermissions(
  role: ClinicRole,
  overrides: readonly StoredPermissionOverride[],
): ClinicPermission[] {
  if (role === 'OWNER') return [...ownerPermissions];

  const granted = new Set<ClinicPermission>(permissionsForRole(role));
  for (const override of overrides) {
    if (!grantablePermissionSet.has(override.permissionKey)) continue;
    const permission = override.permissionKey as GrantableClinicPermission;
    if (override.allowed) granted.add(permission);
    else granted.delete(permission);
  }

  return clinicPermissionValues.filter((permission) => granted.has(permission));
}

export function permissionsContain(
  granted: readonly ClinicPermission[],
  required: readonly ClinicPermission[],
): boolean {
  const grantedSet = new Set(granted);
  return required.every((permission) => grantedSet.has(permission));
}

export function roleHasPermissions(
  role: ClinicRole,
  required: readonly ClinicPermission[],
): boolean {
  return permissionsContain(permissionsForRole(role), required);
}

export function describeStaffPermissions(
  membershipId: string,
  role: ClinicRole,
  overrides: readonly StoredPermissionOverride[],
): StaffPermissionSet {
  const defaultPermissions = grantableClinicPermissionValues.filter(
    (permission) => permissionsForRole(role).includes(permission),
  );
  const effective = effectivePermissions(role, overrides);
  const effectiveGrantable = grantableClinicPermissionValues.filter(
    (permission) => effective.includes(permission),
  );
  const overridesByPermission = new Map(
    overrides
      .filter(({ permissionKey }) => grantablePermissionSet.has(permissionKey))
      .map(({ allowed, permissionKey }) => [permissionKey, allowed] as const),
  );
  const normalizedOverrides: StaffPermissionOverride[] =
    grantableClinicPermissionValues.flatMap((permission) => {
      const allowed = overridesByPermission.get(permission);
      return allowed === undefined ? [] : [{ allowed, permission }];
    });

  return staffPermissionSetSchema.parse({
    defaultPermissions,
    effectivePermissions: effectiveGrantable,
    membershipId,
    overrides: normalizedOverrides,
    role,
  });
}

export function overridesForDesiredPermissions(
  role: ClinicRole,
  desired: readonly GrantableClinicPermission[],
): StaffPermissionOverride[] {
  const desiredSet = new Set<GrantableClinicPermission>(desired);
  const defaults = new Set<ClinicPermission>(permissionsForRole(role));

  return grantableClinicPermissionValues.flatMap((permission) => {
    const desiredAllowed = desiredSet.has(permission);
    const defaultAllowed = defaults.has(permission);
    return desiredAllowed === defaultAllowed
      ? []
      : [{ allowed: desiredAllowed, permission }];
  });
}
