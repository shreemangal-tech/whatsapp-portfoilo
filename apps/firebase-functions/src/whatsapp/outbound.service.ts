import { randomUUID } from 'node:crypto';
import type { Firestore } from 'firebase-admin/firestore';
import {
  conditionalTransaction,
  type ConditionalTransaction,
} from '@clinic/firestore';
import {
  manualConversationMessageSchema,
  queuedManualMessageSchema,
  outboundMessageStatusSchema,
  sendConversationTemplateSchema,
  testWhatsappConnectionSchema,
  whatsappConnectionTestResultSchema,
} from '@clinic/contracts';
import {
  customerServiceWindowClosed,
  whatsappConnectionReadiness,
} from '@clinic/whatsapp';
import { z } from 'zod';
import type {
  FirebaseAccessService,
  FirebaseActor,
} from '../identity/access.service.js';
import { BackendError } from '../errors.js';
import { nativePatientSchema } from '../patients/patient-records.js';
import type { FirebaseWhatsAppConnectionService } from './connection.service.js';
import {
  nativeConversationSchema,
  nativeMessageSchema,
  scopedMessageKey,
} from './message-records.js';
import {
  outboundJobSchema,
  type OutboundJob,
  type ManualTemplateDescriptor,
} from './outbound-records.js';
import type { FirebaseManualTemplateService } from './manual-template.service.js';
import type { FirebaseBotReplyService } from './bot-reply.service.js';
import {
  userRecordSchema,
  firebaseUidSchema,
} from '../identity/identity-record.js';
import { ACCESS_TTL_SECONDS } from '../identity/auth-session.service.js';
import { stageOutboundEvent } from './outbound-events.js';
import type { FirebasePortalVerificationService } from '../patient-portal/portal-verification.service.js';
import type { FirebaseAppointmentNotifications } from '../patient-portal/appointment-notifications.service.js';

export { outboundError } from './outbound-errors.js';
import { outboundError } from './outbound-errors.js';
import { replayAuthority } from './outbound-replay.js';

export class FirebaseOutboundService {
  constructor(
    readonly db: Firestore,
    readonly access: FirebaseAccessService,
    readonly connections: FirebaseWhatsAppConnectionService,
    readonly appId: string | null,
    readonly providerAvailable: boolean,
    readonly now = () => new Date(),
    readonly templates?: FirebaseManualTemplateService,
    readonly botReplies?: FirebaseBotReplyService,
    readonly portalVerification?: FirebasePortalVerificationService | undefined,
    readonly notifications?: FirebaseAppointmentNotifications | undefined,
  ) {}

  async queueManual(
    actor: FirebaseActor,
    clinicId: string,
    rawId: unknown,
    raw: unknown,
    rawKey?: string,
  ) {
    const input = manualConversationMessageSchema.safeParse(raw);
    if (!input.success) throw outboundError('INVALID_CONVERSATION_INPUT', 400);
    return this.queue(
      actor,
      clinicId,
      rawId,
      { type: 'TEXT', text: input.data.text },
      rawKey,
    );
  }

  async queueTemplate(
    actor: FirebaseActor,
    clinicId: string,
    rawId: unknown,
    raw: unknown,
    rawKey?: string,
  ) {
    const input = sendConversationTemplateSchema.strict().safeParse(raw);
    if (!input.success) throw outboundError('INVALID_CONVERSATION_INPUT', 400);
    return this.queue(
      actor,
      clinicId,
      rawId,
      { type: 'TEMPLATE', templateId: input.data.templateId },
      rawKey,
    );
  }

