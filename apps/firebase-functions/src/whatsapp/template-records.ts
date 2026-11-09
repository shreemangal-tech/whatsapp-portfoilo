import { z } from 'zod';
import {
  createMessageTemplateSchema,
  templatePurposeSchema,
  templateParameterSourceSchema,
  whatsappTemplateSyncSchema,
} from '@clinic/contracts';
import { scopedMessageKey } from './message-records.js';
import { firebaseUidSchema } from '../identity/identity-record.js';

const numeric = z.string().regex(/^\d{1,32}$/);
export const templateBlueprintSchema = z
  .strictObject({
    id: z.uuid(),
    code: z.string().trim().min(1).max(120),
    title: z.string().trim().min(1).max(160),
    description: z.string().trim().min(1).max(1000),
    languageLabel: z.string().trim().min(1).max(120),
    isActive: z.boolean(),
    sortOrder: z.number().int().min(0).max(100000),
    input: createMessageTemplateSchema.strict(),
  })
  .refine((row) => row.input.purpose !== 'UNASSIGNED', {
    message: 'A configured message option must have a patient-message purpose.',
  });
export const blueprintDirectorySchema = z.object({
  revision: z.uuid(),
  items: z.array(templateBlueprintSchema).max(500),
  updatedAt: z.iso.datetime(),
});
export type TemplateBlueprint = z.infer<typeof templateBlueprintSchema>;
export const templateBindingSchema = z.object({
  id: z.uuid(),
  clinicId: z.uuid(),
  provider: z.literal('META'),
  providerAppId: numeric,
  wabaId: numeric,
  identity: z.string().regex(/^[a-f0-9]{64}$/),
  providerTemplateName: z.string().regex(/^[a-z0-9_]{1,512}$/),
  languageCode: z.string().min(1).max(35),
  blueprintId: z.uuid().nullable(),
  purpose: templatePurposeSchema,
  parameterMappings: z.array(templateParameterSourceSchema).max(10),
  isActive: z.boolean(),
  revision: z.uuid(),
  createdAt: z.iso.datetime(),
  updatedAt: z.iso.datetime(),
  lastCategory: z.string().nullable(),
});
export type NativeTemplateBinding = z.infer<typeof templateBindingSchema>;
export const templateFactSchema = z.object({
  templateId: z.uuid(),
  identity: z.string().regex(/^[a-f0-9]{64}$/),
  name: z.string().regex(/^[a-z0-9_]{1,512}$/),
  languageCode: z.string().min(1).max(35),
  status: z.string().min(1).max(100),
  category: z.string().min(1).max(100).nullable(),
  components: z.array(z.unknown()),
  observedAt: z.iso.datetime(),
});
export const templateCatalogueSchema = z.object({
  clinicId: z.uuid(),
  providerAppId: numeric,
  wabaId: numeric,
  activeSnapshot: z.uuid().nullable(),
  refreshJobId: z.uuid().nullable(),
  trusted: z.boolean(),
  count: z.number().int().min(0).max(2000),
  approvedCount: z.number().int().min(0).max(2000),
  synchronizedAt: z.iso.datetime().nullable(),
});
export const templateSyncJobSchema = whatsappTemplateSyncSchema.extend({
  clinicId: z.uuid(),
  connectionId: z.uuid(),
  connectionRevision: z.uuid(),
  providerAppId: numeric,
  wabaId: numeric,
  actor: z.object({
    uid: firebaseUidSchema,
    userId: z.uuid(),
    sessionId: z.uuid(),
    issuedAt: z.number().int().nonnegative(),
  }),
  cursor: z.string().min(1).max(2048).nullable(),
  seenCursors: z.array(z.string().regex(/^[a-f0-9]{64}$/)).max(20),
  pageAttempts: z.number().int().min(0).max(5),
  approvedCount: z.number().int().min(0).max(2000),
  workPending: z.boolean(),
  nextAttemptAt: z.iso.datetime(),
  leaseId: z.uuid().nullable(),
  leaseUntil: z.iso.datetime().nullable(),
});
export type TemplateSyncJob = z.infer<typeof templateSyncJobSchema>;
export const templateIdentity = (
  app: string,
  waba: string,
  name: string,
  language: string,
) => scopedMessageKey('META', app, waba, name, language);
