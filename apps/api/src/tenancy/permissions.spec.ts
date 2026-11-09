import { describe, expect, it } from 'vitest';

import {
  describeStaffPermissions,
  effectivePermissions,
  overridesForDesiredPermissions,
  permissionsForRole,
  roleHasPermissions,
} from './permissions.js';

describe('permission matrix', () => {
  it('gives owners permission administration, team and WhatsApp access', () => {
    expect(
      roleHasPermissions('OWNER', [
        'STAFF_PERMISSIONS_MANAGE',
        'TEAM_MANAGE',
        'WHATSAPP_MANAGE',
      ]),
    ).toBe(true);
  });

  it('never includes permission administration in delegated role defaults', () => {
    expect(permissionsForRole('ADMIN')).not.toContain(
      'STAFF_PERMISSIONS_MANAGE',
    );
    expect(permissionsForRole('RECEPTIONIST')).not.toContain(
      'STAFF_PERMISSIONS_MANAGE',
    );
    expect(permissionsForRole('DOCTOR')).not.toContain(
      'STAFF_PERMISSIONS_MANAGE',
    );
  });

  it('preserves the historical Manager default bundle for migration only', () => {
    expect(
      roleHasPermissions('ADMIN', [
        'DOCTOR_WRITE',
        'SERVICE_WRITE',
        'SCHEDULE_WRITE',
        'APPOINTMENT_WRITE',
        'PATIENT_WRITE',
        'CONVERSATION_WRITE',
        'DASHBOARD_READ',
      ]),
    ).toBe(true);
    expect(permissionsForRole('ADMIN')).not.toContain('TEAM_MANAGE');
    expect(permissionsForRole('ADMIN')).not.toContain('WHATSAPP_MANAGE');
  });

  it('keeps receptionist operational defaults intact', () => {
    expect(
      roleHasPermissions('RECEPTIONIST', [
        'APPOINTMENT_READ',
        'APPOINTMENT_WRITE',
        'PATIENT_READ',
        'PATIENT_WRITE',
        'CONVERSATION_READ',
        'CONVERSATION_WRITE',
      ]),
    ).toBe(true);
    expect(permissionsForRole('RECEPTIONIST')).not.toContain('CLINIC_UPDATE');
  });

  it('keeps Doctor generic access narrow because own-scope uses DoctorContextGuard', () => {
    expect(permissionsForRole('DOCTOR')).toEqual(['CLINIC_READ']);
    expect(roleHasPermissions('DOCTOR', ['APPOINTMENT_READ'])).toBe(false);
    expect(roleHasPermissions('DOCTOR', ['TOKEN_QUEUE_READ'])).toBe(false);
    expect(roleHasPermissions('DOCTOR', ['SCHEDULE_WRITE'])).toBe(false);
  });

  it('applies explicit grants and denials over role defaults', () => {
    const permissions = effectivePermissions('RECEPTIONIST', [
      { allowed: false, permissionKey: 'APPOINTMENT_WRITE' },
      { allowed: true, permissionKey: 'DASHBOARD_READ' },
    ]);
    expect(permissions).toContain('APPOINTMENT_READ');
    expect(permissions).not.toContain('APPOINTMENT_WRITE');
    expect(permissions).toContain('DASHBOARD_READ');
  });

  it('ignores unknown and owner-only persisted keys for staff', () => {
    const permissions = effectivePermissions('DOCTOR', [
      { allowed: true, permissionKey: 'STAFF_PERMISSIONS_MANAGE' },
      { allowed: true, permissionKey: 'NOT_A_REAL_PERMISSION' },
    ]);
    expect(permissions).toEqual(['CLINIC_READ']);
  });

  it('stores only differences from the role default bundle', () => {
    const overrides = overridesForDesiredPermissions('DOCTOR', [
      'CLINIC_READ',
      'APPOINTMENT_READ',
      'DASHBOARD_READ',
    ]);
    expect(overrides).toEqual([
      { allowed: true, permission: 'APPOINTMENT_READ' },
      { allowed: true, permission: 'DASHBOARD_READ' },
    ]);
  });

  it('describes effective access without exposing owner-only grants', () => {
    const result = describeStaffPermissions(
      '11111111-1111-4111-8111-111111111111',
      'RECEPTIONIST',
      [
        { allowed: false, permissionKey: 'PATIENT_WRITE' },
        { allowed: true, permissionKey: 'AUDIT_READ' },
      ],
    );
    expect(result.defaultPermissions).toContain('PATIENT_WRITE');
    expect(result.effectivePermissions).not.toContain('PATIENT_WRITE');
    expect(result.effectivePermissions).toContain('AUDIT_READ');
    expect(result.overrides).toEqual([
      { allowed: false, permission: 'PATIENT_WRITE' },
      { allowed: true, permission: 'AUDIT_READ' },
    ]);
  });
});
