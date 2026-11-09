import { randomUUID } from 'node:crypto';
import { stageReadReceipt } from './read-receipt-records.js';
import { FieldValue } from 'firebase-admin/firestore';
import { outboundJobSchema } from './outbound-records.js';
import {
  prepareDeliveryRoute,
  deliveryIdentitySchema,
  deliveryIdentityFromJob,
  deliveryRouteKey,
  deliveryRouteSchema,
} from './delivery-identity.js';
import type { Firestore } from 'firebase-admin/firestore';
import type { ConditionalTransaction } from '@clinic/firestore';
import { entitlementDenial } from '@clinic/contracts';
import {
  inboundInboxText,
  inboundMessageType,
  nextDeliveryStatus,
  whatsappConnectionReadiness,
  type ProviderEvent,
} from '@clinic/whatsapp';
import { z } from 'zod';
import type { FirebaseEntitlementService } from '../billing/entitlement.service.js';
import type { FirebaseWhatsAppConnectionService } from './connection.service.js';
import type { NativeWebhookRecord } from './webhook-records.js';
import { inboundIdentity } from './inbound-identity.js';
import {
  automationJobSchema,
  messageProviderClaimSchema,
  nativeConversationSchema,
  nativeMessageSchema,
  scopedMessageKey,
  MessageProjectionError,
  messageDataInvalid,
  type NativeMessage,
} from './message-records.js';
import {
  whatsAppClaimSchema,
  whatsAppLookupKey,
} from './connection-records.js';

export interface ProjectionPlan {
  conversationId: string | null;
  messageId: string | null;
  automationDisposition: 'NOT_APPLICABLE' | 'PENDING' | 'SUPPRESSED';
  automationBlockedReason: string | null;
  suppressionReason: NativeWebhookRecord['suppressionReason'];
  apply: () => void;
}
const noop = () => undefined;
const max = (a: string | null, b: string) => (a === null || a < b ? b : a);
const newest = (
  at: string | null,
  id: string | null,
  nextAt: string,
  nextId: string,
) =>
  at === null || at < nextAt || (at === nextAt && (id === null || id < nextId));

