import { assertOutboundMessageIdentity } from './outbound-message-identity.js';
import { randomUUID } from 'node:crypto';
import { conditionalTransaction } from '@clinic/firestore';
import {
  MessagingProviderError,
  isKnownRejectedMutation,
  nextDeliveryStatus,
  sessionMessageContentSchema,
  textMessageContentSchema,
  interactiveMessageContentSchema,
  providerInteractiveAction,
  type MessagingProvider,
  type SendResult,
} from '@clinic/whatsapp';
import { z } from 'zod';
import { BackendError } from '../errors.js';
import {
  nativeMessageSchema,
  nativeConversationSchema,
  messageProviderClaimSchema,
  scopedMessageKey,
} from './message-records.js';
import {
  outboundJobSchema,
  notificationDeliverySchema,
} from './outbound-records.js';
import {
  prepareDeliveryRoute,
  deliveryIdentityFromJob,
} from './delivery-identity.js';
import {
  type FirebaseOutboundService,
  outboundError,
} from './outbound.service.js';

/** A transport attempt is never made inside a retryable Firestore callback. */
export class FirebaseOutboundWorker {
  constructor(
    private readonly service: FirebaseOutboundService,
    private readonly provider:
      | (Pick<MessagingProvider, 'sendText'> &
          Partial<
            Pick<
              MessagingProvider,
              'sendTemplate' | 'sendInteractive' | 'sendAuthenticationTemplate'
            >
          >)
      | null,
  ) {}

