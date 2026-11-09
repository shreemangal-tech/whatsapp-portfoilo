import { randomUUID } from 'node:crypto';
import type { Firestore } from 'firebase-admin/firestore';
import type { ConditionalTransaction } from '@clinic/firestore';
import { z } from 'zod';
import {
  sessionMessageContentSchema,
  customerServiceWindowClosed,
  whatsappConnectionReadiness,
} from '@clinic/whatsapp';
import { BackendError } from '../errors.js';
import { FirebaseEntitlementService } from '../billing/entitlement.service.js';
import { nativePatientSchema } from '../patients/patient-records.js';
import type { FirebaseWhatsAppConnectionService } from './connection.service.js';
import { webhookMetadataSchema } from './webhook-records.js';
import { nativeWebhookKey } from './webhook.service.js';
import {
  automationJobSchema,
  nativeConversationSchema,
  nativeMessageSchema,
  scopedMessageKey,
} from './message-records.js';
import { outboundJobSchema, type OutboundJob } from './outbound-records.js';
import {
  businessHandoffAcknowledgement,
  isHandoffAcknowledgement,
} from './handoff.js';
import {
  deliveryIdentitySchema,
  deliveryIdentityFromJob,
  sameDeliveryIdentity,
} from './delivery-identity.js';

const digest = z.string().regex(/^[a-f0-9]{64}$/);
export const botReplyRecordSchema = deliveryIdentitySchema.extend({
  automationJobId: digest,
  sourceMessageId: z.uuid(),
  automationEpoch: z.uuid().nullable(),
  contentHash: digest,
  purpose: z.enum(['REPLY', 'HANDOFF']).default('REPLY'),
  sourceAutomationEpoch: z.uuid().nullable().optional(),
  createdAt: z.iso.datetime(),
});
const failure = (code: string, status = 409) =>
  new BackendError(
    status,
    code,
    'The automated reply is unavailable in the current state.',
  );

/** Internal transactional primitive; no public BOT/SYSTEM sending endpoint. */
export class FirebaseBotReplyService {
  private readonly entitlements: FirebaseEntitlementService;
  constructor(
    readonly db: Firestore,
    readonly connections: FirebaseWhatsAppConnectionService,
    readonly appId: string | null,
    readonly providerAvailable: boolean,
    readonly now = () => new Date(),
  ) {
    this.entitlements = new FirebaseEntitlementService(db, () =>
      now().getTime(),
    );
  }
  ref(id: string) {
    return this.db.doc('whatsappAutomationReplies/' + id);
  }

  /** Verified patient input for domain plans; credentials never leave this service. */
  async inputWithin(
    tx: ConditionalTransaction,
    clinicId: string,
    rawId: unknown,
  ) {
    const cid = z.uuid().safeParse(clinicId),
      id = digest.safeParse(rawId);
    if (!cid.success || !id.success)
      throw failure('AUTOMATION_REPLY_INVALID', 400);
    const input = await this.source(tx, cid.data, id.data, false);
    const state = await this.current(tx, cid.data, input);
    return {
      job: input.source,
      inbound: input.inbound,
      conversation: state.conversation,
      patient: state.patient,
    };
  }

