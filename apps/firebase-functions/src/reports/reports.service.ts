import {
  FieldPath,
  type Firestore,
  type Query,
} from 'firebase-admin/firestore';
import {
  auditLogQuerySchema,
  auditLogListSchema,
  auditLogExportSchema,
} from '@clinic/contracts';
import { BackendError } from '../errors.js';
import type {
  FirebaseAccessService,
  FirebaseActor,
} from '../identity/access.service.js';
import { FirebaseEntitlementService } from '../billing/entitlement.service.js';
import { auditRecord } from './audit-record.js';
import { sourceAuditId } from './audit-id.js';

export class FirebaseReportsService {
  constructor(
    readonly db: Firestore,
    readonly access: FirebaseAccessService,
    readonly entitlements = new FirebaseEntitlementService(db),
  ) {}
  async audit(
    actor: FirebaseActor,
    clinicId: string,
    raw: unknown,
    detail = false,
  ) {
    const parsed = auditLogQuerySchema.safeParse(raw);
    if (!parsed.success)
      throw new BackendError(
        400,
        'INVALID_AUDIT_QUERY',
        'Audit filters are invalid.',
      );
    const input = parsed.data;
    const authorize = async () => {
      await this.access.clinic(this.db, actor, clinicId, ['AUDIT_READ']);
      if (detail)
        await this.entitlements.assertFeatures(this.db, clinicId, [
          'advanced_reports',
        ]);
    };
    await authorize();
    const collection = this.db.collection(`clinics/${clinicId}/auditLogs`);
    let query: Query = collection;
    if (input.action !== undefined)
      query = query.where('action', '==', input.action);
    if (input.entityType !== undefined)
      query = query.where('entityType', '==', input.entityType);
    query = query
      .orderBy('createdAt', 'desc')
      .orderBy(FieldPath.documentId(), 'desc');
    if (input.cursor) {
      const id = sourceAuditId(input.cursor);
      const cursor = id === null ? null : await collection.doc(id).get();
      if (!cursor?.exists) {
        await authorize();
        return { items: [], nextCursor: null };
      }
      auditRecord(clinicId, cursor.id, cursor.data());
      query = query.startAfter(cursor);
    }
    const page = await query.limit(input.limit).get();
    const rows = page.docs.map((doc) =>
      auditRecord(clinicId, doc.id, doc.data()),
    );
    const result = {
      items: rows.map((row) => (detail ? row.details() : row.summary)),
      nextCursor:
        rows.length === input.limit ? (rows.at(-1)?.summary.id ?? null) : null,
    };
    await authorize();
    return detail
      ? auditLogExportSchema.parse(result)
      : auditLogListSchema.parse(result);
  }
}