  async run(id: string) {
    if (!z.uuid().safeParse(id).success) return;
    const { db, now } = this.service;
    const ref = db.doc('whatsappOutboundJobs/' + id);
    const claim = await conditionalTransaction(db, async (tx) => {
      const doc = await tx.get(ref);
      if (!doc.exists) return null;
      const job = outboundJobSchema.parse(doc.data());
      if (
        job.id !== id ||
        !job.workPending ||
        job.nextAttemptAt > now().toISOString()
      )
        return null;
      if (job.status === 'CONFIRMED') return { kind: 'CONFIRMED' as const };
      const messageRef = db.doc(`clinics/${job.clinicId}/messages/${id}`);
      const message = nativeMessageSchema.parse(
        (await tx.get(messageRef)).data(),
      );
      assertOutboundMessageIdentity(job, message);
      if (job.status === 'DISPATCHING') {
        if (job.leaseUntil !== null && job.leaseUntil > now().toISOString())
          return null;
        tx.update(ref, {
          status: 'UNCERTAIN',
          workPending: false,
          reviewRequired: true,
          failureCode: 'OUTBOUND_DISPATCH_EXPIRED',
          updatedAt: now().toISOString(),
        });
        tx.update(messageRef, {
          outboundSendState: 'UNCERTAIN',
          failureCode: 'OUTBOUND_DISPATCH_EXPIRED',
          updatedAt: now().toISOString(),
        });
        this.service.event(tx, job, 'MESSAGE_STATUS_UPDATED');
        return null;
      }
      if (job.status !== 'PENDING') return null;
      if (
        job.origin.type !== 'STAFF' &&
        (message.status !== 'QUEUED' ||
          message.outboundSendState !== 'NOT_STARTED')
      ) {
        tx.update(ref, {
          status: 'FAILED',
          workPending: false,
          failureCode: message.failureCode ?? 'OUTBOUND_MESSAGE_UNAVAILABLE',
          updatedAt: now().toISOString(),
        });
        this.service.event(tx, job, 'MESSAGE_STATUS_UPDATED');
        return null;
      }
      let state;
      let authenticationCode: string | null = null;
      let notificationDelivery: z.infer<
        typeof notificationDeliverySchema
      > | null = null;
      try {
        if (!this.provider)
          throw outboundError('WHATSAPP_PROVIDER_UNAVAILABLE', 503);
        if (
          job.content.type === 'AUTHENTICATION_TEMPLATE' &&
          !this.provider.sendAuthenticationTemplate
        )
          throw outboundError('WHATSAPP_PROVIDER_UNAVAILABLE', 503);
        if (job.content.type === 'TEMPLATE' && !this.provider.sendTemplate)
          throw outboundError('WHATSAPP_PROVIDER_UNAVAILABLE', 503);
        if (
          job.content.type === 'APPOINTMENT_NOTIFICATION' &&
          job.content.deliveryMode === 'TEMPLATE' &&
          !this.provider.sendTemplate
        )
          throw outboundError('WHATSAPP_PROVIDER_UNAVAILABLE', 503);
        if (
          job.content.type === 'INTERACTIVE' &&
          !this.provider.sendInteractive
        )
          throw outboundError('WHATSAPP_PROVIDER_UNAVAILABLE', 503);
        state = await this.service.authorizeJob(tx, job);
        if (job.content.type === 'APPOINTMENT_NOTIFICATION')
          notificationDelivery = notificationDeliverySchema.parse(
            'notificationDelivery' in state
              ? state.notificationDelivery
              : undefined,
          );
        if (job.content.type === 'AUTHENTICATION_TEMPLATE')
          authenticationCode = z
            .string()
            .regex(/^\d{6}$/)
            .parse(
              'authenticationCode' in state
                ? state.authenticationCode
                : undefined,
            );
      } catch (error) {
        const code =
          error instanceof BackendError ? error.code : 'OUTBOUND_DATA_INVALID';
        tx.update(ref, {
          status: 'FAILED',
          workPending: false,
          failureCode: code,
          updatedAt: now().toISOString(),
        });
        tx.update(messageRef, {
          status: 'FAILED',
          outboundSendState: 'REJECTED',
          failureCode: code,
          failureMessage: null,
          updatedAt: now().toISOString(),
        });
        this.service.event(tx, job, 'MESSAGE_STATUS_UPDATED');
        return null;
      }
      const leaseId = randomUUID(),
        at = now().toISOString(),
        until = new Date(now().getTime() + 120000).toISOString();
      if (
        job.replay ||
        job.content.type === 'TEMPLATE' ||
        job.content.type === 'AUTHENTICATION_TEMPLATE' ||
        job.content.type === 'APPOINTMENT_NOTIFICATION'
      )
        tx.update(db.doc('clinics/' + job.clinicId), {
          // Catalogue/failure-proof queries and the send lease share the clinic
          // writer fence with concurrent configuration and delivery changes.
          _templateFence: randomUUID(),
        });
      tx.update(ref, {
        status: 'DISPATCHING',
        attempts: job.attempts + 1,
        leaseId,
        leaseUntil: until,
        nextAttemptAt: until,
        updatedAt: at,
      });
      tx.update(messageRef, {
        outboundSendState: 'SENDING',
        outboundSendAttempts: job.attempts + 1,
        outboundSendStartedAt: at,
        updatedAt: at,
      });
      return {
        kind: 'SEND' as const,
        leaseId,
        content:
          job.content.type === 'APPOINTMENT_NOTIFICATION'
            ? {
                ...job.content,
                delivery:
                  notificationDeliverySchema.parse(notificationDelivery),
              }
            : job.content.type === 'AUTHENTICATION_TEMPLATE'
              ? {
                  ...job.content,
                  code: z
                    .string()
                    .regex(/^\d{6}$/)
                    .parse(authenticationCode),
                }
              : job.content.type === 'TEMPLATE'
                ? job.content
                : job.origin.type === 'AUTOMATION'
                  ? sessionMessageContentSchema.parse(message.structuredPayload)
                  : textMessageContentSchema.parse({
                      type: 'TEXT',
                      text: message.textBody,
                    }),
        peer: job.peerE164,
        connection: {
          accessToken: state.credentials.accessToken,
          phoneNumberId: job.phoneNumberId,
        },
      };
    });
    if (!claim) return;
    if (claim.kind === 'CONFIRMED') {
      await this.project(id);
      return;
    }
    let providerId: string;
    try {
      if (!this.provider) throw new Error('OUTBOUND_PROVIDER_MISSING');
      const base = {
        connection: claim.connection,
        toE164: claim.peer,
        clientCorrelationId: id,
        ...(claim.content.type !== 'TEMPLATE' &&
        claim.content.type !== 'AUTHENTICATION_TEMPLATE' &&
        claim.content.type !== 'APPOINTMENT_NOTIFICATION' &&
        claim.content.replyToProviderMessageId !== undefined
          ? { replyToProviderMessageId: claim.content.replyToProviderMessageId }
          : {}),
      };
      let result: SendResult;
      if (claim.content.type === 'APPOINTMENT_NOTIFICATION') {
        const delivery = claim.content.delivery;
        if (delivery.type === 'TEMPLATE') {
          if (!this.provider.sendTemplate)
            throw new Error('OUTBOUND_PROVIDER_MISSING');
          result = await this.provider.sendTemplate({
            ...base,
            templateName: delivery.templateName,
            languageCode: delivery.languageCode,
            components: delivery.components,
          });
        } else
          result = await this.provider.sendText({
            ...base,
            text: delivery.text,
            previewUrl: false,
          });
      } else if (claim.content.type === 'AUTHENTICATION_TEMPLATE') {
        if (!this.provider.sendAuthenticationTemplate)
          throw new Error('OUTBOUND_PROVIDER_MISSING');
        result = await this.provider.sendAuthenticationTemplate({
          ...base,
          code: claim.content.code,
          templateName: claim.content.templateName,
          languageCode: claim.content.languageCode,
        });
      } else if (claim.content.type === 'TEMPLATE') {
        if (!this.provider.sendTemplate)
          throw new Error('OUTBOUND_PROVIDER_MISSING');
        result = await this.provider.sendTemplate({
          ...base,
          templateName: claim.content.templateName,
          languageCode: claim.content.languageCode,
        });
      } else if (claim.content.type === 'INTERACTIVE') {
        if (!this.provider.sendInteractive)
          throw new Error('OUTBOUND_PROVIDER_MISSING');
        const content = interactiveMessageContentSchema.parse(claim.content);
        result = await this.provider.sendInteractive({
          ...base,
          action: providerInteractiveAction(content.action),
          body: content.body,
          ...(content.header === undefined ? {} : { header: content.header }),
          ...(content.footer === undefined ? {} : { footer: content.footer }),
        });
      } else
        result = await this.provider.sendText({
          ...base,
          text: claim.content.text,
          ...(claim.content.previewUrl === undefined
            ? {}
            : { previewUrl: claim.content.previewUrl }),
        });
      providerId = z.string().min(1).max(1024).parse(result.providerMessageId);
    } catch (error) {
      await this.fail(id, claim.leaseId, error);
      return;
    }
    // Capture the external fact before attempting local message projection.
    await conditionalTransaction(db, async (tx) => {
      const job = outboundJobSchema.parse((await tx.get(ref)).data());
      if (
        job.leaseId !== claim.leaseId ||
        !['DISPATCHING', 'UNCERTAIN'].includes(job.status)
      )
        return;
      const route = await prepareDeliveryRoute(
        db,
        tx,
        deliveryIdentityFromJob(job),
        providerId,
        now().toISOString(),
      );
      tx.update(ref, {
        status: 'CONFIRMED',
        providerMessageId: providerId,
        confirmedAt: now().toISOString(),
        workPending: true,
        nextAttemptAt: now().toISOString(),
        updatedAt: now().toISOString(),
        failureCode: null,
        reviewRequired: job.reviewRequired || route.conflict,
      });
      route.apply();
    });
    await this.project(id);
  }

