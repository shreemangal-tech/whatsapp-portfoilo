import { z } from 'zod';
import {
  authenticatedUserSchema,
  clinicRoleSchema,
  clinicPermissionSchema,
} from '@clinic/contracts';

export const firebaseUidSchema = z.string().regex(/^[A-Za-z0-9_-]{1,128}$/);
export const userRecordSchema = z.object({
  profile: authenticatedUserSchema,
  status: z.enum(['ACTIVE', 'INACTIVE', 'DISABLED', 'PENDING_VERIFICATION']),
  validAfterSeconds: z.number().int().nonnegative(),
  credentialVersion: z.number().int().nonnegative(),
  passwordHash: z.string().nullable(),
  emailVerifiedAt: z.iso.datetime().nullable(),
  membershipClinics: z.array(z.uuid()),
});
export type UserRecord = z.infer<typeof userRecordSchema>;
export const membershipRecordSchema = z.object({
  id: z.uuid(),
  userId: z.uuid(),
  role: clinicRoleSchema,
  status: z.enum(['ACTIVE', 'INACTIVE', 'DISABLED']),
  overrides: z.array(
    z.object({ permissionKey: clinicPermissionSchema, allowed: z.boolean() }),
  ),
  doctorId: z.uuid().nullable(),
});
export const authSessionSchema = z.object({
  uid: firebaseUidSchema,
  userId: z.uuid(),
  credentialVersion: z.number().int().nonnegative(),
  refreshTokenHash: z.string().regex(/^[a-f0-9]{64}$/),
  previousRefreshTokenHash: z
    .string()
    .regex(/^[a-f0-9]{64}$/)
    .nullable(),
  previousRotatedAt: z.iso.datetime().nullable(),
  createdAt: z.iso.datetime(),
  lastUsedAt: z.iso.datetime(),
  expiresAt: z.iso.datetime(),
  revokedAt: z.iso.datetime().nullable(),
});
export type AuthSessionRecord = z.infer<typeof authSessionSchema>;
