import { z } from 'zod';
import {
  deletionResourceSchema,
  deletionJobProgressSchema,
} from '@clinic/contracts';
import { scopedMessageKey } from '../whatsapp/message-records.js';
const time = z.iso.datetime();
export const purgeJobSchema = z.object({
  id: z.uuid(),
  resource: deletionResourceSchema,
  targetId: z.uuid(),
  clinicId: z.uuid().nullable(),
  targetPath: z.string(),
  actorUserId: z.uuid(),
  subjectUserId: z.uuid().nullable(),
  status: z.enum(['PENDING', 'RUNNING', 'FAILED', 'DONE']),
  workPending: z.boolean(),
  leaseId: z.uuid().nullable(),
  leaseUntil: time.nullable(),
  nextAttemptAt: time,
  createdAt: time,
  updatedAt: time,
  deletedCount: z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER),
  lastStage: z.string().nullable(),
  failureCode: z.string().nullable(),
  edgeCursor: z.uuid().nullable(),
  edgesDone: z.boolean(),
  contactKey: z
    .string()
    .regex(/^[a-f0-9]{64}$/)
    .nullable(),
});
export type PurgeJob = z.infer<typeof purgeJobSchema>;
export const purgeClaimSchema = z.object({
  jobId: z.uuid(),
  resource: deletionResourceSchema,
  targetId: z.uuid(),
  clinicId: z.uuid().nullable(),
});
export const purgeClaimKey = (
  resource: string,
  cid: string | null,
  id: string,
) => scopedMessageKey('PURGE', resource, cid ?? '', id);
export const purgeProgressSchema = deletionJobProgressSchema;