  private async fail(id: string, leaseId: string, error: unknown) {
    const { db, now } = this.service;
    await conditionalTransaction(db, async (tx) => {
      const ref = db.doc('whatsappOutboundJobs/' + id),
        job = outboundJobSchema.parse((await tx.get(ref)).data());
      if (
        job.leaseId !== leaseId ||
        !['DISPATCHING', 'UNCERTAIN'].includes(job.status)
      )
        return;
      const messageRef = db.doc(`clinics/${job.clinicId}/messages/${id}`);
      const message = nativeMessageSchema.parse(
        (await tx.get(messageRef)).data(),
      );
      assertOutboundMessageIdentity(job, message);
      const rejected = isKnownRejectedMutation(error);
      const retry = rejected && error.retryable && job.attempts < 5;
      const code =
        error instanceof MessagingProviderError
          ? error.code
          : 'OUTBOUND_RESULT_UNKNOWN';
      const requested =
        error instanceof MessagingProviderError
          ? error.details.retryAfterSeconds
          : undefined;
      const delay = Math.min(
        86400,
        Math.max(
          5 * 2 ** job.attempts,
          Number.isFinite(requested) ? (requested ?? 0) : 0,
        ),
      );
      tx.update(ref, {
        status: retry ? 'PENDING' : rejected ? 'FAILED' : 'UNCERTAIN',
        workPending: retry,
        failureCode: code,
        reviewRequired: !rejected,
        leaseId: rejected ? null : leaseId,
        leaseUntil: null,
        nextAttemptAt: new Date(now().getTime() + delay * 1000).toISOString(),
        updatedAt: now().toISOString(),
      });
      tx.update(messageRef, {
        status: retry || !rejected ? 'QUEUED' : 'FAILED',
        outboundSendState: retry
          ? 'NOT_STARTED'
          : rejected
            ? 'REJECTED'
            : 'UNCERTAIN',
        failureCode: code,
        failureMessage: null,
        updatedAt: now().toISOString(),
      });
      this.service.event(tx, job, 'MESSAGE_STATUS_UPDATED');
    });
  }

