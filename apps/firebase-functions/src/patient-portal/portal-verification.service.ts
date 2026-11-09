import { randomUUID } from 'node:crypto';
import {
  conditionalTransaction,
  type ConditionalTransaction,
} from '@clinic/firestore';
import {
  portalRequestCodeSchema,
  portalVerifyCodeSchema,
  portalVerificationChallengeSchema,
  portalStepUpSchema,
} from '@clinic/contracts';
import {
  createPortalVerificationCode,
  portalVerificationDigest,
  matchesPortalVerificationDigest,
  PORTAL_OTP_MINUTES,
  PORTAL_OTP_MAX_ATTEMPTS,
  PORTAL_STEP_UP_MINUTES,
} from '@clinic/security';
import type { FirebasePortalSecurityService } from './portal-security.service.js';
import { portalError } from './portal-records.js';
import {
  portalChallengeSchema,
  portalChallengePointerSchema,
  portalChallengeBudgetSchema,
  verificationConfigurationHash,
  portalVerificationConfigSchema,
  type PortalVerificationConfig,
} from './verification-records.js';
import { FirebasePortalAuthenticationTemplate } from './portal-authentication-template.js';
import type { FirebaseTemplateCatalogueService } from '../whatsapp/template-catalogue.service.js';
import type { WhatsAppCredentialVault } from '../whatsapp/credential-vault.js';
import { conversationIdentity } from '../whatsapp/conversation-identity.js';
import {
  nativeMessageSchema,
  nativeConversationSchema,
} from '../whatsapp/message-records.js';
import {
  outboundJobSchema,
  type OutboundJob,
} from '../whatsapp/outbound-records.js';
import { stageOutboundEvent } from '../whatsapp/outbound-events.js';
import type { z } from 'zod';

export interface PortalMutationSecurityInput {
  sessionToken: unknown;
  origin: unknown;
  contentType: unknown;
  csrfToken: unknown;
}