  private async source(
    tx: ConditionalTransaction,
    cid: string,
    id: string,
    completed: boolean,
  ) {
    const source = automationJobSchema.parse(
      (await tx.get(this.db.doc('whatsappAutomationJobs/' + id))).data(),
    );
    if (
      source.id !== id ||
      source.clinicId !== cid ||
      (completed
        ? source.status !== 'PROCESSED' || source.workPending
        : source.status !== 'PENDING' || !source.workPending)
    )
      throw failure('AUTOMATION_SOURCE_UNAVAILABLE');
    const record = webhookMetadataSchema.parse(
      (await tx.get(this.db.doc('whatsappWebhookEvents/' + id))).data(),
    );
    const inbound = nativeMessageSchema.parse(
      (
        await tx.get(this.db.doc(`clinics/${cid}/messages/${source.messageId}`))
      ).data(),
    );
    if (
      record.id !== id ||
      nativeWebhookKey(record.eventKey) !== id ||
      record.clinicId !== cid ||
      record.processingStatus !== 'PROCESSED' ||
      !record.routingVerified ||
      record.automationDisposition !== 'PENDING' ||
      record.automationBlockedReason !== null ||
      record.conversationId !== source.conversationId ||
      record.messageId !== source.messageId ||
      record.connectionId !== source.connectionId ||
      inbound.id !== source.messageId ||
      inbound.clinicId !== cid ||
      inbound.conversationId !== source.conversationId ||
      inbound.connectionId !== source.connectionId ||
      inbound.providerAppId !== record.appId ||
      inbound.phoneNumberId !== record.phoneNumberId ||
      inbound.providerMessageId !== record.eventKey ||
      inbound.direction !== 'INBOUND' ||
      inbound.senderType !== 'PATIENT' ||
      inbound.sentByUserId !== null
    )
      throw failure('AUTOMATION_SOURCE_INCONSISTENT', 503);
    return { source, record, inbound };
  }
  private async current(
    tx: ConditionalTransaction,
    cid: string,
    input: Awaited<ReturnType<FirebaseBotReplyService['source']>>,
    handoff?: { automationEpoch: string; createdAt: string },
  ) {
    const clinic = z
      .object({
        id: z.uuid(),
        status: z.string(),
        deletedAt: z.iso.datetime().nullable(),
      })
      .parse((await tx.get(this.db.doc('clinics/' + cid))).data());
    if (
      clinic.id !== cid ||
      clinic.status !== 'ACTIVE' ||
      clinic.deletedAt !== null
    )
      throw failure('CLINIC_UNAVAILABLE');
    await this.entitlements.assertFeatures(tx, cid, ['whatsapp', 'automation']);
    const conversation = nativeConversationSchema.parse(
      (
        await tx.get(
          this.db.doc(
            `clinics/${cid}/conversations/${input.source.conversationId}`,
          ),
        )
      ).data(),
    );
    const patient = nativePatientSchema.parse(
      (
        await tx.get(
          this.db.doc(`clinics/${cid}/patients/${conversation.patientId}`),
        )
      ).data(),
    );
    if (
      conversation.clinicId !== cid ||
      conversation.id !== input.source.conversationId ||
      conversation.whatsappPhoneNumberId !== input.inbound.phoneNumberId ||
      (handoff
        ? conversation.mode !== 'HUMAN' ||
          conversation.botState !== 'HANDOFF' ||
          conversation.automationEpoch !== handoff.automationEpoch ||
          conversation.handoffRequestedAt !== handoff.createdAt ||
          conversation.takenOverByUserId !== null ||
          conversation.takenOverAt !== null
        : conversation.mode !== 'BOT')
    )
      throw failure('CONVERSATION_MODE_CHANGED');
    if (
      !handoff &&
      input.source.automationEpoch !== undefined &&
      input.source.automationEpoch !== conversation.automationEpoch
    )
      throw failure('CONVERSATION_MODE_CHANGED');
    if (
      patient.clinicId !== cid ||
      patient.id !== conversation.patientId ||
      patient.status !== 'ACTIVE' ||
      patient.deletedAt !== null ||
      patient.whatsappE164 !== input.inbound.peerE164
    )
      throw failure('PATIENT_UNAVAILABLE');
    const now = this.now();
    if (
      !conversation.lastInboundAt ||
      Date.parse(conversation.lastInboundAt) > now.getTime() ||
      Date.parse(input.inbound.createdAt) > now.getTime() ||
      conversation.lastInboundAt < input.inbound.createdAt ||
      customerServiceWindowClosed(new Date(conversation.lastInboundAt), now) ||
      customerServiceWindowClosed(new Date(input.inbound.createdAt), now)
    )
      throw failure('MESSAGING_WINDOW_CLOSED');
    const connection = await this.connections.load(tx, cid);
    if (!this.providerAvailable || !this.appId)
      throw failure('WHATSAPP_PROVIDER_UNAVAILABLE', 503);
    if (
      connection?.id !== input.source.connectionId ||
      connection.phoneNumberId !== input.inbound.phoneNumberId ||
      connection.providerAppId !== this.appId ||
      input.record.appId !== this.appId ||
      connection.callbackAppId !== this.appId ||
      connection.providerReviewRequired ||
      connection.operationId ||
      connection.signupSessionId ||
      whatsappConnectionReadiness(connection).length
    )
      throw failure('WHATSAPP_CONNECTION_NOT_READY');
    await this.connections.verifyClaims(tx, cid, connection);
    return {
      conversation,
      patient,
      connection,
      credentials: this.connections.decrypt(connection),
    };
  }