  async project(id: string) {
    const { db, now, connections } = this.service;
    await conditionalTransaction(db, async (tx) => {
      const ref = db.doc('whatsappOutboundJobs/' + id),
        job = outboundJobSchema.parse((await tx.get(ref)).data());
      if (
        job.status !== 'CONFIRMED' ||
        !job.providerMessageId ||
        !job.confirmedAt
      )
        return;
      const messageRef = db.doc(`clinics/${job.clinicId}/messages/${id}`);
      const message = nativeMessageSchema.parse(
        (await tx.get(messageRef)).data(),
      );
      assertOutboundMessageIdentity(job, message);
      const claimRef = db.doc(
          `clinics/${job.clinicId}/messageProviderClaims/${scopedMessageKey(job.providerMessageId)}`,
        ),
        claim = await tx.get(claimRef);
      const conversationRef = db.doc(
          `clinics/${job.clinicId}/conversations/${job.conversationId}`,
        ),
        conversation = nativeConversationSchema.parse(
          (await tx.get(conversationRef)).data(),
        );
      const connection = await connections.load(tx, job.clinicId);
      const route = await prepareDeliveryRoute(
        db,
        tx,
        deliveryIdentityFromJob(job),
        job.providerMessageId,
        now().toISOString(),
      );
      const providerClaim = claim.exists
        ? messageProviderClaimSchema.parse(claim.data())
        : null;
      if (
        route.conflict ||
        job.id !== id ||
        conversation.clinicId !== job.clinicId ||
        conversation.id !== job.conversationId ||
        conversation.whatsappPhoneNumberId !== job.phoneNumberId ||
        (message.providerMessageId !== null &&
          message.providerMessageId !== job.providerMessageId) ||
        (providerClaim !== null &&
          (providerClaim.messageId !== id ||
            providerClaim.clinicId !== job.clinicId ||
            providerClaim.conversationId !== job.conversationId ||
            providerClaim.connectionId !== job.connectionId ||
            providerClaim.phoneNumberId !== job.phoneNumberId ||
            providerClaim.direction !== 'OUTBOUND'))
      ) {
        tx.update(ref, {
          status: 'UNCERTAIN',
          workPending: false,
          reviewRequired: true,
          failureCode: 'OUTBOUND_PROVIDER_ID_CONFLICT',
          updatedAt: now().toISOString(),
        });
        if (message.outboundSendState !== 'ACKNOWLEDGED')
          tx.update(messageRef, {
            outboundSendState: 'UNCERTAIN',
            failureCode: 'OUTBOUND_PROVIDER_ID_CONFLICT',
            failureMessage: null,
            updatedAt: now().toISOString(),
          });
        this.service.event(tx, job, 'MESSAGE_STATUS_UPDATED');
        route.apply();
        return;
      }
      let reviewRequired = job.reviewRequired;
      try {
        await this.service.authorizeJob(tx, job);
      } catch {
        reviewRequired = true;
      }
      const notification = await this.service.notifications?.prepareSettlement(
        tx,
        job,
      );
      tx.update(ref, {
        status: 'SUCCEEDED',
        workPending: false,
        reviewRequired,
        leaseId: null,
        leaseUntil: null,
        updatedAt: now().toISOString(),
      });
      route.apply();
      notification?.apply();
      tx.update(messageRef, {
        providerMessageId: job.providerMessageId,
        outboundSendState: 'ACKNOWLEDGED',
        status: nextDeliveryStatus(message.status, 'SENT'),
        failureCode: null,
        failureMessage: null,
        updatedAt: now().toISOString(),
      });
      if (!claim.exists)
        tx.create(claimRef, {
          clinicId: job.clinicId,
          messageId: id,
          conversationId: job.conversationId,
          connectionId: job.connectionId,
          phoneNumberId: job.phoneNumberId,
          direction: 'OUTBOUND',
        });
      const deliveryId = scopedMessageKey('OUTBOUND_ACKNOWLEDGEMENT', id);
      tx.create(db.doc('whatsappDeliveryEvents/' + deliveryId), {
        id: deliveryId,
        clinicId: job.clinicId,
        conversationId: job.conversationId,
        messageId: id,
        providerMessageId: job.providerMessageId,
        status: nextDeliveryStatus(message.status, 'SENT'),
        failureCode: null,
        occurredAt: job.confirmedAt,
        providerStatus: 'SENT',
        workPending: true,
        nextAttemptAt: now().toISOString(),
        createdAt: now().toISOString(),
      });
      tx.update(conversationRef, {
        lastOutboundAt:
          conversation.lastOutboundAt &&
          conversation.lastOutboundAt > job.confirmedAt
            ? conversation.lastOutboundAt
            : job.confirmedAt,
        updatedAt: now().toISOString(),
        revision: randomUUID(),
      });
      if (
        connection?.id === job.connectionId &&
        connection.phoneNumberId === job.phoneNumberId &&
        connection.providerAppId === job.providerAppId
      )
        tx.update(connections.ref(job.clinicId), {
          lastSuccessfulOutboundAt:
            connection.lastSuccessfulOutboundAt &&
            connection.lastSuccessfulOutboundAt > job.confirmedAt
              ? connection.lastSuccessfulOutboundAt
              : job.confirmedAt,
        });
      this.service.event(tx, job, 'MESSAGE_STATUS_UPDATED');
    });
  }

  async drain() {
    const { db, now } = this.service;
    const due = await db
      .collection('whatsappOutboundJobs')
      .where('workPending', '==', true)
      .where('nextAttemptAt', '<=', now().toISOString())
      .orderBy('nextAttemptAt')
      .limit(25)
      .get();
    await Promise.all(due.docs.map((doc) => this.run(doc.id)));
  }
}