/** A real challenge and encrypted SYSTEM outbox intent share one conditional commit. */
export class FirebasePortalVerificationService {
  readonly templates: FirebasePortalAuthenticationTemplate;
  readonly configurationHash: string;
  private readonly pepper: Buffer;
  constructor(
    readonly security: FirebasePortalSecurityService,
    readonly catalogue: FirebaseTemplateCatalogueService,
    readonly vault: WhatsAppCredentialVault,
    config: PortalVerificationConfig,
  ) {
    const parsed = portalVerificationConfigSchema.parse(config);
    this.templates = new FirebasePortalAuthenticationTemplate(
      catalogue,
      parsed,
    );
    this.configurationHash = verificationConfigurationHash(parsed);
    this.pepper = Buffer.from(parsed.pepper, 'base64url');
  }
  get db() {
    return this.security.sessions.grants.db;
  }
  get now() {
    return this.security.sessions.grants.now;
  }
  challenge(id: string) {
    return this.db.doc('portalVerificationChallenges/' + id);
  }
  pointer(cid: string, sessionId: string) {
    return this.db.doc(`clinics/${cid}/portalVerificationState/${sessionId}`);
  }
  async request(raw: unknown, input: PortalMutationSecurityInput) {
    if (!portalRequestCodeSchema.safeParse(raw).success)
      throw portalError('PORTAL_INPUT_INVALID', 400);
    const id = randomUUID(),
      messageId = randomUUID(),
      code = createPortalVerificationCode();
    return conditionalTransaction(this.db, async (tx) => {
      const auth = await this.security.authorizeWithin(tx, {
          ...input,
          requireStepUp: false,
        }),
        session = auth.session;
      const cid = session.clinicId,
        at = this.now().toISOString();
      const stateRef = this.pointer(cid, session.id),
        stateDoc = await tx.get(stateRef);
      const budgetRef = this.db.doc(
          `clinics/${cid}/portalVerificationBudgets/${session.appointmentId}`,
        ),
        budgetDoc = await tx.get(budgetRef);
      const state = stateDoc.exists
          ? portalChallengePointerSchema.parse(stateDoc.data())
          : null,
        budget = budgetDoc.exists
          ? portalChallengeBudgetSchema.parse(budgetDoc.data())
          : null;
      if (
        (state &&
          (state.clinicId !== cid ||
            state.sessionId !== session.id ||
            state.appointmentId !== session.appointmentId)) ||
        (budget &&
          (budget.clinicId !== cid ||
            budget.appointmentId !== session.appointmentId))
      )
        throw portalError('PORTAL_VERIFICATION_UNAVAILABLE', 503);
      const priorRequests = state?.requests ?? [],
        dailyRequests = budget?.requests ?? [];
      if ([...priorRequests, ...dailyRequests].some((value) => value > at))
        throw portalError('PORTAL_VERIFICATION_UNAVAILABLE', 503);
      const recent = priorRequests.filter(
          (value) => Date.parse(value) >= Date.parse(at) - 15 * 60000,
        ),
        daily = dailyRequests.filter(
          (value) => Date.parse(value) >= Date.parse(at) - 24 * 3600000,
        );
      if (
        (state && state.nextRequestAt > at) ||
        recent.length >= 3 ||
        daily.length >= 5
      )
        throw portalError('PORTAL_VERIFICATION_LIMITED', 429);
      const previous = state
        ? portalChallengeSchema.parse(
            (await tx.get(this.challenge(state.currentChallengeId))).data(),
          )
        : null;
      if (
        previous &&
        (previous.clinicId !== cid ||
          previous.sessionId !== session.id ||
          previous.id !== state?.currentChallengeId)
      )
        throw portalError('PORTAL_VERIFICATION_UNAVAILABLE', 503);
      await this.security.sessions.grants.entitlements.assertFeatures(tx, cid, [
        'whatsapp',
      ]);
      const selected = await this.templates.select(tx, cid, id);
      const identity = await conversationIdentity(
        this.db,
        tx,
        cid,
        session.patientId,
        selected.connection.phoneNumberId,
        at,
      );
      const expiresAt = new Date(
        Math.min(
          Date.parse(at) + PORTAL_OTP_MINUTES * 60000,
          Date.parse(session.absoluteExpiresAt),
          Date.parse(auth.scope.grant.expiresAt),
          Date.parse(auth.scope.expiresAt),
        ),
      ).toISOString();
      const challenge = portalChallengeSchema.parse({
        id,
        clinicId: cid,
        appointmentId: session.appointmentId,
        patientId: session.patientId,
        sessionId: session.id,
        sessionHash: auth.ref.id,
        grantId: session.grantId,
        messageId,
        conversationId: identity.conversation.id,
        peerE164: auth.scope.patient.whatsappE164,
        configurationHash: this.configurationHash,
        codeDigest: portalVerificationDigest(this.pepper, id, code),
        ...this.vault.sealPortalCode(cid, id, code),
        status: 'PENDING',
        attempts: 0,
        createdAt: at,
        expiresAt,
        verifiedAt: null,
      });
      const job = outboundJobSchema.parse({
        id: messageId,
        clinicId: cid,
        conversationId: identity.conversation.id,
        connectionId: selected.connection.id,
        connectionRevision: selected.connection.revision,
        providerAppId: selected.connection.providerAppId,
        phoneNumberId: selected.connection.phoneNumberId,
        peerE164: challenge.peerE164,
        automationEpoch: null,
        origin: { type: 'PORTAL_VERIFICATION', challengeId: id },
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
      const payload = {
        type: 'AUTHENTICATION_TEMPLATE',
        challengeId: id,
        templateName: selected.descriptor.templateName,
        languageCode: selected.descriptor.languageCode,
      };
      const message = nativeMessageSchema.parse({
        id: messageId,
        clinicId: cid,
        conversationId: job.conversationId,
        connectionId: job.connectionId,
        providerAppId: job.providerAppId,
        phoneNumberId: job.phoneNumberId,
        peerE164: job.peerE164,
        direction: 'OUTBOUND',
        senderType: 'SYSTEM',
        sentByUserId: null,
        messageType: 'TEMPLATE',
        textBody: null,
        structuredPayload: payload,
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
      auth.apply();
      identity.apply();
      if (previous?.status === 'PENDING')
        tx.update(this.challenge(previous.id), { status: 'FAILED' });
      tx.create(this.challenge(id), challenge);
      tx.set(stateRef, {
        clinicId: cid,
        appointmentId: session.appointmentId,
        sessionId: session.id,
        currentChallengeId: id,
        requests: [...recent, at],
        nextRequestAt: new Date(Date.parse(at) + 60000).toISOString(),
      });
      tx.set(budgetRef, {
        clinicId: cid,
        appointmentId: session.appointmentId,
        requests: [...daily, at],
      });
      tx.create(this.db.doc('whatsappOutboundJobs/' + messageId), job);
      tx.create(this.db.doc(`clinics/${cid}/messages/${messageId}`), message);
      const before = identity.conversation;
      tx.set(this.db.doc(`clinics/${cid}/conversations/${before.id}`), {
        ...before,
        revision: randomUUID(),
        updatedAt: at,
        lastMessageAt:
          before.lastMessageAt && before.lastMessageAt > at
            ? before.lastMessageAt
            : at,
        ...(before.lastMessageCreatedAt === null ||
        before.lastMessageCreatedAt < at ||
        (before.lastMessageCreatedAt === at &&
          (before.lastMessageId === null || before.lastMessageId < messageId))
          ? { lastMessageCreatedAt: at, lastMessageId: messageId }
          : {}),
      });
      stageOutboundEvent(tx, this.db, job, 'CONVERSATION_UPDATED', at);
      tx.create(this.db.doc(`clinics/${cid}/auditLogs/${randomUUID()}`), {
        clinicId: cid,
        actorType: 'PATIENT',
        actorUserId: null,
        action: 'PORTAL_VERIFICATION_REQUESTED',
        entityType: 'APPOINTMENT_PORTAL_SESSION',
        entityId: session.id,
        after: { challengeId: id, messageId },
        createdAt: at,
      });
      return portalVerificationChallengeSchema.parse({
        challengeId: id,
        expiresAt,
        maskedDestination:
          '•'.repeat(Math.max(6, challenge.peerE164.length - 4)) +
          challenge.peerE164.slice(-4),
      });
    });
  }

  async verify(raw: unknown, input: PortalMutationSecurityInput) {
    const parsed = portalVerifyCodeSchema.safeParse(raw);
    if (!parsed.success) throw portalError('PORTAL_INPUT_INVALID', 400);
    const result = await conditionalTransaction(this.db, async (tx) => {
      const auth = await this.security.authorizeWithin(tx, {
          ...input,
          requireStepUp: false,
        }),
        session = auth.session,
        now = this.now().toISOString();
      const doc = await tx.get(this.challenge(parsed.data.challengeId));
      const pointerDoc = await tx.get(
        this.pointer(session.clinicId, session.id),
      );
      const pointer = pointerDoc.exists
        ? portalChallengePointerSchema.parse(pointerDoc.data())
        : null;
      if (
        !doc.exists ||
        pointer?.clinicId !== session.clinicId ||
        pointer.sessionId !== session.id ||
        pointer.appointmentId !== session.appointmentId ||
        pointer.currentChallengeId !== parsed.data.challengeId
      )
        return null;
      const challenge = portalChallengeSchema.parse(doc.data());
      if (
        !this.sameSession(challenge, session) ||
        challenge.id !== parsed.data.challengeId ||
        challenge.sessionHash !== auth.ref.id ||
        challenge.configurationHash !== this.configurationHash ||
        challenge.peerE164 !== auth.scope.patient.whatsappE164 ||
        challenge.createdAt > now
      )
        return null;
      if (
        challenge.status !== 'PENDING' ||
        challenge.expiresAt <= now ||
        challenge.attempts >= PORTAL_OTP_MAX_ATTEMPTS
      ) {
        if (challenge.status === 'PENDING')
          tx.update(doc.ref, {
            status: challenge.expiresAt <= now ? 'EXPIRED' : 'FAILED',
          });
        return null;
      }
      const matched = matchesPortalVerificationDigest(
        portalVerificationDigest(this.pepper, challenge.id, parsed.data.code),
        challenge.codeDigest,
      );
      auth.apply();
      tx.update(doc.ref, {
        attempts: challenge.attempts + 1,
        status: matched
          ? 'VERIFIED'
          : challenge.attempts + 1 >= PORTAL_OTP_MAX_ATTEMPTS
            ? 'FAILED'
            : 'PENDING',
        verifiedAt: matched ? now : null,
      });
      if (!matched) return null;
      tx.update(auth.ref, { stepUpVerifiedAt: now });
      tx.create(
        this.db.doc(`clinics/${session.clinicId}/auditLogs/${randomUUID()}`),
        {
          clinicId: session.clinicId,
          actorType: 'PATIENT',
          actorUserId: null,
          action: 'PORTAL_VERIFICATION_SUCCEEDED',
          entityType: 'APPOINTMENT_PORTAL_SESSION',
          entityId: session.id,
          after: { challengeId: challenge.id },
          createdAt: now,
        },
      );
      return portalStepUpSchema.parse({
        verified: true,
        stepUpExpiresAt: new Date(
          Math.min(
            Date.parse(now) + PORTAL_STEP_UP_MINUTES * 60000,
            Date.parse(session.absoluteExpiresAt),
            Date.parse(auth.scope.grant.expiresAt),
            Date.parse(auth.scope.expiresAt),
          ),
        ).toISOString(),
      });
    });
    if (!result) throw portalError('PORTAL_VERIFICATION_INVALID', 403);
    return result;
  }
  /** Revalidate the actual verified challenge; timestamps alone are not mutation authority. */
  async requireStepUpWithin(
    tx: ConditionalTransaction,
    auth: Awaited<ReturnType<FirebasePortalSecurityService['authorizeWithin']>>,
  ) {
    const pointerDoc = await tx.get(
      this.pointer(auth.session.clinicId, auth.session.id),
    );
    const pointer = portalChallengePointerSchema.safeParse(pointerDoc.data());
    if (
      !pointer.success ||
      pointer.data.clinicId !== auth.session.clinicId ||
      pointer.data.sessionId !== auth.session.id ||
      pointer.data.appointmentId !== auth.session.appointmentId
    )
      throw portalError('PORTAL_STEP_UP_REQUIRED', 403);
    const challenge = portalChallengeSchema.safeParse(
      (await tx.get(this.challenge(pointer.data.currentChallengeId))).data(),
    );
    const now = this.now().toISOString();
    if (
      !challenge.success ||
      challenge.data.id !== pointer.data.currentChallengeId ||
      !this.sameSession(challenge.data, auth.session) ||
      challenge.data.sessionHash !== auth.ref.id ||
      challenge.data.status !== 'VERIFIED' ||
      challenge.data.configurationHash !== this.configurationHash ||
      challenge.data.peerE164 !== auth.scope.patient.whatsappE164 ||
      challenge.data.verifiedAt === null ||
      challenge.data.verifiedAt !== auth.session.stepUpVerifiedAt ||
      challenge.data.createdAt > challenge.data.verifiedAt ||
      challenge.data.verifiedAt > now ||
      Date.parse(challenge.data.verifiedAt) + PORTAL_STEP_UP_MINUTES * 60000 <=
        Date.parse(now)
    )
      throw portalError('PORTAL_STEP_UP_REQUIRED', 403);
  }
  private sameSession(
    challenge: z.infer<typeof portalChallengeSchema>,
    session: {
      id: string;
      clinicId: string;
      appointmentId: string;
      patientId: string;
      grantId: string;
    },
  ) {
    return (
      challenge.clinicId === session.clinicId &&
      challenge.appointmentId === session.appointmentId &&
      challenge.patientId === session.patientId &&
      challenge.sessionId === session.id &&
      challenge.grantId === session.grantId
    );
  }
  async authorizeJob(
    tx: ConditionalTransaction,
    job: OutboundJob,
    authority = job,
  ) {
    if (
      job.origin.type !== 'PORTAL_VERIFICATION' ||
      job.content.type !== 'AUTHENTICATION_TEMPLATE' ||
      job.actor !== null ||
      job.origin.challengeId !== job.content.challengeId
    )
      throw portalError('PORTAL_VERIFICATION_UNAVAILABLE', 503);
    const challenge = portalChallengeSchema.parse(
      (await tx.get(this.challenge(job.origin.challengeId))).data(),
    );
    const auth = await this.security.sessions.requireHashWithin(
      tx,
      challenge.sessionHash,
    );
    const pointer = portalChallengePointerSchema.parse(
      (
        await tx.get(this.pointer(challenge.clinicId, challenge.sessionId))
      ).data(),
    );
    if (
      !this.sameSession(challenge, auth.session) ||
      challenge.id !== job.origin.challengeId ||
      challenge.messageId !== authority.id ||
      challenge.clinicId !== job.clinicId ||
      challenge.conversationId !== job.conversationId ||
      pointer.clinicId !== challenge.clinicId ||
      pointer.sessionId !== challenge.sessionId ||
      pointer.appointmentId !== challenge.appointmentId ||
      pointer.currentChallengeId !== challenge.id ||
      challenge.status !== 'PENDING' ||
      challenge.attempts >= PORTAL_OTP_MAX_ATTEMPTS ||
      challenge.createdAt > this.now().toISOString() ||
      challenge.expiresAt <= this.now().toISOString() ||
      challenge.configurationHash !== this.configurationHash ||
      challenge.peerE164 !== auth.scope.patient.whatsappE164 ||
      challenge.peerE164 !== job.peerE164
    )
      throw portalError('PORTAL_VERIFICATION_UNAVAILABLE', 503);
    await this.security.sessions.grants.entitlements.assertFeatures(
      tx,
      job.clinicId,
      ['whatsapp'],
    );
    const selected = await this.templates.select(
      tx,
      job.clinicId,
      challenge.id,
      job.content,
    );
    const conversation = nativeConversationSchema.parse(
      (
        await tx.get(
          this.db.doc(
            `clinics/${job.clinicId}/conversations/${job.conversationId}`,
          ),
        )
      ).data(),
    );
    if (
      conversation.id !== job.conversationId ||
      conversation.clinicId !== job.clinicId ||
      conversation.patientId !== challenge.patientId ||
      conversation.whatsappPhoneNumberId !== job.phoneNumberId ||
      selected.connection.id !== job.connectionId ||
      selected.connection.revision !== job.connectionRevision ||
      selected.connection.providerAppId !== job.providerAppId ||
      selected.connection.phoneNumberId !== job.phoneNumberId ||
      job.automationEpoch !== null
    )
      throw portalError('PORTAL_VERIFICATION_UNAVAILABLE', 503);
    const code = this.vault.openPortalCode(
      job.clinicId,
      challenge.id,
      challenge,
    );
    if (
      !matchesPortalVerificationDigest(
        portalVerificationDigest(this.pepper, challenge.id, code),
        challenge.codeDigest,
      )
    )
      throw portalError('PORTAL_VERIFICATION_UNAVAILABLE', 503);
    return {
      ...selected,
      patient: auth.scope.patient,
      conversation,
      authenticationCode: code,
    };
  }
}