export class FirebaseMessageProjectionService {
  constructor(
    private readonly db: Firestore,
    private readonly connections: FirebaseWhatsAppConnectionService,
    private readonly entitlements: FirebaseEntitlementService,
    private readonly appId: string | null,
    private readonly now = () => new Date(),
  ) {}
  async prepare(
    tx: ConditionalTransaction,
    record: NativeWebhookRecord,
    event: ProviderEvent,
  ): Promise<ProjectionPlan> {
    const clinicDoc = await tx.get(this.db.doc('clinics/' + record.clinicId));
    if (!clinicDoc.exists) {
      if (event.type === 'MESSAGE_STATUS' && !record.routingVerified)
        throw new MessageProjectionError('OUTBOUND_MESSAGE_NOT_FOUND', true);
      return this.suppressed('CLINIC_INACTIVE');
    }
    const clinic = z
      .object({
        id: z.uuid(),
        status: z.string(),
        deletedAt: z.iso.datetime().nullable(),
        purgeJobId: z.uuid().optional(),
      })
      .parse(clinicDoc.data());
    if (clinic.id !== record.clinicId) throw messageDataInvalid();
    if (clinic.purgeJobId) return this.suppressed('CLINIC_INACTIVE');
    if (event.type === 'MESSAGE_STATUS') return this.status(tx, record, event);
    if (clinic.status !== 'ACTIVE' || clinic.deletedAt !== null)
      return this.suppressed('CLINIC_INACTIVE');
    if (this.appId === null)
      throw new MessageProjectionError(
        'WEBHOOK_PROCESSOR_NOT_CONFIGURED',
        true,
      );
    if (record.appId !== this.appId) return this.suppressed('APP_CHANGED');
    const row = await this.connections.load(tx, record.clinicId);
    if (
      row?.id !== record.connectionId ||
      row.phoneNumberId !== event.phoneNumberId
    )
      return this.suppressed('CONNECTION_CHANGED');
    if (row.connectionStatus === 'DISABLED')
      return this.suppressed('CONNECTION_DISABLED');
    if (row.providerAppId !== null && row.providerAppId !== this.appId)
      return this.suppressed('APP_CHANGED');
    const claim = whatsAppClaimSchema.safeParse(
      (
        await tx.get(
          this.db.doc(
            'whatsappPhoneClaims/' + whatsAppLookupKey(event.phoneNumberId),
          ),
        )
      ).data(),
    );
    if (
      !claim.success ||
      claim.data.clinicId !== record.clinicId ||
      claim.data.connectionId !== row.id ||
      claim.data.kind !== 'phone' ||
      claim.data.digest !== whatsAppLookupKey(event.phoneNumberId)
    )
      return this.suppressed('CONNECTION_CHANGED');
    await this.connections.verifyClaims(tx, record.clinicId, row);
    const messageClaim = this.messageClaim(
        record.clinicId,
        event.providerEventId,
      ),
      existing = await tx.get(messageClaim);
    if (existing.exists) {
      const ref = messageProviderClaimSchema.parse(existing.data());
      const message = await this.message(tx, record.clinicId, ref.messageId);
      if (
        !message ||
        ref.clinicId !== record.clinicId ||
        ref.conversationId !== message.conversationId ||
        ref.connectionId !== record.connectionId ||
        ref.phoneNumberId !== event.phoneNumberId ||
        ref.direction !== 'INBOUND' ||
        message.direction !== 'INBOUND' ||
        message.providerMessageId !== event.providerEventId ||
        message.peerE164 !== event.fromE164 ||
        message.connectionId !== record.connectionId ||
        message.providerAppId !== record.appId
      )
        throw messageDataInvalid();
      const conversation = nativeConversationSchema.parse(
        (
          await tx.get(
            this.db.doc(
              `clinics/${record.clinicId}/conversations/${message.conversationId}`,
            ),
          )
        ).data(),
      );
      if (
        conversation.id !== message.conversationId ||
        conversation.clinicId !== record.clinicId ||
        conversation.whatsappPhoneNumberId !== event.phoneNumberId
      )
        throw messageDataInvalid();
      return {
        ...this.suppressed(null),
        messageId: message.id,
        conversationId: message.conversationId,
      };
    }
    const eventTime = this.time(record, event.occurredAt),
      now = this.now().toISOString();
    const identity = await inboundIdentity(
      this.db,
      tx,
      record.clinicId,
      event.phoneNumberId,
      event.fromE164,
      eventTime,
      now,
    );
    if (!identity.conversation)
      return { ...this.suppressed('PATIENT_DELETED'), apply: identity.apply };
    const before = identity.conversation;
    const plan = await this.entitlements.get(tx, record.clinicId);
    const late =
      before.lastInboundAt !== null && eventTime < before.lastInboundAt;
    const blocked =
      before.mode === 'HUMAN'
        ? 'HUMAN_MODE'
        : late
          ? 'LATE_INBOUND'
          : identity.patient.status !== 'ACTIVE'
            ? 'PATIENT_INACTIVE'
            : (entitlementDenial(
                plan,
                ['whatsapp', 'automation'],
                this.now().getTime(),
              )?.code ??
              (whatsappConnectionReadiness(row).length ||
              row.providerReviewRequired ||
              row.operationId ||
              row.signupSessionId ||
              row.providerAppId !== record.appId ||
              row.callbackAppId !== record.appId
                ? 'CONNECTION_NOT_READY'
                : null));
    const id = randomUUID(),
      revision = randomUUID();
    const conversation = nativeConversationSchema.parse({
      ...before,
      revision,
      updatedAt: now,
      lastInboundAt: max(before.lastInboundAt, eventTime),
      lastMessageAt: max(before.lastMessageAt, eventTime),
      unreadCount: before.unreadCount + 1,
      ...(newest(
        before.lastMessageCreatedAt,
        before.lastMessageId,
        eventTime,
        id,
      )
        ? { lastMessageCreatedAt: eventTime, lastMessageId: id }
        : {}),
    });
    const message = nativeMessageSchema.parse({
      id,
      clinicId: record.clinicId,
      connectionId: record.connectionId,
      providerAppId: record.appId,
      conversationId: conversation.id,
      phoneNumberId: event.phoneNumberId,
      peerE164: event.fromE164,
      providerMessageId: event.providerEventId,
      direction: 'INBOUND',
      senderType: 'PATIENT',
      messageType: inboundMessageType(event.content),
      textBody: inboundInboxText(event.content),
      structuredPayload: event.content,
      providerPayloadJson: event,
      failureCode: null,
      failureMessage: null,
      sentByUserId: null,
      status: 'RECEIVED',
      outboundSendState: 'NOT_STARTED',
      outboundSendAttempts: 0,
      outboundSendStartedAt: null,
      createdAt: eventTime,
      updatedAt: now,
    });
    const jobRef = this.db.doc('whatsappAutomationJobs/' + record.id),
      job = await tx.get(jobRef);
    if (job.exists) throw messageDataInvalid();
    const automation = automationJobSchema.parse({
      id: record.id,
      clinicId: record.clinicId,
      connectionId: record.connectionId,
      conversationId: conversation.id,
      messageId: message.id,
      observedConversationRevision: revision,
      automationEpoch: conversation.automationEpoch,
      status: 'PENDING',
      workPending: true,
      nextAttemptAt: now,
      createdAt: now,
      updatedAt: now,
    });
    return {
      conversationId: conversation.id,
      messageId: message.id,
      automationDisposition: blocked === null ? 'PENDING' : 'SUPPRESSED',
      automationBlockedReason: blocked,
      suppressionReason: null,
      apply: () => {
        identity.apply();
        tx.set(
          this.db.doc(
            `clinics/${record.clinicId}/conversations/${conversation.id}`,
          ),
          conversation,
        );
        tx.create(
          this.db.doc(`clinics/${record.clinicId}/messages/${message.id}`),
          message,
        );
        tx.create(messageClaim, {
          clinicId: record.clinicId,
          messageId: message.id,
          conversationId: conversation.id,
          connectionId: record.connectionId,
          phoneNumberId: event.phoneNumberId,
          direction: 'INBOUND',
        });
        stageReadReceipt(tx, this.db, record, message, now);
        if (blocked === null)
          tx.create(jobRef, {
            ...automation,
            queueVersion: 1,
            queuedAt: FieldValue.serverTimestamp(),
          });
        this.live(
          tx,
          record,
          conversation.id,
          message.id,
          'CONVERSATION_UPDATED',
          now,
        );
      },
    };
  }
  private async status(
    tx: ConditionalTransaction,
    record: NativeWebhookRecord,
    event: Extract<ProviderEvent, { type: 'MESSAGE_STATUS' }>,
  ): Promise<ProjectionPlan> {
    const ownerDoc = await tx.get(
      this.db.doc(
        'whatsappDeliveryRoutes/' +
          deliveryRouteKey(
            record.appId,
            event.phoneNumberId,
            event.providerMessageId,
          ),
      ),
    );
    const owner = ownerDoc.exists
      ? deliveryRouteSchema.parse(ownerDoc.data())
      : null;
    if (owner) {
      if (owner.conflicted)
        throw new MessageProjectionError('WEBHOOK_MESSAGE_ID_CONFLICT');
      if (
        owner.clinicId !== record.clinicId ||
        owner.connectionId !== record.connectionId
      )
        throw new MessageProjectionError(
          'WEBHOOK_DELIVERY_OWNER_CHANGED',
          true,
        );
      if (
        owner.providerAppId !== record.appId ||
        owner.phoneNumberId !== event.phoneNumberId ||
        owner.peerE164 !== event.recipientE164 ||
        owner.providerMessageId !== event.providerMessageId ||
        (event.clientCorrelationId !== undefined &&
          event.clientCorrelationId !== owner.messageId)
      )
        throw new MessageProjectionError('WEBHOOK_MESSAGE_IDENTITY_MISMATCH');
    }
    const claimRef = this.messageClaim(
        record.clinicId,
        event.providerMessageId,
      ),
      claim = await tx.get(claimRef);
    let message: NativeMessage | null = null;
    if (claim.exists) {
      const value = messageProviderClaimSchema.parse(claim.data());
      if (value.clinicId !== record.clinicId || value.direction !== 'OUTBOUND')
        throw new MessageProjectionError('MESSAGE_DIRECTION_INVALID');
      message = await this.message(tx, record.clinicId, value.messageId);
      if (
        (owner !== null && owner.messageId !== value.messageId) ||
        message?.providerMessageId !== event.providerMessageId ||
        value.conversationId !== message.conversationId ||
        value.connectionId !== message.connectionId ||
        value.phoneNumberId !== message.phoneNumberId
      )
        throw messageDataInvalid();
    } else if (event.clientCorrelationId)
      message = await this.message(
        tx,
        record.clinicId,
        event.clientCorrelationId,
      );
    else if (owner)
      message = await this.message(tx, record.clinicId, owner.messageId);
    if (message === null) {
      for (const [kind, key] of [
        ['provider', event.providerMessageId],
        ...(event.clientCorrelationId
          ? [['message', event.clientCorrelationId]]
          : []),
      ]) {
        if (!key) continue;
        const purge = await tx.get(
          this.db.doc(
            `clinics/${record.clinicId}/purgedMessages/${scopedMessageKey(kind ?? '', key)}`,
          ),
        );
        if (purge.exists) {
          const value = z
            .object({
              clinicId: z.uuid(),
              messageId: z.uuid(),
              providerMessageId: z.string().nullable(),
            })
            .parse(purge.data());
          if (
            value.clinicId !== record.clinicId ||
            (kind === 'provider'
              ? value.providerMessageId !== event.providerMessageId
              : value.messageId !== event.clientCorrelationId)
          )
            throw messageDataInvalid();
          return this.suppressed('MESSAGE_PURGED');
        }
      }
      throw new MessageProjectionError('OUTBOUND_MESSAGE_NOT_FOUND', true);
    }
    if (message.direction !== 'OUTBOUND')
      throw new MessageProjectionError('MESSAGE_DIRECTION_INVALID');
    if (
      message.connectionId !== record.connectionId ||
      message.phoneNumberId !== event.phoneNumberId ||
      message.providerAppId !== record.appId ||
      message.peerE164 !== event.recipientE164
    )
      throw new MessageProjectionError('WEBHOOK_MESSAGE_IDENTITY_MISMATCH');
    if (
      (message.providerMessageId !== null &&
        message.providerMessageId !== event.providerMessageId) ||
      (message.providerMessageId === null &&
        ['NOT_STARTED', 'REJECTED'].includes(message.outboundSendState))
    )
      throw new MessageProjectionError('WEBHOOK_MESSAGE_ID_CONFLICT');
    const conversationRef = this.db.doc(
      `clinics/${record.clinicId}/conversations/${message.conversationId}`,
    );
    const conversation = nativeConversationSchema.parse(
      (await tx.get(conversationRef)).data(),
    );
    if (
      conversation.id !== message.conversationId ||
      conversation.clinicId !== record.clinicId ||
      conversation.whatsappPhoneNumberId !== event.phoneNumberId
    )
      throw messageDataInvalid();
    const status = nextDeliveryStatus(message.status, event.status),
      now = this.now().toISOString(),
      eventTime = this.time(record, event.occurredAt);
    const firstAck =
      message.outboundSendState !== 'ACKNOWLEDGED' &&
      message.providerMessageId === null;
    const deliveryRef = this.db.doc('whatsappDeliveryEvents/' + record.id);
    if ((await tx.get(deliveryRef)).exists) throw messageDataInvalid();
    const after = nativeMessageSchema.parse({
      ...message,
      providerMessageId: event.providerMessageId,
      outboundSendState: 'ACKNOWLEDGED',
      status,
      updatedAt: now,
      failureCode:
        status === 'FAILED'
          ? (event.failure?.code ??
            message.failureCode ??
            'PROVIDER_DELIVERY_FAILED')
          : null,
      failureMessage: null,
    });
    const row = await this.connections.load(tx, record.clinicId);
    const outboundRef = message.outboundJobId
      ? this.db.doc('whatsappOutboundJobs/' + message.outboundJobId)
      : null;
    let deliveryIdentity = deliveryIdentitySchema.parse({
      ...message,
      messageId: message.id,
      connectionRevision: record.connectionRevision,
    });
    if (outboundRef) {
      const job = outboundJobSchema.parse((await tx.get(outboundRef)).data());
      if (
        job.id !== message.id ||
        job.clinicId !== message.clinicId ||
        job.conversationId !== message.conversationId ||
        job.connectionId !== message.connectionId ||
        job.phoneNumberId !== message.phoneNumberId ||
        job.providerAppId !== message.providerAppId ||
        job.peerE164 !== message.peerE164 ||
        (job.providerMessageId !== null &&
          job.providerMessageId !== event.providerMessageId)
      )
        throw messageDataInvalid();
      deliveryIdentity = deliveryIdentityFromJob(job);
    }
    const route = await prepareDeliveryRoute(
      this.db,
      tx,
      deliveryIdentity,
      event.providerMessageId,
      now,
    );
    if (route.conflict) throw messageDataInvalid();
    return {
      conversationId: message.conversationId,
      messageId: message.id,
      automationDisposition: 'NOT_APPLICABLE',
      automationBlockedReason: null,
      suppressionReason: null,
      apply: () => {
        route.apply();
        if (outboundRef)
          tx.update(outboundRef, {
            status: 'SUCCEEDED',
            workPending: false,
            providerMessageId: event.providerMessageId,
            confirmedAt: eventTime,
            leaseId: null,
            leaseUntil: null,
            failureCode: null,
            updatedAt: now,
          });
        tx.set(
          this.db.doc(`clinics/${record.clinicId}/messages/${after.id}`),
          after,
        );
        if (!claim.exists)
          tx.create(claimRef, {
            clinicId: record.clinicId,
            messageId: after.id,
            conversationId: after.conversationId,
            connectionId: after.connectionId,
            phoneNumberId: after.phoneNumberId,
            direction: 'OUTBOUND',
          });
        if (firstAck)
          tx.update(conversationRef, {
            lastOutboundAt: max(conversation.lastOutboundAt, eventTime),
            lastMessageAt: max(conversation.lastMessageAt, eventTime),
            ...(newest(
              conversation.lastMessageCreatedAt,
              conversation.lastMessageId,
              after.createdAt,
              after.id,
            )
              ? {
                  lastMessageCreatedAt: after.createdAt,
                  lastMessageId: after.id,
                }
              : {}),
            updatedAt: now,
            revision: randomUUID(),
          });
        if (
          status !== 'FAILED' &&
          row?.id === record.connectionId &&
          row.phoneNumberId === event.phoneNumberId &&
          row.providerAppId === record.appId
        )
          tx.update(this.connections.ref(record.clinicId), {
            lastSuccessfulOutboundAt: max(
              row.lastSuccessfulOutboundAt,
              eventTime,
            ),
          });
        tx.update(this.db.doc('clinics/' + record.clinicId), {
          _conversationFence: randomUUID(),
        });
        tx.create(deliveryRef, {
          id: record.id,
          clinicId: record.clinicId,
          conversationId: after.conversationId,
          messageId: after.id,
          providerMessageId: event.providerMessageId,
          status,
          providerStatus: event.status,
          failureCode: after.failureCode,
          occurredAt: eventTime,
          workPending: true,
          nextAttemptAt: now,
          createdAt: now,
        });
        this.live(
          tx,
          record,
          after.conversationId,
          after.id,
          'MESSAGE_STATUS_UPDATED',
          now,
        );
      },
    };
  }
  private async message(
    tx: ConditionalTransaction,
    clinicId: string,
    id: string,
  ) {
    const doc = await tx.get(this.db.doc(`clinics/${clinicId}/messages/${id}`));
    if (!doc.exists) return null;
    const row = nativeMessageSchema.parse(doc.data());
    if (row.id !== id || row.clinicId !== clinicId) throw messageDataInvalid();
    return row;
  }
  private messageClaim(clinicId: string, providerId: string) {
    return this.db.doc(
      `clinics/${clinicId}/messageProviderClaims/${scopedMessageKey(providerId)}`,
    );
  }
  private time(record: NativeWebhookRecord, occurredAt: string) {
    if (Date.parse(occurredAt) > Date.parse(record.createdAt) + 300000)
      throw new MessageProjectionError('WEBHOOK_EVENT_TIME_INVALID');
    return new Date(
      Math.min(Date.parse(occurredAt), Date.parse(record.createdAt)),
    ).toISOString();
  }
  private suppressed(
    reason: NativeWebhookRecord['suppressionReason'],
  ): ProjectionPlan {
    return {
      conversationId: null,
      messageId: null,
      automationDisposition: 'NOT_APPLICABLE',
      automationBlockedReason: null,
      suppressionReason: reason,
      apply: noop,
    };
  }
  private live(
    tx: ConditionalTransaction,
    record: NativeWebhookRecord,
    conversationId: string,
    messageId: string,
    type: string,
    at: string,
  ) {
    tx.create(
      this.db.doc(`clinics/${record.clinicId}/conversationEvents/${record.id}`),
      {
        id: record.id,
        clinicId: record.clinicId,
        conversationId,
        messageId,
        type,
        occurredAt: at,
      },
    );
  }
}