  /** All reads complete before apply; the caller may commit domain changes atomically. */
  async prepare(
    tx: ConditionalTransaction,
    clinicId: string,
    rawJob: unknown,
    rawContent: unknown,
    purpose: 'REPLY' | 'HANDOFF' = 'REPLY',
  ) {
    const cid = z.uuid().safeParse(clinicId),
      id = digest.safeParse(rawJob),
      parsed = sessionMessageContentSchema.safeParse(rawContent);
    if (!cid.success || !id.success || !parsed.success)
      throw failure('AUTOMATION_REPLY_INVALID', 400);
    // Firestore rejects explicitly undefined optional fields; normalize the
    // already validated JSON before hashing and persisting it.
    const content = sessionMessageContentSchema.parse(
        JSON.parse(JSON.stringify(parsed.data)) as unknown,
      ),
      contentHash = scopedMessageKey(JSON.stringify(content));
    if (
      purpose === 'HANDOFF' &&
      (content.type !== 'TEXT' ||
        !isHandoffAcknowledgement(content.text) ||
        content.previewUrl !== undefined ||
        content.replyToProviderMessageId !== undefined)
    )
      throw failure('AUTOMATION_REPLY_INVALID', 400);
    const prior = await tx.get(this.ref(id.data));
    if (prior.exists) {
      const receipt = botReplyRecordSchema.parse(prior.data());
      if (
        receipt.automationJobId !== id.data ||
        receipt.clinicId !== cid.data ||
        receipt.contentHash !== contentHash ||
        receipt.purpose !== purpose
      )
        throw failure('AUTOMATION_REPLY_CONFLICT');
      return {
        id: receipt.messageId,
        automationEpoch: receipt.automationEpoch,
        apply: () => undefined,
      };
    }
    const input = await this.source(tx, cid.data, id.data, false);
    if (input.source.responseMessageId !== null)
      throw failure('AUTOMATION_SOURCE_INCONSISTENT', 503);
    const state = await this.current(tx, cid.data, input);
    if (
      content.replyToProviderMessageId !== undefined &&
      content.replyToProviderMessageId !== input.inbound.providerMessageId
    )
      throw failure('AUTOMATION_REPLY_TARGET_INVALID');
    const messageId = randomUUID(),
      at = this.now().toISOString();
    const job = outboundJobSchema.parse({
      id: messageId,
      clinicId: cid.data,
      conversationId: input.source.conversationId,
      connectionId: state.connection.id,
      connectionRevision: state.connection.revision,
      providerAppId: this.appId,
      phoneNumberId: state.connection.phoneNumberId,
      peerE164: state.patient.whatsappE164,
      automationEpoch:
        purpose === 'HANDOFF'
          ? randomUUID()
          : state.conversation.automationEpoch,
      origin: { type: 'AUTOMATION', jobId: id.data, contentHash, purpose },
      actor: null,
      content: { type: content.type },
      status: 'PENDING',
      attempts: 0,
      failureCode: null,
      reviewRequired: false,
      workPending: true,
      nextAttemptAt: at,
      leaseId: null,
      leaseUntil: null,
      providerMessageId: null,
      confirmedAt: null,
      createdAt: at,
      updatedAt: at,
    });
    const message = nativeMessageSchema.parse({
      id: messageId,
      clinicId: cid.data,
      conversationId: job.conversationId,
      connectionId: job.connectionId,
      providerAppId: job.providerAppId,
      phoneNumberId: job.phoneNumberId,
      peerE164: job.peerE164,
      direction: 'OUTBOUND',
      senderType: purpose === 'HANDOFF' ? 'SYSTEM' : 'BOT',
      sentByUserId: null,
      messageType: content.type,
      textBody: content.type === 'TEXT' ? content.text : content.body,
      structuredPayload: content,
      providerPayloadJson: null,
      providerMessageId: null,
      status: 'QUEUED',
      outboundJobId: messageId,
      outboundSendState: 'NOT_STARTED',
      outboundSendAttempts: 0,
      outboundSendStartedAt: null,
      failureCode: null,
      failureMessage: null,
      createdAt: at,
      updatedAt: at,
    });
    const receipt = botReplyRecordSchema.parse({
      ...deliveryIdentityFromJob(job),
      automationJobId: id.data,
      sourceMessageId: input.source.messageId,
      automationEpoch: job.automationEpoch,
      contentHash,
      purpose,
      sourceAutomationEpoch: input.source.automationEpoch ?? null,
      createdAt: at,
    });
    return {
      id: messageId,
      automationEpoch: job.automationEpoch,
      apply: () => {
        tx.create(this.ref(id.data), receipt);
        tx.create(this.db.doc('whatsappOutboundJobs/' + messageId), job);
        tx.create(
          this.db.doc(`clinics/${cid.data}/messages/${messageId}`),
          message,
        );
        tx.update(this.db.doc('whatsappAutomationJobs/' + id.data), {
          status: 'PROCESSED',
          failureCode: null,
          workPending: false,
          responseMessageId: messageId,
          updatedAt: at,
        });
        tx.update(
          this.db.doc(
            `clinics/${cid.data}/conversations/${job.conversationId}`,
          ),
          {
            revision: randomUUID(),
            ...(purpose === 'HANDOFF'
              ? {
                  mode: 'HUMAN',
                  botState: 'HANDOFF',
                  automationEpoch: job.automationEpoch,
                  handoffRequestedAt: at,
                  takenOverAt: null,
                  takenOverByUserId: null,
                }
              : {}),
            updatedAt: at,
            lastMessageAt:
              state.conversation.lastMessageAt &&
              state.conversation.lastMessageAt > at
                ? state.conversation.lastMessageAt
                : at,
            ...(state.conversation.lastMessageCreatedAt === null ||
            state.conversation.lastMessageCreatedAt < at ||
            (state.conversation.lastMessageCreatedAt === at &&
              (state.conversation.lastMessageId === null ||
                state.conversation.lastMessageId < messageId))
              ? { lastMessageCreatedAt: at, lastMessageId: messageId }
              : {}),
          },
        );
        tx.update(this.db.doc('clinics/' + cid.data), {
          _conversationFence: randomUUID(),
        });
        const eventId = randomUUID();
        tx.create(
          this.db.doc(`clinics/${cid.data}/conversationEvents/${eventId}`),
          {
            id: eventId,
            clinicId: cid.data,
            conversationId: job.conversationId,
            messageId,
            type: 'CONVERSATION_UPDATED',
            occurredAt: at,
          },
        );
        tx.create(
          this.db.doc(`clinics/${cid.data}/auditLogs/${randomUUID()}`),
          {
            clinicId: cid.data,
            actorType: purpose === 'HANDOFF' ? 'PATIENT' : 'SYSTEM',
            actorUserId: null,
            action:
              purpose === 'HANDOFF'
                ? 'CONVERSATION_HANDOFF_REQUESTED'
                : 'AUTOMATION_REPLY_QUEUED',
            entityType: 'CONVERSATION',
            entityId: job.conversationId,
            ...(purpose === 'HANDOFF'
              ? {
                  before: {
                    mode: state.conversation.mode,
                    botState: state.conversation.botState,
                  },
                }
              : {}),
            after: {
              automationJobId: id.data,
              sourceMessageId: input.source.messageId,
              messageId,
              ...(purpose === 'HANDOFF'
                ? { mode: 'HUMAN', botState: 'HANDOFF' }
                : {}),
            },
            createdAt: at,
          },
        );
      },
    };
  }

