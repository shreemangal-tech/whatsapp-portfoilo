import { z } from 'zod';

import { currencySchema, timezoneSchema } from './clinic.js';
import { planEntitlementSchema } from './plans.js';

export const clinicRoleSchema = z.enum([
  'OWNER',
  'ADMIN',
  'RECEPTIONIST',
  'DOCTOR',
]);

export const clinicPermissionValues = [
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
] as const;

export const grantableClinicPermissionValues = [
  'CLINIC_READ',
  'CLINIC_UPDATE',
  'TEAM_MANAGE',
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
] as const;

export const clinicPermissionSchema = z.enum(clinicPermissionValues);
export const grantableClinicPermissionSchema = z.enum(
  grantableClinicPermissionValues,
);

export const clinicMembershipSchema = z.object({
  id: z.uuid(),
  role: clinicRoleSchema,
  clinic: z.object({
    id: z.uuid(),
    name: z.string().min(1),
    slug: z.string().min(1),
    timezone: timezoneSchema,
    currency: currencySchema,
  }),
});

export const clinicContextSchema = z.object({
  readOnlySupport: z.boolean().optional(),
  clinicId: z.uuid(),
  membershipId: z.uuid(),
  permissions: z.array(clinicPermissionSchema),
  entitlement: planEntitlementSchema,
  role: clinicRoleSchema,
  timezone: timezoneSchema,
  currency: currencySchema,
});

export const staffPermissionOverrideSchema = z.object({
  permission: grantableClinicPermissionSchema,
  allowed: z.boolean(),
});

export const staffPermissionSetSchema = z.object({
  membershipId: z.uuid(),
  role: clinicRoleSchema,
  defaultPermissions: z.array(grantableClinicPermissionSchema),
  effectivePermissions: z.array(grantableClinicPermissionSchema),
  overrides: z.array(staffPermissionOverrideSchema),
});

export const replaceStaffPermissionsSchema = z
  .object({
    permissions: z
      .array(grantableClinicPermissionSchema)
      .max(grantableClinicPermissionValues.length),
  })
  .superRefine(({ permissions }, context) => {
    if (new Set(permissions).size !== permissions.length) {
      context.addIssue({
        code: 'custom',
        message: 'Permissions must not contain duplicates.',
        path: ['permissions'],
      });
    }
  });

export type ClinicContextResponse = z.infer<typeof clinicContextSchema>;
export type ClinicMembership = z.infer<typeof clinicMembershipSchema>;
export type ClinicPermission = z.infer<typeof clinicPermissionSchema>;
export type GrantableClinicPermission = z.infer<
  typeof grantableClinicPermissionSchema
>;
export type ClinicRole = z.infer<typeof clinicRoleSchema>;
export type ReplaceStaffPermissions = z.infer<
  typeof replaceStaffPermissionsSchema
>;
export type StaffPermissionOverride = z.infer<
  typeof staffPermissionOverrideSchema
>;
export type StaffPermissionSet = z.infer<typeof staffPermissionSetSchema>;
