import { Timestamp } from 'firebase-admin/firestore';
import { z } from 'zod';
import { auditLogSummarySchema } from '@clinic/contracts';
import { BackendError } from '../errors.js';
import { publicAuditId } from './audit-id.js';

export const invalidAudit = () =>
  new BackendError(
    503,
    'AUDIT_DATA_INVALID',
    'Clinic audit history is inconsistent.',
  );
const recordSchema = z
  .object({
    clinicId: z.uuid().optional(),
    action: z.string().min(1),
    actorType: z.string().min(1).optional(),
    actorUserId: z.uuid().nullable().optional(),
    entityType: z.string().min(1),
    entityId: z.string().nullable().optional(),
    requestId: z.string().min(1).nullable().optional(),
    createdAt: z.iso.datetime(),
  })
  .catchall(z.unknown());
const excluded = new Set([
  'id',
  'clinicId',
  'action',
  'actorType',
  'actorUserId',
  'entityType',
  'entityId',
  'requestId',
  'createdAt',
  'before',
  'after',
  'metadata',
  '_commitFence',
]);
const secret =
  /password|secret|ciphertext|authorization|cookie|(?:access|refresh|verify|bearer|portal|activation|reset|id)token|tokenhash|^otp(?:code|digest|pepper|hash|value)?$|(?:encryption|signing|private)key/;

/** Read-time boundary also protects legacy audit payloads. Never return credential material. */
export function redactAuditValue(value: unknown, depth = 0): unknown {
  if (depth > 40) throw invalidAudit();
  if (value === null || typeof value === 'string' || typeof value === 'boolean')
    return value;
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (value instanceof Timestamp) return value.toDate().toISOString();
  if (value instanceof Date) return value.toISOString();
  if (Array.isArray(value))
    return value.map((item) => redactAuditValue(item, depth + 1));
  if (typeof value !== 'object') throw invalidAudit();
  return Object.fromEntries(
    Object.entries(value)
      .filter(([key]) => key !== '_commitFence')
      .map(([key, item]) => {
        const normalized = key.toLowerCase().replaceAll(/[^a-z]/g, '');
        return [
          key,
          normalized === 'token' ||
          normalized === 'key' ||
          secret.test(normalized)
            ? '[REDACTED]'
            : redactAuditValue(item, depth + 1),
        ];
      }),
  );
}

export function auditRecord(cid: string, id: string, raw: unknown) {
  const parsed = recordSchema.safeParse(raw);
  if (
    !parsed.success ||
    (parsed.data.clinicId !== undefined && parsed.data.clinicId !== cid)
  )
    throw invalidAudit();
  const row = parsed.data;
  let publicId: string;
  try {
    publicId = publicAuditId(id);
  } catch {
    throw invalidAudit();
  }
  const entityId = z.uuid().safeParse(row.entityId);
  const summary = auditLogSummarySchema.parse({
    id: publicId,
    action: row.action,
    actorType: row.actorType ?? (row.actorUserId ? 'USER' : 'SYSTEM'),
    actorUserId: row.actorUserId ?? null,
    entityType: row.entityType,
    entityId: entityId.success ? entityId.data : null,
    requestId: row.requestId ?? 'native-audit:' + id,
    createdAt: row.createdAt,
  });
  return {
    summary,
    details: () => {
      const extras = Object.fromEntries(
        Object.entries(row).filter(([key]) => !excluded.has(key)),
      );
      const before =
        row.before === undefined ? null : redactAuditValue(row.before);
      let after =
        row.after !== undefined
          ? row.after
          : (row.metadata ?? (Object.keys(extras).length ? extras : null));
      if (row.entityId && !entityId.success)
        after = { sourceEntityId: row.entityId, changes: after };
      return { ...summary, before, after: redactAuditValue(after) };
    },
  };
}
