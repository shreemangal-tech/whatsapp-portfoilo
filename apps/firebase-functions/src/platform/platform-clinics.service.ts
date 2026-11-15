import { randomUUID } from 'node:crypto';
import type { Firestore } from 'firebase-admin/firestore';
import {
  conditionalTransaction,
  type ConditionalTransaction,
} from '@clinic/firestore';
import { z } from 'zod';
import {
  provisionClinicSchema,
  provisionedClinicSchema,
  platformClinicSchema,
  ownerInvitationSchema,
  updateOwnerInvitationEmailSchema,
  updatePlatformClinicStatusSchema,
} from '@clinic/contracts';
import { BackendError } from '../errors.js';
import type { FirebaseAccessService } from '../identity/access.service.js';
import { type FirebaseActor } from '../identity/access.service.js';
import { identityKey } from '../identity/auth-session.service.js';
import { credentialMailSchema } from '../identity/owner-credentials.service.js';
import {
  userRecordSchema,
  membershipRecordSchema,
} from '../identity/identity-record.js';
import { clinicRecordSchema, onboardingRecordSchema } from './clinic-record.js';
import type { ClinicOnboardingService } from './clinic-onboarding.service.js';

const invalid = () =>
  new BackendError(400, 'INVALID_INPUT', 'The request body is invalid.');
const unavailable = () =>
  new BackendError(
    409,
    'OWNER_INVITATION_NOT_AVAILABLE',
    'This clinic does not have a pending owner invitation.',
  );
export class PlatformClinicsService {
  constructor(
    private readonly db: Firestore,
    private readonly access: FirebaseAccessService,
    private readonly onboarding: ClinicOnboardingService,
    private readonly now = () => new Date(),
  ) {}

  async provision(actor: FirebaseActor, raw: unknown) {
    const parsed = provisionClinicSchema
      .extend({
        clinic: provisionClinicSchema.shape.clinic
          .extend({
            slug: provisionClinicSchema.shape.clinic.shape.slug.unwrap(),
          })
          .strict(),
        owner: provisionClinicSchema.shape.owner.strict(),
      })
      .strict()
      .safeParse(raw);
    if (!parsed.success) throw invalid();
    const input = parsed.data;
    const email = input.owner.email.trim().toLowerCase();
    const clinicId = randomUUID();
    const uid = randomUUID();
    const at = this.now().toISOString();
    await conditionalTransaction(this.db, async (tx) => {
      await this.access.requirePlatformOwner(actor, tx);
      const slugRef = this.db.doc(`clinicSlugs/${input.clinic.slug}`);
      const emailRef = this.db.doc(
        `identityLookup/${identityKey('email', email)}`,
      );
      const refs = [
        slugRef,
        emailRef,
        this.db.doc(`identityLookup/${identityKey('loginId', email)}`),
        this.db.doc(`clinics/${clinicId}`),
        this.db.doc(`users/${uid}`),
      ];
      const claims = await tx.getAll(...refs);
      if (claims.some((doc) => doc.exists))
        throw new BackendError(
          409,
          'PLATFORM_CLINIC_OR_OWNER_CONFLICT',
          'The clinic slug or owner email is already in use.',
        );
      tx.create(slugRef, { clinicId });
      tx.create(emailRef, { uid });
      tx.create(this.db.doc(`clinics/${clinicId}`), {
        ...input.clinic,
        id: clinicId,
        status: 'ACTIVE',
        deletedAt: null,
        ownerUids: [uid],
        entitlementMode: 'RESTRICTED',
        phone: null,
        email: null,
        addressLine1: null,
        addressLine2: null,
        city: null,
        state: null,
        postalCode: null,
        country: null,
        latitude: null,
        longitude: null,
        defaultBookingHorizonDays: 60,
        defaultLeadTimeMinutes: 60,
        reminder24HourEnabled: true,
        reminder2HourEnabled: false,
        openingHours: [],
        createdAt: at,
        updatedAt: at,
        whatsappStatus: null,
      });
      tx.create(this.db.doc(`users/${uid}`), {
        profile: {
          id: uid,
          email,
          loginId: null,
          name: input.owner.name,
          mustChangePassword: false,
          platformRole: null,
        },
        status: 'PENDING_VERIFICATION',
        passwordHash: null,
        emailVerifiedAt: null,
        validAfterSeconds: 0,
        credentialVersion: 0,
        membershipClinics: [clinicId],
      });
      tx.create(this.db.doc(`clinics/${clinicId}/members/${uid}`), {
        id: randomUUID(),
        userId: uid,
        role: 'OWNER',
        status: 'ACTIVE',
        overrides: [],
        doctorId: null,
        createdAt: at,
      });
      tx.create(
        this.db.doc(`clinicOnboarding/${clinicId}`),
        this.newJob(clinicId, uid, email),
      );
      this.audit(tx, actor, clinicId, 'PLATFORM_CLINIC_PROVISIONED', clinicId, {
        ownerUserId: uid,
        clinicName: input.clinic.name,
      });
    });
    await this.onboarding.run(clinicId);
    const invitation = await this.invitation(clinicId, uid, email);
    return provisionedClinicSchema.parse({
      clinicId,
      clinicName: input.clinic.name,
      ownerEmail: email,
      ownerUserId: uid,
      activationEmailSent: invitation.status === 'SENT',
      activationEmailStatus: invitation.status,
      activationEmailAttemptedAt: invitation.attemptedAt,
    });
  }

