import { z } from 'zod';
import {
  deletionResourceSchema,
  type ClinicPermission,
  type DeletionResource,
} from '@clinic/contracts';
import { BackendError } from '../errors.js';

export const deletionPermissions: Partial<
  Record<DeletionResource, ClinicPermission>
> = {
  patients: 'PATIENT_WRITE',
  doctors: 'DOCTOR_WRITE',
  services: 'SERVICE_WRITE',
  staff: 'TEAM_MANAGE',
};
export const deletionQuerySchema = z.strictObject({
  archived: z.enum(['true', 'false']).optional(),
  after: z.uuid().optional(),
  clinicId: z.uuid().optional(),
});
export const deletionMissing = () =>
  new BackendError(
    404,
    'DELETION_RECORD_NOT_FOUND',
    'The record was not found in this scope.',
  );
export const deletionInvalid = () =>
  new BackendError(400, 'INVALID_DELETION_INPUT', 'Removal input is invalid.');
export const deletionDataInvalid = () =>
  new BackendError(
    503,
    'DELETION_DATA_INVALID',
    'Stored removal references are inconsistent.',
  );
export const deletionBlocked = (blockers: string[]) =>
  new BackendError(409, 'DELETION_BLOCKED', blockers.join(' '), { blockers });
export function deletionResource(raw: unknown) {
  const parsed = deletionResourceSchema.safeParse(raw);
  if (!parsed.success)
    throw new BackendError(
      400,
      'INVALID_DELETION_RESOURCE',
      'Unsupported record type.',
    );
  return parsed.data;
}
export function deletionId(raw: unknown) {
  const parsed = z.uuid().safeParse(raw);
  if (!parsed.success) throw deletionInvalid();
  return parsed.data.toLowerCase();
}