  async authorize(
    tx: ConditionalTransaction,
    job: OutboundJob,
    authority = job,
  ) {
    if (
      job.origin.type !== 'AUTOMATION' ||
      job.actor !== null ||
      job.content.type === 'TEMPLATE'
    )
      throw failure('OUTBOUND_DATA_INVALID', 503);
    const receipt = botReplyRecordSchema.parse(
      (await tx.get(this.ref(job.origin.jobId))).data(),
    );
    if (
      receipt.automationJobId !== job.origin.jobId ||
      receipt.messageId !== authority.id ||
      receipt.clinicId !== job.clinicId ||
      receipt.contentHash !== job.origin.contentHash ||
      receipt.purpose !== job.origin.purpose ||
      receipt.automationEpoch !== job.automationEpoch ||
      !sameDeliveryIdentity(receipt, deliveryIdentityFromJob(authority))
    )
      throw failure('AUTOMATION_REPLY_INCONSISTENT', 503);
    const input = await this.source(tx, job.clinicId, job.origin.jobId, true);
    if (
      input.source.responseMessageId !== authority.id ||
      input.source.messageId !== receipt.sourceMessageId
    )
      throw failure('AUTOMATION_REPLY_INCONSISTENT', 503);
    if (
      receipt.purpose === 'HANDOFF' &&
      (receipt.sourceAutomationEpoch !==
        (input.source.automationEpoch ?? null) ||
        receipt.automationEpoch === null ||
        ![
          businessHandoffAcknowledgement,
          'Thanks — a receptionist has been requested. The automated assistant is now paused, and clinic staff can reply here.',
        ].some(
          (text) =>
            job.origin.contentHash ===
            scopedMessageKey(
              JSON.stringify(sessionMessageContentSchema.parse({ type: 'TEXT', text })),
            ),
        )
    )
      throw failure('AUTOMATION_REPLY_INCONSISTENT', 503);
    const state = await this.current(
      tx,
      job.clinicId,
      input,
      receipt.purpose === 'HANDOFF' && receipt.automationEpoch !== null
        ? {
            automationEpoch: receipt.automationEpoch,
            createdAt: receipt.createdAt,
          }
        : undefined,
    );
    if (state.conversation.automationEpoch !== job.automationEpoch)
      throw failure('CONVERSATION_MODE_CHANGED');
    if (
      state.connection.revision !== job.connectionRevision ||
      state.connection.id !== job.connectionId ||
      state.connection.providerAppId !== job.providerAppId ||
      state.connection.phoneNumberId !== job.phoneNumberId ||
      state.patient.whatsappE164 !== job.peerE164
    )
      throw failure('WHATSAPP_CONNECTION_CHANGED');
    return state;
  }
}
