import { randomUUID } from 'node:crypto';
import type { Firestore } from 'firebase-admin/firestore';
import {
  conditionalTransaction,
  type ConditionalTransaction,
} from '@clinic/firestore';
import {
  appointmentNotificationStatusSchema,
  appointmentNotificationDispatchSchema,
} from '@clinic/contracts';
import { customerServiceWindowClosed } from '@clinic/whatsapp';
import { hashPortalCredential } from '@clinic/security';
import { z } from 'zod';
import type {
  FirebaseAccessService,
  FirebaseActor,
} from '../identity/access.service.js';
import { BackendError } from '../errors.js';
import { AppointmentReader } from '../appointments/appointment-reader.js';
import { nativeAppointmentEventSchema } from '../appointments/appointment-records.js';
import { conversationIdentity } from '../whatsapp/conversation-identity.js';
import {
  nativeConversationSchema,
  nativeMessageSchema,
} from '../whatsapp/message-records.js';
import {
  outboundJobSchema,
  notificationDescriptorSchema,
  notificationDeliverySchema,
  type OutboundJob,
} from '../whatsapp/outbound-records.js';
import { stageOutboundEvent } from '../whatsapp/outbound-events.js';
import type { FirebaseTemplateCatalogueService } from '../whatsapp/template-catalogue.service.js';
import type { WhatsAppCredentialVault } from '../whatsapp/credential-vault.js';
import type { FirebasePortalGrantService } from './portal-grants.service.js';
import {
  portalError,
  portalGrantSchema,
  portalPointerSchema,
} from './portal-records.js';
import {
  notificationJobSchema,
  notificationPointerSchema,
  notificationSnapshot,
  stageNotificationIntent,
  type NotificationJob,
} from './notification-records.js';
import { FirebaseNotificationTemplate } from './notification-template.js';
import { notificationContent } from './notification-content.js';
import {
  currentReminder,
  reminderRef,
  reminderDeliverySchema,
} from '../clinic/reminder-delivery.js';
import {
  deliveryRouteKey,
  deliveryRouteSchema,
  deliveryIdentityFromJob,
  sameDeliveryIdentity,
} from '../whatsapp/delivery-identity.js';

