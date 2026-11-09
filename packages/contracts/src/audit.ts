import { z } from 'zod';

export const auditLogQuerySchema = z.strictObject({
  cursor: z.uuid().optional(),
  limit: z.coerce.number().int().min(1).max(100).default(50),
  action: z.string().max(120).optional(),
  entityType: z.string().max(120).optional(),
});

export const auditLogSummarySchema = z.object({
  id: z.uuid(),
  action: z.string().min(1),
  actorType: z.string().min(1),
  actorUserId: z.uuid().nullable(),
  entityType: z.string().min(1),
  entityId: z.uuid().nullable(),
  requestId: z.string().min(1),
  createdAt: z.iso.datetime(),
});

export const auditLogDetailSchema = auditLogSummarySchema.extend({
  before: z.unknown().nullable(),
  after: z.unknown().nullable(),
});

export const auditLogListSchema = z.object({
  items: z.array(auditLogSummarySchema),
  nextCursor: z.uuid().nullable(),
});

export const auditLogExportSchema = z.object({
  items: z.array(auditLogDetailSchema),
  nextCursor: z.uuid().nullable(),
});

export type AuditLogSummary = z.infer<typeof auditLogSummarySchema>;
export type AuditLogDetail = z.infer<typeof auditLogDetailSchema>;
export type AuditLogList = z.infer<typeof auditLogListSchema>;
export type AuditLogExport = z.infer<typeof auditLogExportSchema>;
