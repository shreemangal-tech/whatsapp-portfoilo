import { createHash } from 'node:crypto';
import { z } from 'zod';
import { BackendError } from '../errors.js';

export const operationDataInvalid = () =>
  new BackendError(
    503,
    'OPERATIONAL_DATA_INVALID',
    'Operational references are inconsistent.',
  );
export const operationMissing = () =>
  new BackendError(
    404,
    'OPERATIONAL_FAILURE_NOT_FOUND',
    'That failed operation was not found for this clinic.',
  );
export const operationNotReplayable = () =>
  new BackendError(
    409,
    'OPERATIONAL_FAILURE_NOT_REPLAYABLE',
    'That operation is no longer in a replayable failed state.',
  );
export const webhookOperationReferenceSchema = z.object({
  id: z.uuid(),
  clinicId: z.uuid(),
  connectionId: z.uuid(),
  webhookId: z.string().regex(/^[a-f0-9]{64}$/),
});
/** A colliding digest is rejected when its immutable reference is materialized. */
export function webhookOperationId(cid: string, key: string) {
  z.uuid().parse(cid);
  z.string()
    .regex(/^[a-f0-9]{64}$/)
    .parse(key);
  const hash = createHash('sha256')
    .update(JSON.stringify(['WEBHOOK_OPERATION_V1', cid, key]))
    .digest('hex');
  const hex =
    hash.slice(0, 12) +
    '8' +
    hash.slice(13, 16) +
    ((parseInt(hash.charAt(16), 16) & 3) | 8).toString(16) +
    hash.slice(17, 32);
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}
