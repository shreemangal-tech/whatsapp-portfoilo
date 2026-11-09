import { randomUUID } from 'node:crypto';
import {
  FieldPath,
  type Firestore,
  type QueryDocumentSnapshot,
} from 'firebase-admin/firestore';
import { conditionalTransaction } from '@clinic/firestore';
import { payloadRetentionResultSchema } from '@clinic/contracts';
import { parseStoredProviderEvent } from '@clinic/whatsapp';
import { z } from 'zod';
import { BackendError } from '../errors.js';
import type {
  FirebaseAccessService,
  FirebaseActor,
} from '../identity/access.service.js';
import { AuthRateLimiter } from '../identity/auth-rate-limiter.js';
import { nativeMessageSchema } from '../whatsapp/message-records.js';
import { webhookMetadataSchema } from '../whatsapp/webhook-records.js';
import { nativeWebhookKey } from '../whatsapp/webhook.service.js';
import { operationDataInvalid } from './operational-records.js';

const DAY = 86_400_000;
const deliveryFactSchema = z.object({
  id: z.string(),
  clinicId: z.uuid(),
  conversationId: z.uuid(),
  messageId: z.uuid(),
  providerMessageId: z.string(),
  providerStatus: z.string().optional(),
});
export function payloadRetentionDays(raw: string | undefined) {
  const value = Number(raw ?? '30');
  if (!Number.isInteger(value) || value < 1 || value > 365)
    throw new Error('PAYLOAD_RETENTION_DAYS_INVALID');
  return value;
}
export class FirebasePayloadRetention {
  readonly days: number;
  constructor(
    readonly db: Firestore,
    readonly access: FirebaseAccessService,
    days = 30,
    readonly now = () => new Date(),
  ) {
    this.days = payloadRetentionDays(String(days));
  }
  async run(actor: FirebaseActor, cid: string, raw: unknown = {}) {
    if (!z.strictObject({}).safeParse(raw ?? {}).success)
      throw new BackendError(
        400,
        'INVALID_OPERATIONAL_INPUT',
        'Operational recovery input is invalid.',
      );
    await this.access.clinic(this.db, actor, cid, ['WHATSAPP_MANAGE']);
    await new AuthRateLimiter(this.db, () => this.now().getTime()).consume(
      'payload-retention',
      actor.uid,
    );
    const cutoff = new Date(
      this.now().getTime() - this.days * DAY,
    ).toISOString();
    const result = { messagePayloadsRedacted: 0, webhookPayloadsRedacted: 0 };
    for (const kind of ['messages', 'webhooks'] as const) {
      const base =
        kind === 'messages'
          ? this.db
              .collection(`clinics/${cid}/messages`)
              .where('updatedAt', '<', cutoff)
              .orderBy('updatedAt')
              .orderBy(FieldPath.documentId())
              .limit(75)
          : this.db
              .collection('whatsappWebhookEvents')
              .where('clinicId', '==', cid)
              .where('createdAt', '<', cutoff)
              .orderBy('createdAt')
              .orderBy(FieldPath.documentId())
              .limit(75);
      let query = base;
      for (;;) {
        await this.access.clinic(this.db, actor, cid, ['WHATSAPP_MANAGE']);
        const page = await query.get();
        if (page.empty) break;
        const count = await this.redact(actor, cid, kind, page.docs, cutoff);
        if (kind === 'messages') result.messagePayloadsRedacted += count;
        else result.webhookPayloadsRedacted += count;
        const last = page.docs.at(-1);
        if (page.size < 75 || !last) break;
        query = base.startAfter(last);
      }
    }
    await this.access.clinic(this.db, actor, cid, ['WHATSAPP_MANAGE']);
    return payloadRetentionResultSchema.parse(result);
  }
  private async redact(
    actor: FirebaseActor,
    cid: string,
    kind: 'messages' | 'webhooks',
    docs: QueryDocumentSnapshot[],
    cutoff: string,
  ) {
    return conditionalTransaction(this.db, async (tx) => {
      await this.access.clinic(tx, actor, cid, ['WHATSAPP_MANAGE']);
      const rows = await tx.getAll(...docs.map((doc) => doc.ref));
      const writes: (() => void)[] = [];
      let count = 0;
      const at = this.now().toISOString();
      for (const doc of rows) {
        if (!doc.exists) continue;
        if (kind === 'messages') {
          const parsed = nativeMessageSchema.safeParse(doc.data());
          if (!parsed.success) throw operationDataInvalid();
          const row = parsed.data;
          if (row.id !== doc.id || row.clinicId !== cid)
            throw operationDataInvalid();
          if (row.updatedAt >= cutoff || row.providerPayloadJson === null)
            continue;
          writes.push(() => {
            tx.update(doc.ref, {
              providerPayloadJson: null,
              payloadRedactedAt: at,
            });
          });
          count++;
        } else {
          const parsed = webhookMetadataSchema.safeParse(doc.data());
          if (!parsed.success) throw operationDataInvalid();
          const row = parsed.data;
          if (
            row.id !== doc.id ||
            row.clinicId !== cid ||
            nativeWebhookKey(row.eventKey) !== row.id
          )
            throw operationDataInvalid();
          if (
            row.createdAt >= cutoff ||
            row.payloadJson === null ||
            !['PROCESSED', 'SUPPRESSED'].includes(row.processingStatus) ||
            row.workPending ||
            row.leaseId !== null ||
            row.leaseUntil !== null ||
            !row.routingVerified
          )
            continue;
          const event = parseStoredProviderEvent(row.payloadJson);
          if (event.type === 'MESSAGE_STATUS') {
            if (
              !row.messageId ||
              !row.conversationId ||
              event.phoneNumberId !== row.phoneNumberId
            )
              throw operationDataInvalid();
            const factRef = this.db.doc('whatsappDeliveryEvents/' + row.id);
            const fact = deliveryFactSchema.safeParse(
              (await tx.get(factRef)).data(),
            );
            if (
              !fact.success ||
              fact.data.id !== row.id ||
              fact.data.clinicId !== cid ||
              fact.data.messageId !== row.messageId ||
              fact.data.conversationId !== row.conversationId ||
              fact.data.providerMessageId !== event.providerMessageId ||
              (fact.data.providerStatus !== undefined &&
                fact.data.providerStatus !== event.status)
            )
              throw operationDataInvalid();
            writes.push(() => {
              tx.update(factRef, { providerStatus: event.status });
            });
          }
          writes.push(() => {
            tx.update(doc.ref, { payloadJson: null, payloadRedactedAt: at });
          });
          count++;
        }
      }
      for (const write of writes) write();
      if (count) {
        tx.update(this.db.doc('clinics/' + cid), {
          _retentionFence: randomUUID(),
        });
        tx.create(this.db.doc(`clinics/${cid}/auditLogs/${randomUUID()}`), {
          clinicId: cid,
          actorType: 'USER',
          actorUserId: actor.user.id,
          action: 'PROVIDER_PAYLOADS_REDACTED',
          entityType: 'CLINIC',
          entityId: cid,
          after: { kind, count, cutoff },
          createdAt: at,
        });
      }
      return count;
    });
  }
}
