import { randomUUID } from 'node:crypto';
import { FieldPath, type Firestore } from 'firebase-admin/firestore';
import { conditionalTransaction } from '@clinic/firestore';
import { parseStoredProviderEvent } from '@clinic/whatsapp';
import { deliveryRouteSchema, deliveryRouteKey } from './delivery-identity.js';
import { webhookMetadataSchema } from './webhook-records.js';
import {
  nativeMessageSchema,
  processingLaneSchema,
  scopedMessageKey,
} from './message-records.js';
import { nativeWebhookKey } from './webhook.service.js';

/** Rebind only unprojected provisional receipts using a confirmed private owner. */
export class FirebaseDeliveryRoutingRecovery {
  constructor(
    private readonly db: Firestore,
    private readonly now = () => new Date(),
  ) {}

  async run(key: string) {
    if (!/^[a-f0-9]{64}$/.test(key)) return;
    const ref = this.db.doc('whatsappDeliveryRoutes/' + key);
    const lease = await conditionalTransaction(this.db, async (tx) => {
      const doc = await tx.get(ref);
      if (!doc.exists) return null;
      const route = deliveryRouteSchema.parse(doc.data());
      if (
        route.conflicted ||
        !route.recoveryPending ||
        route.nextRecoveryAt > this.now().toISOString() ||
        (route.recoveryLeaseUntil !== null &&
          route.recoveryLeaseUntil > this.now().toISOString())
      )
        return null;
      const id = randomUUID(),
        until = new Date(this.now().getTime() + 120000).toISOString();
      tx.update(ref, {
        recoveryLeaseId: id,
        recoveryLeaseUntil: until,
        nextRecoveryAt: until,
      });
      return id;
    });
    if (!lease) return;
    // Candidate discovery only. Every repair re-reads and fences its receipt and
    // the immutable owner. New receipt writers fence this same owner document,
    // so a missing-owner snapshot cannot commit after ownership is established.
    const candidates = await this.db
      .collection('whatsappWebhookEvents')
      .where('deliveryRouteKey', '==', key)
      .where('routingVerified', '==', false)
      .orderBy(FieldPath.documentId())
      .limit(25)
      .get();
    let deferred = false;
    for (const candidate of candidates.docs)
      deferred = (await this.repair(key, lease, candidate.id)) || deferred;
    await conditionalTransaction(this.db, async (tx) => {
      const doc = await tx.get(ref);
      if (!doc.exists) return;
      const route = deliveryRouteSchema.parse(doc.data());
      if (
        route.conflicted ||
        route.recoveryLeaseId !== lease ||
        route.recoveryLeaseUntil === null ||
        route.recoveryLeaseUntil <= this.now().toISOString()
      )
        return;
      const pending = deferred || candidates.size === 25;
      tx.update(ref, {
        recoveryPending: pending,
        recoveryLeaseId: null,
        recoveryLeaseUntil: null,
        recoveryRevision: pending ? randomUUID() : route.recoveryRevision,
        nextRecoveryAt: new Date(
          this.now().getTime() + (deferred ? 60000 : 0),
        ).toISOString(),
      });
    });
  }

