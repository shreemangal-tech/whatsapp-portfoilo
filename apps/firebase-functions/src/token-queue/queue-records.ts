import { createHash } from 'node:crypto';
import { z } from 'zod';
import {
  tokenQueueEntrySchema,
  tokenQueueSessionSchema,
} from '@clinic/contracts';
import { BackendError } from '../errors.js';
// SDK fencing fields are stripped at the public DTO boundary, never returned.
export const nativeQueueSessionSchema = tokenQueueSessionSchema
  .strip()
  .safeExtend({
    clinicId: z.uuid(),
    nextTokenNumber: z
      .number()
      .int()
      .min(1)
      .max(Number.MAX_SAFE_INTEGER - 1),
  });
export const nativeQueueEntrySchema = tokenQueueEntrySchema
  .strip()
  .extend({ clinicId: z.uuid() });
export type NativeQueueSession = z.infer<typeof nativeQueueSessionSchema>;
export type NativeQueueEntry = z.infer<typeof nativeQueueEntrySchema>;
export const sessionResult = (row: NativeQueueSession) =>
  tokenQueueSessionSchema.parse({
    id: row.id,
    doctorId: row.doctorId,
    localDate: row.localDate,
    timezone: row.timezone,
    startsAt: row.startsAt,
    endsAt: row.endsAt,
    status: row.status,
    closedAt: row.closedAt,
    nextTokenNumber: row.nextTokenNumber,
  });
export const entryResult = (row: NativeQueueEntry) =>
  tokenQueueEntrySchema.parse({
    id: row.id,
    queueSessionId: row.queueSessionId,
    appointmentId: row.appointmentId,
    tokenNumber: row.tokenNumber,
    status: row.status,
    calledAt: row.calledAt,
    completedAt: row.completedAt,
  });
/** Application UUID (v8), bound to the SQL-equivalent unique window tuple. */
export function queueWindowId(
  clinicId: string,
  doctorId: string,
  startsAt: string,
  endsAt: string,
) {
  const bytes = createHash('sha256')
    .update(JSON.stringify([clinicId, doctorId, startsAt, endsAt]))
    .digest()
    .subarray(0, 16);
  bytes[6] = ((bytes[6] ?? 0) & 15) | 128;
  bytes[8] = ((bytes[8] ?? 0) & 63) | 128;
  const hex = bytes.toString('hex');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}
export const queueError = (status: number, code: string, message: string) =>
  new BackendError(status, code, message);
export const queueInvalid = () =>
  queueError(400, 'INVALID_TOKEN_QUEUE_INPUT', 'Token queue data is invalid.');
export const queueMissing = () =>
  queueError(
    404,
    'TOKEN_QUEUE_RESOURCE_NOT_FOUND',
    'The requested token queue resource was not found.',
  );
export const queueClosed = () =>
  queueError(409, 'TOKEN_QUEUE_CLOSED', 'The token queue session is closed.');
export const queueCapacity = () =>
  queueError(
    409,
    'TOKEN_QUEUE_CAPACITY_UNAVAILABLE',
    'This token queue session has no remaining capacity.',
  );
export const queueInconsistent = () =>
  queueError(
    503,
    'TOKEN_QUEUE_INCONSISTENT',
    'Token queue records are inconsistent.',
  );
export const queueMismatch = () =>
  queueError(
    403,
    'TENANT_MISMATCH',
    'The requested resource does not belong to this clinic.',
  );
