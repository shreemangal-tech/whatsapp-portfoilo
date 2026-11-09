import { z } from 'zod';
import {
  createMessageTemplateSchema,
  whatsappTemplateSetupSchema,
  whatsappReconciliationReceiptSchema,
  normalizeTemplateText,
} from '@clinic/contracts';
import { templateSyncJobSchema } from './template-records.js';
import { scopedMessageKey } from './message-records.js';

const hash = z.string().regex(/^[a-f0-9]{64}$/);
export const setupProviderFactSchema = z.object({
  name: z.string().regex(/^[a-z0-9_]{1,512}$/),
  languageCode: z.string().min(1).max(35),
  status: z.string().min(1).max(100),
  category: z.string().min(1).max(100).optional(),
  components: z.array(z.unknown()),
});
export const templateSetupJobSchema = whatsappTemplateSetupSchema
  .omit({ requiresReview: true })
  .extend({
    ...templateSyncJobSchema.pick({
      clinicId: true,
      connectionId: true,
      connectionRevision: true,
      providerAppId: true,
      wabaId: true,
      actor: true,
    }).shape,
    identity: hash,
    optionKey: hash,
    purposeKey: hash,
    blueprintHash: hash,
    input: createMessageTemplateSchema,
    phase: z.enum(['BEFORE', 'AFTER']),
    syncJobId: z.uuid().nullable(),
    refreshes: z.number().int().min(1).max(12),
    workPending: z.boolean(),
    nextAttemptAt: z.iso.datetime(),
    leaseId: z.uuid().nullable(),
    leaseUntil: z.iso.datetime().nullable(),
    dispatchStartedAt: z.iso.datetime().nullable(),
    confirmedAt: z.iso.datetime().nullable(),
    providerFact: setupProviderFactSchema.nullable(),
    reconciliation: whatsappReconciliationReceiptSchema.nullable(),
    reconciliationConnectionRevision: z.uuid().nullable(),
  });
export type TemplateSetupJob = z.infer<typeof templateSetupJobSchema>;
/** Provider-submitted content, separate from a later authorized workflow mapping. */
export const templateCreationContentKey = (input: TemplateSetupJob['input']) =>
  scopedMessageKey(
    input.name,
    input.languageCode,
    input.category,
    normalizeTemplateText(input.bodyText),
    normalizeTemplateText(input.footerText ?? ''),
  );
export const setupClaimSchema = z.object({
  jobId: z.uuid(),
  clinicId: z.uuid(),
  key: hash,
});
export const templateMutationClaimSchema = setupClaimSchema.extend({
  status: z.enum(['RESERVED', 'CONFIRMED', 'UNCERTAIN']),
  providerAppId: z.string().regex(/^\d{1,32}$/),
  wabaId: z.string().regex(/^\d{1,32}$/),
  updatedAt: z.iso.datetime(),
});
export const setupOptionKey = (app: string, waba: string, option: string) =>
  scopedMessageKey('META', app, waba, option);
export const setupPurposeKey = (app: string, waba: string, purpose: string) =>
  scopedMessageKey('META', app, waba, purpose);
export const setupResult = (job: TemplateSetupJob, now = Date.now()) =>
  whatsappTemplateSetupSchema.parse({
    ...job,
    requiresReview:
      job.status === 'UNCERTAIN' ||
      (job.status === 'DISPATCHING' &&
        job.leaseUntil !== null &&
        Date.parse(job.leaseUntil) <= now),
  });