export class FirebaseAppointmentNotifications {
  readonly templates: FirebaseNotificationTemplate;
  constructor(
    readonly db: Firestore,
    readonly access: FirebaseAccessService,
    readonly grants: FirebasePortalGrantService | null,
    catalogue: FirebaseTemplateCatalogueService,
    readonly vault: WhatsAppCredentialVault | null,
    readonly now = () => new Date(),
  ) {
    this.templates = new FirebaseNotificationTemplate(catalogue);
  }
  ref(id: string) {
    return this.db.doc('appointmentNotificationJobs/' + z.uuid().parse(id));
  }
  pointer(cid: string, aid: string) {
    return this.db.doc(`clinics/${cid}/appointmentNotificationState/${aid}`);
  }
  private configured() {
    if (!this.grants || !this.vault)
      throw portalError('PORTAL_NOT_CONFIGURED', 503);
    return { grants: this.grants, vault: this.vault };
  }
  private async scope(
    tx: ConditionalTransaction,
    actor: FirebaseActor,
    cid: string,
    write: boolean,
  ) {
    const staff = await this.access.clinic(tx, actor, cid, [
      write ? 'APPOINTMENT_WRITE' : 'APPOINTMENT_READ',
    ]);
    if (staff.role === 'DOCTOR')
      throw portalError('PORTAL_STAFF_ACCESS_DENIED', 403);
  }
  private id(raw: unknown) {
    const id = z.uuid().safeParse(raw);
    if (!id.success) throw portalError('PORTAL_INPUT_INVALID', 400);
    return id.data;
  }
  async sendNewLink(
    actor: FirebaseActor,
    cid: string,
    rawId: unknown,
    raw: unknown,
  ) {
    const aid = this.id(rawId),
      id = randomUUID();
    if (!z.strictObject({}).safeParse(raw ?? {}).success)
      throw portalError('PORTAL_INPUT_INVALID', 400);
    await conditionalTransaction(this.db, async (tx) => {
      await this.scope(tx, actor, cid, true);
      const { grants } = this.configured();
      const current = await grants.appointmentWithin(tx, cid, aid);
      if (
        current.appointment.status !== 'CONFIRMED' ||
        current.appointment.startAt <= this.now().toISOString()
      )
        throw portalError('APPOINTMENT_ACTION_UNAVAILABLE', 409);
      stageNotificationIntent(
        tx,
        this.db,
        current.appointment,
        id,
        { type: 'USER', userId: actor.user.id },
        this.now().toISOString(),
      );
      tx.create(this.db.doc(`clinics/${cid}/auditLogs/${randomUUID()}`), {
        clinicId: cid,
        actorType: 'USER',
        actorUserId: actor.user.id,
        action: 'APPOINTMENT_LINK_REQUESTED',
        entityType: 'APPOINTMENT',
        entityId: aid,
        after: { notificationId: id },
        createdAt: this.now().toISOString(),
      });
    });
    await this.run(id);
    const job = notificationJobSchema.parse((await this.ref(id).get()).data());
    return appointmentNotificationDispatchSchema.parse({
      notificationId: id,
      status: job.status,
    });
  }
  async latestStatus(actor: FirebaseActor, cid: string, rawId: unknown) {
    const aid = this.id(rawId);
    return conditionalTransaction(this.db, async (tx) => {
      await this.scope(tx, actor, cid, false);
      await new AppointmentReader(this.db, tx, cid).load(aid);
      const doc = await tx.get(this.pointer(cid, aid));
      if (!doc.exists) return null;
      const pointer = notificationPointerSchema.parse(doc.data());
      const job = notificationJobSchema.parse(
        (await tx.get(this.ref(pointer.currentJobId))).data(),
      );
      if (
        pointer.clinicId !== cid ||
        pointer.appointmentId !== aid ||
        job.id !== pointer.currentJobId ||
        job.clinicId !== cid ||
        job.appointmentId !== aid ||
        job.patientId !== pointer.patientId
      )
        throw portalError('APPOINTMENT_NOTIFICATION_INCONSISTENT', 503);
      const currentMessageId = job.recoveryMessageId ?? job.messageId;
      const message = currentMessageId
        ? nativeMessageSchema.parse(
            (
              await tx.get(
                this.db.doc(`clinics/${cid}/messages/${currentMessageId}`),
              )
            ).data(),
          )
        : null;
      if (
        message &&
        (message.id !== currentMessageId || message.clinicId !== cid)
      )
        throw portalError('APPOINTMENT_NOTIFICATION_INCONSISTENT', 503);
      return appointmentNotificationStatusSchema.parse({
        notificationId: job.id,
        status:
          message?.status === 'FAILED' ||
          message?.outboundSendState === 'UNCERTAIN'
            ? 'FAILED'
            : job.recoveryMessageId && message?.status === 'QUEUED'
              ? 'QUEUED'
              : job.status,
        attempts: job.attempts,
        failureCode: message?.failureCode ?? job.lastError,
        deliveryStatus: message?.status ?? null,
        updatedAt: message?.updatedAt ?? job.updatedAt,
      });
    });
  }
  async current(
    tx: ConditionalTransaction,
    job: NotificationJob,
    settlement = false,
  ) {
    const { grants } = this.configured();
    const pointer = notificationPointerSchema.parse(
      (await tx.get(this.pointer(job.clinicId, job.appointmentId))).data(),
    );
    const data = await grants.appointmentWithin(
      tx,
      job.clinicId,
      job.appointmentId,
      job.patientId,
    );
    if (
      pointer.currentJobId !== job.id ||
      pointer.clinicId !== job.clinicId ||
      pointer.appointmentId !== job.appointmentId ||
      pointer.patientId !== job.patientId ||
      data.appointment.status !== 'CONFIRMED' ||
      data.appointment.startAt <= this.now().toISOString() ||
      notificationSnapshot(data.appointment) !== job.snapshot
    )
      throw portalError('APPOINTMENT_LINK_SUPERSEDED', 409);
    await grants.entitlements.assertFeatures(tx, job.clinicId, ['whatsapp']);
    if (job.source.type === 'REMINDER') {
      const reminder = await currentReminder(
        this.db,
        tx,
        data.appointment,
        job.source.reminderKey,
        this.now(),
        settlement,
      );
      await grants.entitlements.assertFeatures(tx, job.clinicId, ['reminders']);
      if (
        reminder.id !== job.id ||
        reminder.notificationId !== job.id ||
        (reminder.messageId !== null &&
          reminder.messageId !== (job.recoveryMessageId ?? job.messageId))
      )
        throw portalError('REMINDER_NOTIFICATION_CONFLICT', 503);
    }
    if (job.source.type === 'EVENT') {
      const event = nativeAppointmentEventSchema.parse(
        (
          await tx.get(
            this.db.doc(
              `clinics/${job.clinicId}/appointmentEvents/${job.source.eventId}`,
            ),
          )
        ).data(),
      );
      if (
        event.id !== job.source.eventId ||
        event.id !== job.id ||
        event.clinicId !== job.clinicId ||
        event.appointmentId !== job.appointmentId ||
        ![
          'APPOINTMENT_CREATED',
          'APPOINTMENT_RESCHEDULED',
          'APPOINTMENT_CONFIRMED',
        ].includes(event.eventType)
      )
        throw portalError('APPOINTMENT_LINK_SUPERSEDED', 409);
    }
    return data;
  }
  private windowOpen(last: string | null) {
    return (
      last !== null &&
      last <= this.now().toISOString() &&
      !customerServiceWindowClosed(new Date(last), this.now())
    );
  }
  async run(id: string) {
    if (!z.uuid().safeParse(id).success) return;
    const settlement = await conditionalTransaction(this.db, async (tx) => {
      const ref = this.ref(id),
        doc = await tx.get(ref);
      if (!doc.exists) return;
      const before = notificationJobSchema.parse(doc.data()),
        at = this.now().toISOString();
      if (before.id !== id || !before.workPending || before.nextAttemptAt > at)
        return;
      if (before.messageId !== null)
        return before.recoveryMessageId ?? before.messageId;
      const gate = this.db.doc('clinics/' + before.clinicId),
        clinic = await tx.get(gate);
      let apply: (() => void) | undefined;
      try {
        const data = await this.current(tx, before),
          { grants, vault } = this.configured();
        const state = await this.templates.connection(tx, before.clinicId);
        const identity = await conversationIdentity(
          this.db,
          tx,
          before.clinicId,
          before.patientId,
          state.connection.phoneNumberId,
          at,
        );
        const selected =
          before.source.type !== 'REMINDER' &&
          this.windowOpen(identity.conversation.lastInboundAt)
            ? {
                ...state,
                descriptor: notificationDescriptorSchema.parse({
                  type: 'APPOINTMENT_NOTIFICATION',
                  notificationId: id,
                  deliveryMode: 'TEXT',
                  template: null,
                }),
              }
            : await this.templates.select(
                tx,
                before.clinicId,
                id,
                undefined,
                before.source.type === 'REMINDER'
                  ? 'APPOINTMENT_REMINDER'
                  : 'APPOINTMENT_CONFIRMATION',
              );
        const issued =
            before.source.type === 'REMINDER'
              ? null
              : await grants.prepareNotificationIssue(tx, before.clinicId, id),
          messageId = randomUUID();
        const job = outboundJobSchema.parse({
          ...(before.recoveryActor
            ? { recoveryActor: before.recoveryActor }
            : {}),
          id: messageId,
          clinicId: before.clinicId,
          conversationId: identity.conversation.id,
          connectionId: selected.connection.id,
          connectionRevision: selected.connection.revision,
          providerAppId: selected.connection.providerAppId,
          phoneNumberId: selected.connection.phoneNumberId,
          peerE164: data.patient.whatsappE164,
          automationEpoch: null,
          origin: { type: 'APPOINTMENT_NOTIFICATION', notificationId: id },
          actor: null,
          content: selected.descriptor,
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
          clinicId: job.clinicId,
          conversationId: job.conversationId,
          connectionId: job.connectionId,
          providerAppId: job.providerAppId,
          phoneNumberId: job.phoneNumberId,
          peerE164: job.peerE164,
          direction: 'OUTBOUND',
          senderType: 'SYSTEM',
          sentByUserId: null,
          messageType: selected.descriptor.deliveryMode,
          textBody: null,
          structuredPayload: {
            type: 'APPOINTMENT_NOTIFICATION',
            notificationId: id,
            deliveryMode: selected.descriptor.deliveryMode,
          },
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
        let sealed: ReturnType<
          WhatsAppCredentialVault['sealPortalToken']
        > | null = null;
        try {
          if (issued)
            sealed = vault.sealPortalToken(
              before.clinicId,
              id,
              issued.portalToken,
            );
        } catch {
          throw portalError(
            'APPOINTMENT_NOTIFICATION_ENCRYPTION_UNAVAILABLE',
            503,
          );
        }
        apply = () => {
          issued?.apply();
          identity.apply();
          tx.create(this.db.doc('whatsappOutboundJobs/' + messageId), job);
          tx.create(
            this.db.doc(`clinics/${job.clinicId}/messages/${messageId}`),
            message,
          );
          const conversation = identity.conversation;
          tx.set(
            this.db.doc(
              `clinics/${job.clinicId}/conversations/${conversation.id}`,
            ),
            {
              ...conversation,
              lastMessageAt:
                conversation.lastMessageAt && conversation.lastMessageAt > at
                  ? conversation.lastMessageAt
                  : at,
              ...(conversation.lastMessageCreatedAt === null ||
              conversation.lastMessageCreatedAt < at ||
              (conversation.lastMessageCreatedAt === at &&
                (conversation.lastMessageId === null ||
                  conversation.lastMessageId < messageId))
                ? { lastMessageCreatedAt: at, lastMessageId: messageId }
                : {}),
              updatedAt: at,
              revision: randomUUID(),
            },
          );
          tx.update(ref, {
            messageId,
            grantId: issued?.grantId ?? null,
            ...sealed,
            peerE164: data.patient.whatsappE164,
            status: 'QUEUED',
            attempts: before.attempts + 1,
            workPending: true,
            nextAttemptAt: new Date(this.now().getTime() + 60000).toISOString(),
            lastError: null,
            updatedAt: at,
          });
          if (before.source.type === 'REMINDER')
            tx.update(
              reminderRef(this.db, before.clinicId, before.source.reminderKey),
              { messageId, lastError: null, updatedAt: at },
            );
          stageOutboundEvent(tx, this.db, job, 'CONVERSATION_UPDATED', at);
        };
      } catch (error) {
        if (!(error instanceof BackendError) && !(error instanceof z.ZodError))
          throw error;
        const code =
          error instanceof BackendError
            ? error.code
            : 'APPOINTMENT_NOTIFICATION_DATA_INVALID';
        const retry =
          error instanceof BackendError &&
          error.status === 503 &&
          before.attempts < 9;
        const reminderStatus = await this.prepareReminderStatus(
          tx,
          before,
          retry ? 'SCHEDULED' : 'FAILED',
          code,
        );
        if (clinic.exists)
          tx.update(gate, { _notificationFence: randomUUID() });
        tx.update(ref, {
          status: 'FAILED',
          lastError: code,
          attempts: before.attempts + 1,
          workPending: retry,
          nextAttemptAt: new Date(this.now().getTime() + 300000).toISOString(),
          updatedAt: at,
        });
        reminderStatus();
        return;
      }
      apply();
    });
    if (settlement) await this.settle(settlement);
  }
  async authorizeJob(
    tx: ConditionalTransaction,
    outbound: OutboundJob,
    authority = outbound,
    preparingReplay = false,
    recoveringReminder = false,
  ) {
    if (
      outbound.origin.type !== 'APPOINTMENT_NOTIFICATION' ||
      outbound.content.type !== 'APPOINTMENT_NOTIFICATION'
    )
      throw portalError('OUTBOUND_DATA_INVALID', 503);
    const job = notificationJobSchema.parse(
      (await tx.get(this.ref(outbound.origin.notificationId))).data(),
    );
    const data = await this.current(
        tx,
        job,
        preparingReplay || recoveringReminder,
      ),
      { grants, vault } = this.configured();
    const grant =
      job.source.type === 'REMINDER'
        ? null
        : portalGrantSchema.parse(
            (
              await tx.get(
                grants.grant(job.clinicId, z.uuid().parse(job.grantId)),
              )
            ).data(),
          );
    const pointer =
      job.source.type === 'REMINDER'
        ? null
        : portalPointerSchema.parse(
            (
              await tx.get(grants.pointer(job.clinicId, job.appointmentId))
            ).data(),
          );
    const conversation = nativeConversationSchema.parse(
      (
        await tx.get(
          this.db.doc(
            `clinics/${job.clinicId}/conversations/${outbound.conversationId}`,
          ),
        )
      ).data(),
    );
    if (
      job.id !== outbound.origin.notificationId ||
      job.id !== outbound.content.notificationId ||
      job.clinicId !== outbound.clinicId ||
      job.messageId !== authority.id ||
      (job.recoveryMessageId ?? job.messageId) !==
        (preparingReplay && outbound.replay
          ? outbound.replay.sourceMessageId
          : outbound.id) ||
      job.peerE164 !== data.patient.whatsappE164 ||
      job.peerE164 !== outbound.peerE164 ||
      (grant !== null &&
        pointer !== null &&
        (grant.id !== job.grantId ||
          grant.clinicId !== job.clinicId ||
          grant.appointmentId !== job.appointmentId ||
          grant.patientId !== job.patientId ||
          grant.expiresAt <= this.now().toISOString() ||
          grant.revokedAt !== null ||
          !['PENDING', 'ACTIVE'].includes(grant.status) ||
          pointer.clinicId !== job.clinicId ||
          pointer.appointmentId !== job.appointmentId ||
          pointer.patientId !== job.patientId ||
          (grant.status === 'PENDING'
            ? pointer.pendingGrantId !== grant.id
            : pointer.activeGrantId !== grant.id))) ||
      (job.source.type === 'REMINDER' &&
        (job.grantId !== null ||
          job.encryptedToken !== null ||
          job.keyVersion !== null ||
          outbound.content.deliveryMode !== 'TEMPLATE')) ||
      conversation.id !== outbound.conversationId ||
      conversation.clinicId !== job.clinicId ||
      conversation.patientId !== job.patientId ||
      conversation.whatsappPhoneNumberId !== outbound.phoneNumberId ||
      outbound.actor !== null ||
      outbound.automationEpoch !== null
    )
      throw portalError('APPOINTMENT_LINK_SUPERSEDED', 409);
    const selected =
      outbound.content.deliveryMode === 'TEMPLATE'
        ? await this.templates.select(
            tx,
            job.clinicId,
            job.id,
            outbound.content,
            job.source.type === 'REMINDER'
              ? 'APPOINTMENT_REMINDER'
              : 'APPOINTMENT_CONFIRMATION',
          )
        : await this.templates.connection(tx, job.clinicId);
    if (
      selected.connection.id !== outbound.connectionId ||
      selected.connection.revision !== outbound.connectionRevision ||
      selected.connection.providerAppId !== outbound.providerAppId ||
      selected.connection.phoneNumberId !== outbound.phoneNumberId ||
      (outbound.content.deliveryMode === 'TEXT' &&
        !this.windowOpen(conversation.lastInboundAt))
    )
      throw portalError('APPOINTMENT_NOTIFICATION_AUTHORITY_CHANGED', 409);
    let portalUrl = '';
    if (grant) {
      const token = vault.openPortalToken(job.clinicId, job.id, {
        encryptedToken: z.string().parse(job.encryptedToken),
        keyVersion: z.number().parse(job.keyVersion),
      });
      if (hashPortalCredential(token) !== grant.tokenHash)
        throw portalError('APPOINTMENT_NOTIFICATION_DATA_INVALID', 503);
      const url = new URL('/a', grants.origin);
      url.hash = 'p=' + token;
      portalUrl = url.toString();
    }
    const appointment = await new AppointmentReader(
      this.db,
      tx,
      job.clinicId,
    ).serialize(data.appointment);
    const clinic = z
      .object({ id: z.uuid(), name: z.string() })
      .parse((await tx.get(this.db.doc('clinics/' + job.clinicId))).data());
    if (clinic.id !== job.clinicId)
      throw portalError('APPOINTMENT_NOTIFICATION_DATA_INVALID', 503);
    const rendered = notificationContent(
      appointment,
      clinic.name,
      portalUrl,
      job.source.type === 'REMINDER' ? 'REMINDER' : 'CONFIRMATION',
    );
    const template = outbound.content.template;
    const notificationDelivery = notificationDeliverySchema.parse(
      template
        ? {
            type: 'TEMPLATE',
            templateName: template.templateName,
            languageCode: template.languageCode,
            components: [
              {
                type: 'BODY',
                parameters: template.parameterMappings.map((source) => ({
                  type: 'TEXT',
                  text: rendered.values[source],
                })),
              },
            ],
          }
        : { type: 'TEXT', text: rendered.text },
    );
    return {
      ...selected,
      conversation,
      patient: data.patient,
      notificationDelivery,
    };
  }
  async prepareSettlement(tx: ConditionalTransaction, outbound: OutboundJob) {
    if (
      outbound.origin.type !== 'APPOINTMENT_NOTIFICATION' ||
      !['CONFIRMED', 'SUCCEEDED'].includes(outbound.status) ||
      !outbound.providerMessageId ||
      !outbound.confirmedAt
    )
      return null;
    const ref = this.ref(outbound.origin.notificationId),
      job = notificationJobSchema.parse((await tx.get(ref)).data());
    if (
      job.id !== outbound.origin.notificationId ||
      job.messageId !== (outbound.replay?.authorityMessageId ?? outbound.id) ||
      job.clinicId !== outbound.clinicId
    )
      throw portalError('OUTBOUND_DATA_INVALID', 503);
    if ((job.recoveryMessageId ?? job.messageId) !== outbound.id) return null;
    let activation: (() => void) | null = null;
    let alreadyActivated = false;
    try {
      const data = await this.current(tx, job, true),
        { grants } = this.configured();
      if (
        data.patient.whatsappE164 !== job.peerE164 ||
        job.peerE164 !== outbound.peerE164
      )
        throw portalError();
      if (job.source.type !== 'REMINDER') {
        const grantRef = grants.grant(
            job.clinicId,
            z.uuid().parse(job.grantId),
          ),
          grant = portalGrantSchema.parse((await tx.get(grantRef)).data());
        const pointerRef = grants.pointer(job.clinicId, job.appointmentId),
          pointer = portalPointerSchema.parse(
            (await tx.get(pointerRef)).data(),
          );
        if (
          grant.id !== job.grantId ||
          grant.clinicId !== job.clinicId ||
          grant.appointmentId !== job.appointmentId ||
          grant.patientId !== job.patientId ||
          pointer.clinicId !== job.clinicId ||
          pointer.appointmentId !== job.appointmentId ||
          pointer.patientId !== job.patientId
        )
          throw portalError();
        if (
          outbound.replay &&
          grant.status === 'ACTIVE' &&
          grant.revokedAt === null &&
          grant.expiresAt > this.now().toISOString() &&
          pointer.activeGrantId === grant.id
        ) {
          alreadyActivated = true;
        } else {
          if (
            grant.status !== 'PENDING' ||
            grant.revokedAt !== null ||
            grant.expiresAt <= this.now().toISOString() ||
            pointer.pendingGrantId !== grant.id
          )
            throw portalError();
          const previousRef = pointer.activeGrantId
            ? grants.grant(job.clinicId, pointer.activeGrantId)
            : null;
          const previous = previousRef
            ? portalGrantSchema.parse((await tx.get(previousRef)).data())
            : null;
          if (
            previous &&
            (previous.id !== pointer.activeGrantId ||
              previous.clinicId !== job.clinicId ||
              previous.appointmentId !== job.appointmentId ||
              previous.patientId !== job.patientId)
          )
            throw portalError();
          activation = () => {
            if (previousRef)
              tx.update(previousRef, {
                status: 'REVOKED',
                revokedAt: this.now().toISOString(),
              });
            tx.update(grantRef, { status: 'ACTIVE' });
            tx.update(pointerRef, {
              activeGrantId: grant.id,
              pendingGrantId: null,
              revision: randomUUID(),
              updatedAt: this.now().toISOString(),
            });
            tx.update(this.db.doc('clinics/' + job.clinicId), {
              _portalFence: randomUUID(),
            });
            tx.create(
              this.db.doc(`clinics/${job.clinicId}/auditLogs/${randomUUID()}`),
              {
                clinicId: job.clinicId,
                actorType: 'SYSTEM',
                actorUserId: null,
                action: 'PORTAL_GRANT_DELIVERY_ACTIVATED',
                entityType: 'APPOINTMENT_PORTAL_GRANT',
                entityId: grant.id,
                after: { notificationId: job.id, messageId: outbound.id },
                createdAt: this.now().toISOString(),
              },
            );
          };
        }
      }
    } catch (error) {
      if (!(error instanceof BackendError)) throw error;
      /* Capture the provider fact even when current link authority no longer permits activation. */
    }
    const applyActivation = activation;
    const reminderStatus = await this.prepareReminderStatus(
      tx,
      job,
      'SENT',
      null,
      outbound.providerMessageId,
    );
    return {
      apply: () => {
        applyActivation?.();
        reminderStatus();
        tx.update(ref, {
          status: 'SENT',
          workPending: false,
          lastError:
            applyActivation ||
            alreadyActivated ||
            job.source.type === 'REMINDER'
              ? null
              : 'APPOINTMENT_LINK_NOT_ACTIVATED',
          updatedAt: this.now().toISOString(),
        });
      },
    };
  }
  /** Signed callbacks can settle the transport independently of the sending worker. */
  async settle(messageId: string) {
    if (!z.uuid().safeParse(messageId).success) return;
    await conditionalTransaction(this.db, async (tx) => {
      const doc = await tx.get(
        this.db.doc('whatsappOutboundJobs/' + messageId),
      );
      if (!doc.exists) return;
      const outbound = outboundJobSchema.parse(doc.data());
      if (
        outbound.origin.type !== 'APPOINTMENT_NOTIFICATION' ||
        outbound.id !== messageId
      )
        return;
      const ref = this.ref(outbound.origin.notificationId),
        job = notificationJobSchema.parse((await tx.get(ref)).data());
      if (
        job.id !== outbound.origin.notificationId ||
        job.clinicId !== outbound.clinicId ||
        job.messageId !== (outbound.replay?.authorityMessageId ?? messageId)
      )
        throw portalError('OUTBOUND_DATA_INVALID', 503);
      if ((job.recoveryMessageId ?? job.messageId) !== messageId) return;
      if (!job.workPending && outbound.status !== 'SUCCEEDED') return;
      const message = nativeMessageSchema.parse(
        (
          await tx.get(
            this.db.doc(`clinics/${job.clinicId}/messages/${messageId}`),
          )
        ).data(),
      );
      if (
        message.id !== messageId ||
        message.clinicId !== job.clinicId ||
        message.outboundJobId !== messageId ||
        message.senderType !== 'SYSTEM' ||
        message.peerE164 !== outbound.peerE164 ||
        message.conversationId !== outbound.conversationId
      )
        throw portalError('OUTBOUND_DATA_INVALID', 503);
      if (job.status === 'SENT' && message.status !== 'FAILED') return;
      if (
        outbound.status === 'SUCCEEDED' &&
        outbound.providerMessageId &&
        message.providerMessageId === outbound.providerMessageId &&
        ['SENT', 'DELIVERED', 'READ'].includes(message.status)
      ) {
        const routeDoc = await tx.get(
          this.db.doc(
            'whatsappDeliveryRoutes/' +
              deliveryRouteKey(
                outbound.providerAppId,
                outbound.phoneNumberId,
                outbound.providerMessageId,
              ),
          ),
        );
        const route = deliveryRouteSchema.safeParse(routeDoc.data());
        if (
          !route.success ||
          route.data.conflicted ||
          route.data.providerMessageId !== outbound.providerMessageId ||
          !sameDeliveryIdentity(route.data, deliveryIdentityFromJob(outbound))
        )
          throw portalError('OUTBOUND_DATA_INVALID', 503);
        const plan = await this.prepareSettlement(tx, outbound);
        plan?.apply();
      } else {
        const failed =
          ['FAILED', 'UNCERTAIN'].includes(outbound.status) ||
          message.status === 'FAILED';
        const reminderStatus = await this.prepareReminderStatus(
          tx,
          job,
          failed ? 'FAILED' : 'SCHEDULED',
          message.failureCode ?? outbound.failureCode,
        );
        tx.update(ref, {
          status:
            ['FAILED', 'UNCERTAIN'].includes(outbound.status) ||
            message.status === 'FAILED'
              ? 'FAILED'
              : 'QUEUED',
          lastError: message.failureCode ?? outbound.failureCode,
          workPending:
            !['FAILED', 'UNCERTAIN'].includes(outbound.status) &&
            message.status !== 'FAILED',
          nextAttemptAt: new Date(this.now().getTime() + 60000).toISOString(),
          updatedAt: this.now().toISOString(),
        });
        reminderStatus();
      }
    });
  }
  private async prepareReminderStatus(
    tx: ConditionalTransaction,
    job: NotificationJob,
    status: 'SCHEDULED' | 'FAILED' | 'SENT',
    error: string | null,
    providerMessageId?: string,
  ) {
    if (job.source.type !== 'REMINDER') return () => undefined;
    const ref = reminderRef(this.db, job.clinicId, job.source.reminderKey);
    const doc = await tx.get(ref);
    if (!doc.exists) return () => undefined;
    const row = reminderDeliverySchema.parse(doc.data());
    if (
      row.clinicId !== job.clinicId ||
      row.appointmentId !== job.appointmentId
    )
      throw portalError('REMINDER_NOTIFICATION_CONFLICT', 503);
    if (
      row.id !== job.id ||
      row.notificationId !== job.id ||
      row.status === 'CANCELLED' ||
      (row.status === 'SENT' && status !== 'FAILED')
    )
      return () => undefined;
    return () => {
      tx.update(ref, {
        status,
        lastError: error,
        ...(providerMessageId ? { providerMessageId } : {}),
        updatedAt: this.now().toISOString(),
      });
    };
  }
  async drain() {
    const due = await this.db
      .collection('appointmentNotificationJobs')
      .where('workPending', '==', true)
      .where('nextAttemptAt', '<=', this.now().toISOString())
      .orderBy('nextAttemptAt')
      .limit(25)
      .get();
    await Promise.all(due.docs.map((doc) => this.run(doc.id)));
  }
}