  async queueConnectionTest(
    actor: FirebaseActor,
    clinicId: string,
    raw: unknown,
    rawKey?: string,
  ) {
    const input = testWhatsappConnectionSchema.strict().safeParse(raw);
    if (!input.success)
      throw outboundError('INVALID_WHATSAPP_CONNECTION_INPUT', 400);
    try {
      const queued = await this.queue(
        actor,
        clinicId,
        input.data.conversationId,
        { type: 'TEMPLATE', templateId: input.data.templateId },
        rawKey,
        'CONNECTION_TEST',
      );
      return whatsappConnectionTestResultSchema.parse({
        messageId: queued.id,
        status: queued.status,
      });
    } catch (error) {
      if (
        error instanceof BackendError &&
        error.code === 'CONVERSATION_TEMPLATE_NOT_FOUND'
      )
        throw outboundError('WHATSAPP_TEST_TEMPLATE_UNAVAILABLE', 404);
      throw error;
    }
  }

  private async queue(
    actor: FirebaseActor,
    clinicId: string,
    rawId: unknown,
    input:
      { type: 'TEXT'; text: string } | { type: 'TEMPLATE'; templateId: string },
    rawKey?: string,
    purpose?: 'CONNECTION_TEST',
  ) {
    const id = z.uuid().safeParse(rawId);
    if (
      !id.success ||
      (rawKey !== undefined && !z.uuid().safeParse(rawKey).success)
    )
      throw outboundError('INVALID_CONVERSATION_INPUT', 400);
    const messageId = randomUUID(),
      key = rawKey ?? randomUUID();
    return conditionalTransaction(this.db, async (tx) => {
      await this.access.clinic(tx, actor, clinicId, [
        purpose === 'CONNECTION_TEST'
          ? 'WHATSAPP_MANAGE'
          : 'CONVERSATION_WRITE',
      ]);
      const claimRef = this.db.doc(
        `clinics/${clinicId}/outboundRequestKeys/${scopedMessageKey(actor.user.id, id.data, key)}`,
      );
      const claim = await tx.get(claimRef);
      const fingerprint =
        purpose === 'CONNECTION_TEST' && input.type === 'TEMPLATE'
          ? scopedMessageKey('CONNECTION_TEST', input.templateId)
          : input.type === 'TEXT'
            ? scopedMessageKey(input.text)
            : scopedMessageKey('TEMPLATE', input.templateId);
      if (claim.exists) {
        const saved = z
          .object({
            clinicId: z.uuid(),
            conversationId: z.uuid(),
            userId: z.uuid(),
            messageId: z.uuid(),
            fingerprint: z.string(),
          })
          .parse(claim.data());
        if (
          saved.clinicId !== clinicId ||
          saved.conversationId !== id.data ||
          saved.userId !== actor.user.id ||
          saved.fingerprint !== fingerprint
        )
          throw outboundError('OUTBOUND_IDEMPOTENCY_CONFLICT');
        return queuedManualMessageSchema.parse({
          id: saved.messageId,
          status: 'QUEUED',
        });
      }
      const state = await this.authorize(
        tx,
        actor,
        clinicId,
        id.data,
        undefined,
        input.type === 'TEMPLATE' ? input.templateId : undefined,
        purpose,
      );
      const rateRef = this.db.doc(
        `clinics/${clinicId}/outboundRateLimits/${scopedMessageKey(actor.user.id)}`,
      );
      const rateDoc = await tx.get(rateRef);
      const bucket = Math.floor(this.now().getTime() / 60000);
      const rate = rateDoc.exists
        ? z
            .object({
              bucket: z.number().int(),
              count: z.number().int().nonnegative(),
            })
            .parse(rateDoc.data())
        : null;
      const used = rate?.bucket === bucket ? rate.count : 0;
      if (used >= 60) throw outboundError('RATE_LIMITED', 429);
      const at = this.now().toISOString();
      const payload = state.template
        ? {
            type: 'TEMPLATE' as const,
            templateName: state.template.templateName,
            languageCode: state.template.languageCode,
          }
        : input.type === 'TEXT'
          ? { type: 'TEXT' as const, text: input.text }
          : null;
      if (!payload) throw outboundError('OUTBOUND_DATA_INVALID', 503);
      const job = outboundJobSchema.parse({
        origin: purpose ? { type: 'STAFF', purpose } : { type: 'STAFF' },
        content: state.template ?? { type: 'TEXT' },
        id: messageId,
        clinicId,
        conversationId: id.data,
        connectionId: state.connection.id,
        connectionRevision: state.connection.revision,
        providerAppId: state.connection.providerAppId,
        phoneNumberId: state.connection.phoneNumberId,
        peerE164: state.patient.whatsappE164,
        automationEpoch: state.conversation.automationEpoch,
        actor: {
          uid: actor.uid,
          userId: actor.user.id,
          sessionId: actor.sessionId,
          issuedAt: actor.issuedAt,
        },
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
        clinicId,
        conversationId: id.data,
        connectionId: job.connectionId,
        providerAppId: job.providerAppId,
        phoneNumberId: job.phoneNumberId,
        peerE164: job.peerE164,
        direction: 'OUTBOUND',
        senderType: 'USER',
        messageType: input.type,
        textBody: input.type === 'TEXT' ? input.text : null,
        structuredPayload: payload,
        providerMessageId: null,
        providerPayloadJson: null,
        sentByUserId: actor.user.id,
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
      tx.create(this.db.doc('whatsappOutboundJobs/' + messageId), job);
      tx.set(rateRef, { bucket, count: used + 1 });
      tx.create(
        this.db.doc(`clinics/${clinicId}/messages/${messageId}`),
        message,
      );
      tx.create(claimRef, {
        clinicId,
        conversationId: id.data,
        userId: actor.user.id,
        messageId,
        fingerprint,
      });
      tx.update(this.db.doc(`clinics/${clinicId}/conversations/${id.data}`), {
        revision: randomUUID(),
        updatedAt: at,
        lastMessageAt:
          state.conversation.lastMessageAt !== null &&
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
      });
      this.event(tx, job, 'CONVERSATION_UPDATED');
      tx.create(this.db.doc(`clinics/${clinicId}/auditLogs/${randomUUID()}`), {
        clinicId,
        actorType: 'USER',
        actorUserId: actor.user.id,
        action:
          purpose === 'CONNECTION_TEST'
            ? 'WHATSAPP_TEST_MESSAGE_QUEUED'
            : input.type === 'TEXT'
              ? 'CONVERSATION_MANUAL_MESSAGE_QUEUED'
              : 'CONVERSATION_TEMPLATE_MESSAGE_QUEUED',
        entityType: purpose === 'CONNECTION_TEST' ? 'MESSAGE' : 'CONVERSATION',
        entityId: purpose === 'CONNECTION_TEST' ? messageId : id.data,
        after: {
          messageId,
          ...(purpose === 'CONNECTION_TEST' ? { conversationId: id.data } : {}),
          ...(input.type === 'TEMPLATE'
            ? { templateId: input.templateId }
            : {}),
        },
        createdAt: at,
      });
      return queuedManualMessageSchema.parse({
        id: messageId,
        status: 'QUEUED',
      });
    });
  }

  async status(actor: FirebaseActor, clinicId: string, rawId: unknown) {
    const id = z.uuid().safeParse(rawId);
    if (!id.success) throw outboundError('INVALID_CONVERSATION_INPUT', 400);
    return conditionalTransaction(this.db, async (tx) => {
      await this.access.clinic(tx, actor, clinicId, ['CONVERSATION_READ']);
      const doc = await tx.get(this.db.doc('whatsappOutboundJobs/' + id.data));
      if (!doc.exists) throw outboundError('OUTBOUND_MESSAGE_NOT_FOUND', 404);
      const job = outboundJobSchema.parse(doc.data());
      if (job.clinicId !== clinicId || job.id !== id.data)
        throw outboundError('OUTBOUND_MESSAGE_NOT_FOUND', 404);
      return outboundMessageStatusSchema.parse(job);
    });
  }

  async manualTemplates(
    actor: FirebaseActor,
    clinicId: string,
    rawId: unknown,
  ) {
    if (!z.uuid().safeParse(rawId).success)
      throw outboundError('INVALID_CONVERSATION_INPUT', 400);
    return conditionalTransaction(this.db, async (tx) => {
      await this.access.clinic(tx, actor, clinicId, ['CONVERSATION_READ']);
      const doc = await tx.get(
        this.db.doc(`clinics/${clinicId}/conversations/${String(rawId)}`),
      );
      if (!doc.exists) throw outboundError('CONVERSATION_NOT_FOUND', 404);
      const row = nativeConversationSchema.parse(doc.data());
      if (row.id !== rawId || row.clinicId !== clinicId)
        throw outboundError('CONVERSATION_DATA_INCONSISTENT', 503);
      return this.templates ? this.templates.list(tx, clinicId) : [];
    });
  }

  /** All dispatch authority reads are fenced with the sending lease. */
  async authorizeJob(
    tx: ConditionalTransaction,
    job: OutboundJob,
    preparingReplay = false,
    recoveringReminder = false,
  ) {
    const recovery = job.recoveryActor
      ? await this.currentActor(tx, job.recoveryActor)
      : null;
    if (recovery)
      await this.access.clinic(tx, recovery, job.clinicId, ['WHATSAPP_MANAGE']);
    const original =
      (await replayAuthority(this.db, tx, job, preparingReplay)) ?? job;
    const authority = {
      ...original,
      connectionRevision:
        original.authorityConnectionRevision ?? original.connectionRevision,
    };
    if (job.origin.type === 'APPOINTMENT_NOTIFICATION') {
      if (!this.notifications)
        throw outboundError('APPOINTMENT_NOTIFICATION_UNAVAILABLE', 503);
      return this.notifications.authorizeJob(
        tx,
        job,
        authority,
        preparingReplay,
        recoveringReminder,
      );
    }
    if (job.origin.type === 'PORTAL_VERIFICATION') {
      if (!this.portalVerification)
        throw outboundError('PORTAL_VERIFICATION_UNAVAILABLE', 503);
      return this.portalVerification.authorizeJob(tx, job, authority);
    }
    if (job.origin.type === 'AUTOMATION') {
      if (!this.botReplies)
        throw outboundError('AUTOMATION_DELIVERY_UNAVAILABLE', 503);
      return this.botReplies.authorize(tx, job, authority);
    }
    const actor = job.actor;
    if (!actor) throw outboundError('OUTBOUND_DATA_INVALID', 503);
    const current = recovery ?? (await this.currentActor(tx, actor));
    return this.authorize(
      tx,
      current,
      job.clinicId,
      job.conversationId,
      job,
      undefined,
      job.origin.purpose,
      recovery !== null,
    );
  }
  private async currentActor(
    tx: ConditionalTransaction,
    actor: NonNullable<OutboundJob['actor']>,
  ): Promise<FirebaseActor> {
    const user = userRecordSchema.parse(
      (
        await tx.get(this.db.doc('users/' + firebaseUidSchema.parse(actor.uid)))
      ).data(),
    );
    if (
      user.profile.id !== actor.userId ||
      Date.now() / 1000 - actor.issuedAt >= ACCESS_TTL_SECONDS
    )
      throw outboundError('OUTBOUND_AUTHORIZATION_EXPIRED');
    return {
      uid: actor.uid,
      sessionId: actor.sessionId,
      issuedAt: actor.issuedAt,
      user: user.profile,
    };
  }

  async authorize(
    tx: ConditionalTransaction,
    actor: FirebaseActor,
    clinicId: string,
    conversationId: string,
    job?: OutboundJob,
    templateId?: string,
    purpose?: 'CONNECTION_TEST',
    operationalRecovery = false,
  ) {
    await this.access.clinic(tx, actor, clinicId, [
      operationalRecovery || purpose === 'CONNECTION_TEST'
        ? 'WHATSAPP_MANAGE'
        : 'CONVERSATION_WRITE',
    ]);
    const snapshot = await tx.get(
      this.db.doc(`clinics/${clinicId}/conversations/${conversationId}`),
    );
    if (!snapshot.exists) throw outboundError('CONVERSATION_NOT_FOUND', 404);
    const conversation = nativeConversationSchema.parse(snapshot.data());
    if (
      conversation.id !== conversationId ||
      conversation.clinicId !== clinicId
    )
      throw outboundError('CONVERSATION_DATA_INCONSISTENT', 503);
    if (
      (purpose !== 'CONNECTION_TEST' && conversation.mode !== 'HUMAN') ||
      (job && conversation.automationEpoch !== job.automationEpoch)
    )
      throw outboundError('CONVERSATION_MODE_CHANGED');
    const patient = nativePatientSchema.parse(
      (
        await tx.get(
          this.db.doc(`clinics/${clinicId}/patients/${conversation.patientId}`),
        )
      ).data(),
    );
    if (
      patient.id !== conversation.patientId ||
      patient.clinicId !== clinicId ||
      patient.status !== 'ACTIVE' ||
      patient.deletedAt !== null
    )
      throw outboundError('PATIENT_UNAVAILABLE');
    const inbound =
      conversation.lastInboundAt === null
        ? NaN
        : Date.parse(conversation.lastInboundAt);
    const elapsed = this.now().getTime() - inbound;
    const wantsTemplate =
      templateId !== undefined || job?.content.type === 'TEMPLATE';
    if (
      !wantsTemplate &&
      (!Number.isFinite(elapsed) ||
        elapsed < 0 ||
        customerServiceWindowClosed(new Date(inbound), this.now()))
    )
      throw outboundError('MESSAGING_WINDOW_CLOSED');
    const connection = await this.connections.load(tx, clinicId);
    if (!this.providerAvailable || !this.appId)
      throw outboundError('WHATSAPP_PROVIDER_UNAVAILABLE', 503);
    if (
      connection?.phoneNumberId !== conversation.whatsappPhoneNumberId ||
      connection.providerAppId !== this.appId ||
      connection.callbackAppId !== this.appId ||
      connection.providerReviewRequired ||
      connection.operationId ||
      connection.signupSessionId ||
      whatsappConnectionReadiness(connection).length
    )
      throw outboundError('WHATSAPP_CONNECTION_NOT_READY');
    await this.connections.verifyClaims(tx, clinicId, connection);
    if (
      job &&
      (job.connectionId !== connection.id ||
        job.connectionRevision !== connection.revision ||
        job.providerAppId !== this.appId ||
        job.phoneNumberId !== connection.phoneNumberId ||
        job.peerE164 !== patient.whatsappE164)
    )
      throw outboundError('WHATSAPP_CONNECTION_CHANGED');
    let template: ManualTemplateDescriptor | null = null;
    if (wantsTemplate) {
      if (!this.templates)
        throw outboundError('WHATSAPP_TEMPLATE_UNAVAILABLE', 503);
      const captured =
        job?.content.type === 'TEMPLATE' ? job.content : undefined;
      const selectedId = captured?.templateId ?? templateId;
      if (!selectedId) throw outboundError('OUTBOUND_DATA_INVALID', 503);
      template = await this.templates.select(
        tx,
        clinicId,
        selectedId,
        captured,
      );
      if (template.wabaId !== connection.wabaId)
        throw outboundError('WHATSAPP_CONNECTION_CHANGED');
    }
    return {
      template,
      conversation,
      patient,
      connection,
      credentials: this.connections.decrypt(connection),
    };
  }

  event(
    tx: ConditionalTransaction,
    job: OutboundJob,
    type: 'CONVERSATION_UPDATED' | 'MESSAGE_STATUS_UPDATED',
  ) {
    stageOutboundEvent(tx, this.db, job, type, this.now().toISOString());
  }
}
