import { describe, expect, it } from 'vitest';

import {
  clinicRoleLabel,
  clinicRoleUpdate,
  delegatedClinicRoleOptions,
} from './clinic-role';

describe('clinic role presentation', () => {
  it('renders backend ADMIN memberships as a legacy Manager role', () => {
    expect(clinicRoleLabel('OWNER')).toBe('Owner');
    expect(clinicRoleLabel('ADMIN')).toBe('Manager (legacy)');
    expect(clinicRoleLabel('DOCTOR')).toBe('Doctor');
    expect(clinicRoleLabel('RECEPTIONIST')).toBe('Receptionist');
  });

  it('keeps new delegated staff creation limited to Receptionist', () => {
    expect(delegatedClinicRoleOptions).toEqual([
      { label: 'Receptionist', value: 'RECEPTIONIST' },
    ]);
    expect(clinicRoleUpdate('RECEPTIONIST')).toEqual({ role: 'RECEPTIONIST' });
  });
});
