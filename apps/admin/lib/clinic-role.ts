import type { ClinicRole } from '@clinic/contracts';

export type DelegatedClinicRole = Extract<ClinicRole, 'RECEPTIONIST'>;

export const delegatedClinicRoleOptions = [
  { label: 'Receptionist', value: 'RECEPTIONIST' },
] as const satisfies readonly {
  label: string;
  value: DelegatedClinicRole;
}[];

export function clinicRoleLabel(role: ClinicRole): string {
  if (role === 'OWNER') return 'Owner';
  if (role === 'ADMIN') return 'Manager (legacy)';
  if (role === 'DOCTOR') return 'Doctor';
  return 'Receptionist';
}

export function clinicRoleUpdate(role: DelegatedClinicRole): {
  role: DelegatedClinicRole;
} {
  return { role };
}
