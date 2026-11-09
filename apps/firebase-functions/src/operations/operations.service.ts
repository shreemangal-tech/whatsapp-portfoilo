import { FieldPath, type Firestore } from 'firebase-admin/firestore';
import { conditionalTransaction } from '@clinic/firestore';
import {
  operationalFailureQuerySchema,
  operationalFailuresSchema,
  operationalReplayResultSchema,
} from '@clinic/contracts';
import { z } from 'zod';
import { BackendError } from '../errors.js';
import type {
  FirebaseAccessService,
  FirebaseActor,
} from '../identity/access.service.js';
import type { FirebaseWebhookProcessor } from '../whatsapp/webhook-processor.service.js';
import { webhookMetadataSchema } from '../whatsapp/webhook-records.js';
import { nativeWebhookKey } from '../whatsapp/webhook.service.js';
import { FailureReader } from './failure-reader.js';
import {
  webhookOperationId,
  webhookOperationReferenceSchema,
  operationDataInvalid,
  operationMissing,
  operationNotReplayable,
} from './operational-records.js';

export class FirebaseOperationsService {
  constructor(
    readonly db: Firestore,
    readonly access: FirebaseAccessService,
    readonly processor: FirebaseWebhookProcessor,
  ) {}
  reference(cid: string, id: string) {
    return this.db.doc(`clinics/${cid}/operationalWebhookRefs/${id}`);
  }
  private webhook(id: string, cid: string, raw: unknown) {
    const row = webhookMetadataSchema.safeParse(raw);
    if (
      !row.success ||
      row.data.id !== id ||
      row.data.clinicId !== cid ||
      nativeWebhookKey(row.data.eventKey) !== id
    )
      throw operationDataInvalid();
    return row.data;
  }
  async failures(actor: FirebaseActor, cid: string, raw: unknown) {
    const parsed = operationalFailureQuerySchema.safeParse(raw);
    if (!parsed.success)
      throw new BackendError(
        400,
        'INVALID_OPERATIONAL_QUERY',
        'Operational filters are invalid.',
      );
    const limit = parsed.data.limit;
    await this.access.clinic(this.db, actor, cid, ['DASHBOARD_READ']);
    const [messages, reminders, webhooks] = await Promise.all([
      conditionalTransaction(this.db, async (tx) => {
        await this.access.clinic(tx, actor, cid, ['DASHBOARD_READ']);
        return new FailureReader(this.db, tx, cid).messages(limit);
      }),
      conditionalTransaction(this.db, async (tx) => {
        await this.access.clinic(tx, actor, cid, ['DASHBOARD_READ']);
        return new FailureReader(this.db, tx, cid).reminders(limit);
      }),
      this.webhooks(actor, cid, limit),
    ]);
    await this.access.clinic(this.db, actor, cid, ['DASHBOARD_READ']);
    return operationalFailuresSchema.parse({ messages, reminders, webhooks });
  }
  private async webhooks(actor: FirebaseActor, cid: string, limit: number) {
    const page = await this.db
      .collection('whatsappWebhookEvents')
      .where('clinicId', '==', cid)
      .where('processingStatus', '==', 'FAILED')
      .orderBy('createdAt', 'desc')
      .orderBy(FieldPath.documentId(), 'desc')
      .limit(limit)
      .get();
    if (page.empty) return [];
    return conditionalTransaction(this.db, async (tx) => {
      await this.access.clinic(tx, actor, cid, ['DASHBOARD_READ']);
      const snapshots = await tx.getAll(...page.docs.map((doc) => doc.ref));
      const rows = snapshots.flatMap((doc) => {
        if (!doc.exists) return [];
        const row = this.webhook(doc.id, cid, doc.data());
        return row.processingStatus === 'FAILED' ? [row] : [];
      });
      const refs = rows.map((row) =>
        this.reference(cid, webhookOperationId(cid, row.id)),
      );
      const claims = refs.length ? await tx.getAll(...refs) : [];
      const writes: (() => void)[] = [];
      for (const [index, row] of rows.entries()) {
        const ref = refs[index],
          existing = claims[index];
        if (!ref || !existing) throw operationDataInvalid();
        const expected = {
          id: ref.id,
          clinicId: cid,
          connectionId: row.connectionId,
          webhookId: row.id,
        };
        if (existing.exists) {
          const claim = webhookOperationReferenceSchema.safeParse(
            existing.data(),
          );
          if (
            !claim.success ||
            claim.data.id !== expected.id ||
            claim.data.clinicId !== expected.clinicId ||
            claim.data.connectionId !== expected.connectionId ||
            claim.data.webhookId !== expected.webhookId
          )
            throw operationDataInvalid();
        } else
          writes.push(() => {
            tx.create(ref, expected);
          });
      }
      for (const write of writes) write();
      return rows.map((row) => ({
        id: webhookOperationId(cid, row.id),
        code: row.failureCode,
        receivedAt: row.createdAt,
        retryCount: row.attempts,
      }));
    });
  }
  async replayWebhook(
    actor: FirebaseActor,
    cid: string,
    rawId: string,
    raw: unknown = {},
  ) {
    const id = z.uuid().safeParse(rawId);
    if (!id.success || !z.strictObject({}).safeParse(raw ?? {}).success)
      throw new BackendError(
        400,
        'INVALID_OPERATIONAL_INPUT',
        'Operational recovery input is invalid.',
      );
    const publicId = id.data.toLowerCase();
    const sourceId = await conditionalTransaction(this.db, async (tx) => {
      await this.access.clinic(tx, actor, cid, ['WHATSAPP_MANAGE']);
      const claimDoc = await tx.get(this.reference(cid, publicId));
      if (!claimDoc.exists) throw operationMissing();
      const claim = webhookOperationReferenceSchema.safeParse(claimDoc.data());
      if (
        !claim.success ||
        claim.data.id !== publicId ||
        claim.data.clinicId !== cid ||
        webhookOperationId(cid, claim.data.webhookId) !== publicId
      )
        throw operationDataInvalid();
      const doc = await tx.get(
        this.db.doc('whatsappWebhookEvents/' + claim.data.webhookId),
      );
      if (!doc.exists) throw operationMissing();
      const row = this.webhook(doc.id, cid, doc.data());
      if (row.connectionId !== claim.data.connectionId)
        throw operationDataInvalid();
      return row.id;
    });
    try {
      await this.processor.retry(actor, cid, sourceId, {}, publicId);
    } catch (error) {
      if (
        error instanceof BackendError &&
        error.code === 'WEBHOOK_RETRY_NOT_AVAILABLE'
      )
        throw operationNotReplayable();
      if (
        error instanceof BackendError &&
        error.code === 'WEBHOOK_EVENT_NOT_FOUND'
      )
        throw operationMissing();
      throw error;
    }
    return operationalReplayResultSchema.parse({
      id: publicId,
      status: 'QUEUED',
    });
  }
}