  async list(actor: FirebaseActor) {
    await this.access.requirePlatformOwner(actor);
    const docs = await this.db
      .collection('clinics')
      .where('deletedAt', '==', null)
      .get();
    const result = await Promise.all(
      docs.docs.map((doc) => this.project(doc.data())),
    );
    await this.access.requirePlatformOwner(actor);
    return result.sort(
      (a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id),
    );
  }

  async updateStatus(actor: FirebaseActor, clinicId: string, raw: unknown) {
    if (!z.uuid().safeParse(clinicId).success) throw invalid();
    const parsed = updatePlatformClinicStatusSchema.safeParse(raw);
    if (!parsed.success) throw invalid();
    await conditionalTransaction(this.db, async (tx) => {
      await this.access.requirePlatformOwner(actor, tx);
      const ref = this.db.doc(`clinics/${clinicId}`);
      const snapshot = await tx.get(ref);
      if (!snapshot.exists || snapshot.data()?.purgeJobId !== undefined)
        throw new BackendError(404, 'NOT_FOUND', 'The clinic was not found.');
      const clinic = clinicRecordSchema.parse(snapshot.data());
      if (clinic.deletedAt !== null && parsed.data.status === 'ACTIVE')
        throw new BackendError(
          409,
          'CLINIC_DELETED',
          'Restore this deleted clinic before activating it.',
        );
      tx.update(ref, {
        status: parsed.data.status,
        updatedAt: this.now().toISOString(),
      });
      this.audit(
        tx,
        actor,
        clinicId,
        'PLATFORM_CLINIC_STATUS_UPDATED',
        clinicId,
        { beforeStatus: clinic.status, status: parsed.data.status },
      );
    });
    return this.project(
      (await this.db.doc(`clinics/${clinicId}`).get()).data(),
    );
  }

  async resend(actor: FirebaseActor, clinicId: string) {
    const pending = await conditionalTransaction(this.db, async (tx) => {
      const owner = await this.pendingOwner(tx, actor, clinicId);
      tx.set(
        this.db.doc(`clinicOnboarding/${clinicId}`),
        this.newJob(clinicId, owner.uid, owner.email),
      );
      this.audit(
        tx,
        actor,
        clinicId,
        'PLATFORM_OWNER_INVITATION_RETRIED',
        owner.userId,
        {},
        'USER',
      );
      return owner;
    });
    await this.onboarding.run(clinicId);
    return this.invitation(clinicId, pending.uid, pending.email);
  }

  async correctEmail(actor: FirebaseActor, clinicId: string, raw: unknown) {
    const parsed = updateOwnerInvitationEmailSchema.safeParse(raw);
    if (!parsed.success) throw invalid();
    const email = parsed.data.email.trim().toLowerCase();
    const pending = await conditionalTransaction(this.db, async (tx) => {
      const owner = await this.pendingOwner(tx, actor, clinicId);
      const oldRef = this.db.doc(
        `identityLookup/${identityKey('email', owner.email)}`,
      );
      const newRef = this.db.doc(
        `identityLookup/${identityKey('email', email)}`,
      );
      const [old, current, alias] = await tx.getAll(
        oldRef,
        newRef,
        this.db.doc(`identityLookup/${identityKey('loginId', email)}`),
      );
      if (
        old?.data()?.uid !== owner.uid ||
        (current?.exists && current.data()?.uid !== owner.uid) ||
        (alias?.exists && alias.data()?.uid !== owner.uid)
      )
        throw new BackendError(
          409,
          'OWNER_EMAIL_ALREADY_IN_USE',
          'This email address is already in use.',
        );
      if (oldRef.path !== newRef.path) tx.delete(oldRef);
      tx.set(newRef, { uid: owner.uid });
      tx.update(this.db.doc(`users/${owner.uid}`), {
        profile: { ...owner.profile, email },
        credentialVersion: owner.credentialVersion + 1,
      });
      tx.set(this.db.doc(`ownerCredentialGates/${owner.uid}`), {
        activation: null,
        reset: null,
      });
      tx.set(
        this.db.doc(`clinicOnboarding/${clinicId}`),
        this.newJob(clinicId, owner.uid, email),
      );
      this.audit(
        tx,
        actor,
        clinicId,
        'PLATFORM_OWNER_INVITATION_EMAIL_UPDATED',
        owner.userId,
        { previousEmail: owner.email, email },
        'USER',
      );
      return owner;
    });
    await this.onboarding.run(clinicId);
    return this.invitation(clinicId, pending.uid, email);
  }

