import { z } from 'zod';
import { appointmentPortalGrantStatusSchema } from '@clinic/contracts';
import { BackendError } from '../errors.js';

const scope = {
  clinicId: z.uuid(),
  appointmentId: z.uuid(),
  patientId: z.uuid(),
};
// Persistence readers strip transport metadata such as the conditional writer's
// _commitFence; public request contracts remain strict in @clinic/contracts.
export const portalGrantSchema = z.object({
  ...scope,
  id: z.uuid(),
  tokenHash: z.string().regex(/^[a-f0-9]{64}$/),
  status: appointmentPortalGrantStatusSchema,
  createdAt: z.iso.datetime(),
  expiresAt: z.iso.datetime(),
  revokedAt: z.iso.datetime().nullable(),
});
export const portalPointerSchema = z.object({
  ...scope,
  activeGrantId: z.uuid().nullable(),
  pendingGrantId: z.uuid().nullable(),
  revision: z.uuid(),
  updatedAt: z.iso.datetime(),
});
export const portalTokenClaimSchema = z.object({
  ...scope,
  grantId: z.uuid(),
});
export const portalSessionSchema = z.object({
  ...scope,
  id: z.uuid(),
  grantId: z.uuid(),
  createdAt: z.iso.datetime(),
  absoluteExpiresAt: z.iso.datetime(),
  lastSeenAt: z.iso.datetime(),
  revokedAt: z.iso.datetime().nullable(),
  csrfTokenHash: z
    .string()
    .regex(/^[a-f0-9]{64}$/)
    .nullable(),
  csrfExpiresAt: z.iso.datetime().nullable(),
  stepUpVerifiedAt: z.iso.datetime().nullable(),
});
export const portalError = (code = 'PORTAL_LINK_INVALID', status = 401) =>
  new BackendError(status, code, 'Appointment portal access is unavailable.');

export function portalOrigin(
  baseUrl: string,
  mode: 'emulator' | 'staging' | 'production',
) {
  const url = new URL(baseUrl);
  if (
    url.origin !== baseUrl ||
    url.username ||
    url.password ||
    (url.protocol !== 'https:' &&
      !(
        mode === 'emulator' &&
        url.protocol === 'http:' &&
        ['localhost', '127.0.0.1'].includes(url.hostname)
      ))
  )
    throw new Error('PORTAL_BASE_URL_INVALID');
  return url.origin;
}