  private async repair(key: string, lease: string, id: string) {
    return conditionalTransaction(this.db, async (tx) => {
      const ownerRef = this.db.doc('whatsappDeliveryRoutes/' + key);
      const owner = await tx.get(ownerRef);
      if (!owner.exists) return false;
      const route = deliveryRouteSchema.parse(owner.data());
      if (
        route.conflicted ||
        route.recoveryLeaseId !== lease ||
        route.recoveryLeaseUntil === null ||
        route.recoveryLeaseUntil <= this.now().toISOString()
      )
        return true;
      const ref = this.db.doc('whatsappWebhookEvents/' + id),
        doc = await tx.get(ref);
      if (!doc.exists) return false;
      const record = webhookMetadataSchema.parse(doc.data());
      if (record.routingVerified || record.deliveryRouteKey !== key)
        return false;
      if (
        record.processingStatus === 'PROCESSING' &&
        record.leaseUntil !== null &&
        record.leaseUntil > this.now().toISOString()
      )
        return true;
      const at = this.now().toISOString();
      const quarantine = (code: string) => {
        tx.update(ref, {
          deliveryRouteKey: null,
          failureCode: code,
          workPending: false,
          terminalFailure: true,
          ...(record.processingStatus === 'PROCESSED' ||
          record.processingStatus === 'SUPPRESSED'
            ? {}
            : { processingStatus: 'FAILED' }),
          updatedAt: at,
        });
        return false;
      };
      if (
        record.messageId !== null ||
        record.conversationId !== null ||
        ['PROCESSED', 'SUPPRESSED'].includes(record.processingStatus)
      )
        return quarantine('DELIVERY_ROUTING_REVIEW_REQUIRED');
      if (
        record.payloadJson === null ||
        record.id !== id ||
        record.id !== nativeWebhookKey(record.eventKey)
      )
        return quarantine('WEBHOOK_EVENT_IDENTITY_MISMATCH');
      const event = parseStoredProviderEvent(record.payloadJson);
      if (
        event.type !== 'MESSAGE_STATUS' ||
        event.providerEventId !== record.eventKey ||
        route.providerAppId !== record.appId ||
        route.phoneNumberId !== record.phoneNumberId ||
        event.phoneNumberId !== route.phoneNumberId ||
        event.providerMessageId !== route.providerMessageId ||
        event.recipientE164 !== route.peerE164 ||
        (event.clientCorrelationId !== undefined &&
          event.clientCorrelationId !== route.messageId) ||
        deliveryRouteKey(
          route.providerAppId,
          route.phoneNumberId,
          route.providerMessageId,
        ) !== key
      )
        return quarantine('WEBHOOK_MESSAGE_IDENTITY_MISMATCH');
      const messageDoc = await tx.get(
        this.db.doc(`clinics/${route.clinicId}/messages/${route.messageId}`),
      );
      const message = nativeMessageSchema.safeParse(messageDoc.data());
      if (
        !message.success ||
        message.data.id !== route.messageId ||
        message.data.clinicId !== route.clinicId ||
        message.data.conversationId !== route.conversationId ||
        message.data.connectionId !== route.connectionId ||
        message.data.phoneNumberId !== route.phoneNumberId ||
        message.data.providerAppId !== route.providerAppId ||
        message.data.peerE164 !== route.peerE164 ||
        message.data.direction !== 'OUTBOUND' ||
        ['NOT_STARTED', 'REJECTED'].includes(message.data.outboundSendState) ||
        (message.data.providerMessageId !== null &&
          message.data.providerMessageId !== route.providerMessageId) ||
        record.attempts > Number.MAX_SAFE_INTEGER - 5
      )
        return quarantine('DELIVERY_ROUTING_REVIEW_REQUIRED');
      const oldLaneRef = record.processingLane
        ? this.db.doc('whatsappProcessingLanes/' + record.processingLane)
        : null;
      const oldLaneDoc = oldLaneRef ? await tx.get(oldLaneRef) : null;
      const oldLane = oldLaneDoc?.exists
        ? processingLaneSchema.parse(oldLaneDoc.data())
        : null;
      if (
        oldLane?.ownerEventId === id &&
        oldLane.leaseUntil !== null &&
        oldLane.leaseUntil > at
      )
        return true;
      tx.update(ref, {
        clinicId: route.clinicId,
        connectionId: route.connectionId,
        connectionRevision: route.connectionRevision,
        routingVerified: true,
        processingLane: scopedMessageKey(
          route.clinicId,
          route.phoneNumberId,
          route.peerE164,
        ),
        processingStatus: 'RECEIVED',
        suppressionReason: null,
        workPending: true,
        failureCode: null,
        terminalFailure: false,
        leaseId: null,
        leaseUntil: null,
        processedAt: null,
        retryBudget: Math.max(record.retryBudget, record.attempts + 5),
        nextAttemptAt: at,
        updatedAt: at,
      });
      if (
        oldLaneRef &&
        oldLane?.ownerEventId === id &&
        oldLane.leaseId === record.leaseId
      )
        tx.update(oldLaneRef, {
          ownerEventId: null,
          leaseId: null,
          leaseUntil: null,
        });
      tx.create(
        this.db.doc(`clinics/${route.clinicId}/auditLogs/${randomUUID()}`),
        {
          clinicId: route.clinicId,
          actorType: 'SYSTEM',
          actorUserId: null,
          action: 'WHATSAPP_DELIVERY_OWNER_RESOLVED',
          entityType: 'WHATSAPP_WEBHOOK',
          entityId: id,
          before: { routingVerified: false },
          after: {
            messageId: route.messageId,
            connectionId: route.connectionId,
          },
          createdAt: at,
        },
      );
      return false;
    });
  }

  async drain() {
    const due = await this.db
      .collection('whatsappDeliveryRoutes')
      .where('recoveryPending', '==', true)
      .where('nextRecoveryAt', '<=', this.now().toISOString())
      .orderBy('nextRecoveryAt')
      .limit(25)
      .get();
    for (const row of due.docs) await this.run(row.id);
  }
}