  private async pendingOwner(
    tx: ConditionalTransaction,
    actor: FirebaseActor,
    clinicId: string,
  ) {
    if (!z.uuid().safeParse(clinicId).success) throw invalid();
    await this.access.requirePlatformOwner(actor, tx);
    const clinic = clinicRecordSchema.safeParse(
      (await tx.get(this.db.doc(`clinics/${clinicId}`))).data(),
    );
    if (!clinic.success || clinic.data.deletedAt !== null) throw unavailable();
    // The owner index is written only by server membership mutations and fenced with the clinic.
    for (const uid of clinic.data.ownerUids) {
      const [userDoc, memberDoc] = await tx.getAll(
        this.db.doc(`users/${uid}`),
        this.db.doc(`clinics/${clinicId}/members/${uid}`),
      );
      const user = userRecordSchema.safeParse(userDoc?.data());
      const member = membershipRecordSchema.safeParse(memberDoc?.data());
      if (
        user.success &&
        member.success &&
        user.data.profile.email !== null &&
        user.data.status === 'PENDING_VERIFICATION' &&
        member.data.userId === user.data.profile.id &&
        member.data.role === 'OWNER' &&
        member.data.status === 'ACTIVE'
      )
        return {
          uid,
          email: user.data.profile.email,
          userId: user.data.profile.id,
          profile: user.data.profile,
          credentialVersion: user.data.credentialVersion,
        };
    }
    throw unavailable();
  }
  private newJob(clinicId: string, uid: string, email: string) {
    return {
      clinicId,
      uid,
      email,
      status: 'PENDING',
      attempts: 0,
      leaseId: null,
      leaseUntil: null,
      nextAttemptAt: this.now().toISOString(),
      failureCode: null,
      attemptedAt: null,
    };
  }
  private async invitation(clinicId: string, uid: string, email: string) {
    const [gate, jobDoc] = await this.db.getAll(
      this.db.doc(`ownerCredentialGates/${uid}`),
      this.db.doc(`clinicOnboarding/${clinicId}`),
    );
    const digest: unknown = gate?.data()?.activation;
    const mailDoc =
      typeof digest === 'string' && /^[a-f0-9]{64}$/.test(digest)
        ? await this.db.doc(`credentialMail/${digest}`).get()
        : null;
    const mail = credentialMailSchema.safeParse(mailDoc?.data());
    const job = onboardingRecordSchema.safeParse(jobDoc?.data());
    const attemptedAt: unknown = mailDoc?.data()?.attemptedAt;
    const onboardingFailed =
      jobDoc?.exists === true &&
      (!job.success || job.data.failureCode !== null);
    const status = onboardingFailed
      ? 'FAILED'
      : mail.success && mail.data.uid === uid
        ? mail.data.status === 'SENT'
          ? 'SENT'
          : ['FAILED', 'SUPERSEDED'].includes(mail.data.status)
            ? 'FAILED'
            : 'PENDING'
        : 'PENDING';
    return ownerInvitationSchema.parse({
      clinicId,
      ownerEmail: email,
      status,
      attemptedAt:
        typeof attemptedAt === 'string'
          ? attemptedAt
          : job.success
            ? job.data.attemptedAt
            : null,
    });
  }
  private async project(raw: unknown) {
    const clinic = clinicRecordSchema.parse(raw);
    const owners = [];
    for (const uid of clinic.ownerUids) {
      const [userDoc, memberDoc] = await this.db.getAll(
        this.db.doc(`users/${uid}`),
        this.db.doc(`clinics/${clinic.id}/members/${uid}`),
      );
      const user = userRecordSchema.safeParse(userDoc?.data());
      const member = membershipRecordSchema.safeParse(memberDoc?.data());
      if (
        user.success &&
        member.success &&
        member.data.userId === user.data.profile.id &&
        member.data.status === 'ACTIVE' &&
        member.data.role === 'OWNER'
      )
        owners.push({ uid, user: user.data });
    }
    const owner = owners[0];
    const email = owner?.user.profile.email;
    const invitation =
      owner && email
        ? await this.invitation(clinic.id, owner.uid, email)
        : null;
    return platformClinicSchema.parse({
      id: clinic.id,
      name: clinic.name,
      slug: clinic.slug,
      status: clinic.status,
      timezone: clinic.timezone,
      currency: clinic.currency,
      ownerCount: owners.length,
      ownerEmail: email ?? null,
      ownerStatus:
        owner?.user.status === 'INACTIVE'
          ? 'DISABLED'
          : (owner?.user.status ?? null),
      invitationStatus: invitation?.status ?? null,
      invitationLastAttemptAt: invitation?.attemptedAt ?? null,
      whatsappStatus: clinic.whatsappStatus,
    });
  }
  private audit(
    tx: ConditionalTransaction,
    actor: FirebaseActor,
    clinicId: string,
    action: string,
    entityId: string,
    metadata: Record<string, unknown>,
    entityType: 'CLINIC' | 'USER' = 'CLINIC',
  ) {
    tx.create(this.db.doc(`clinics/${clinicId}/auditLogs/${randomUUID()}`), {
      actorUserId: actor.user.id,
      action,
      entityType,
      entityId,
      metadata,
      createdAt: this.now().toISOString(),
    });
  }
}
