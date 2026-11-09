import { randomBytes, randomUUID } from 'node:crypto';
import type { Firestore } from 'firebase-admin/firestore';
import {
  conditionalTransaction,
  type ConditionalTransaction,
} from '@clinic/firestore';
import type { SecretBox } from '@clinic/security';
import { Argon2PasswordHasher } from '@clinic/security';
import { z } from 'zod';
import { BackendError } from '../errors.js';
import { identityKey, secretHash } from './auth-session.service.js';
import {
  firebaseUidSchema,
  membershipRecordSchema,
  userRecordSchema,
  type UserRecord,
} from './identity-record.js';

export const credentialPurposeSchema = z.enum(['activation', 'reset']);
type Purpose = z.infer<typeof credentialPurposeSchema>;
export const credentialTokenSchema = z.object({
  uid: firebaseUidSchema,
  purpose: credentialPurposeSchema,
  email: z.email(),
  credentialVersion: z.number().int().nonnegative(),
  expiresAt: z.iso.datetime(),
  usedAt: z.iso.datetime().nullable(),
});
export const credentialMailSchema = z.object({
  uid: firebaseUidSchema,
  purpose: credentialPurposeSchema,
  ciphertext: z.string().nullable(),
  status: z.enum(['PENDING', 'SENDING', 'SENT', 'FAILED', 'SUPERSEDED']),
  attempts: z.number().int().nonnegative(),
  leaseId: z.uuid().nullable(),
  leaseUntil: z.iso.datetime().nullable(),
  nextAttemptAt: z.iso.datetime(),
  expiresAt: z.iso.datetime(),
  failureCode: z.string().nullable(),
});

export class OwnerCredentialsService {
  constructor(
    private readonly db: Firestore,
    private readonly box: SecretBox | null,
    private readonly hasher = new Argon2PasswordHasher(),
    private readonly now = () => new Date(),
  ) {}

  async request(purpose: Purpose, email: string): Promise<{ message: string }> {
    const box = this.box;
    if (box === null)
      throw new BackendError(
        503,
        'MAIL_PROVIDER_NOT_CONFIGURED',
        'Account email is not configured.',
      );
    const normalized = z.email().max(254).parse(email.trim().toLowerCase());
    const raw = randomBytes(32).toString('base64url');
    const digest = secretHash(raw);
    const tokenRef = this.db.doc(`ownerCredentialTokens/${digest}`);
    const now = this.now();
    await conditionalTransaction(this.db, async (tx) => {
      const claim = await tx.get(
        this.db.doc(`identityLookup/${identityKey('email', normalized)}`),
      );
      if (!claim.exists) return;
      const uid = firebaseUidSchema.parse(claim.data()?.uid);
      const userDoc = await tx.get(this.db.doc(`users/${uid}`));
      const user = userRecordSchema.safeParse(userDoc.data());
      if (
        !user.success ||
        user.data.profile.email !== normalized ||
        !eligibleOwnerCredential(purpose, user.data)
      )
        return;
      const owners = await ownerClinicIds(this.db, tx, uid, user.data);
      if (!owners.length) return;
      const gateRef = this.db.doc(`ownerCredentialGates/${uid}`);
      const gate = await tx.get(gateRef);
      const current: unknown = gate.data()?.[purpose];
      if (
        purpose === 'activation' &&
        typeof current === 'string' &&
        /^[a-f0-9]{64}$/.test(current)
      ) {
        const previous = await tx.get(this.db.doc(`credentialMail/${current}`));
        const job = credentialMailSchema.safeParse(previous.data());
        const createdAt: unknown = previous.data()?.createdAt;
        if (
          job.success &&
          ['PENDING', 'SENDING', 'SENT'].includes(job.data.status) &&
          typeof createdAt === 'string' &&
          Date.parse(createdAt) > now.getTime() - 60_000 &&
          Date.parse(job.data.expiresAt) > now.getTime()
        )
          return;
      }
      const expiresAt = new Date(
        now.getTime() + (purpose === 'activation' ? 24 : 1) * 3_600_000,
      ).toISOString();
      tx.set(gateRef, { ...gate.data(), [purpose]: digest });
      tx.create(tokenRef, {
        uid,
        purpose,
        email: normalized,
        credentialVersion: user.data.credentialVersion,
        expiresAt,
        usedAt: null,
      });
      // The token is only recoverable from an authenticated encrypted mail payload.
      tx.create(this.db.doc(`credentialMail/${digest}`), {
        uid,
        purpose,
        ciphertext: box.seal(
          JSON.stringify({
            email: normalized,
            name: user.data.profile.name,
            token: raw,
            purpose,
          }),
          digest,
        ),
        status: 'PENDING',
        attempts: 0,
        leaseId: null,
        leaseUntil: null,
        nextAttemptAt: now.toISOString(),
        expiresAt,
        failureCode: null,
        createdAt: now.toISOString(),
      });
    });
    return {
      message:
        purpose === 'activation'
          ? 'If an eligible owner account exists, an activation email has been sent.'
          : 'If an eligible account exists, a reset link has been sent.',
    };
  }

  async confirm(
    purpose: Purpose,
    raw: string,
    password: string,
  ): Promise<{ message: string }> {
    const valid = z.string().min(32).max(512).safeParse(raw);
    const pass = z.string().min(12).max(128).safeParse(password);
    if (!valid.success || !pass.success)
      throw new BackendError(
        400,
        'INVALID_INPUT',
        'The request body is invalid.',
      );
    const hash = await this.hasher.hash(password);
    const digest = secretHash(raw);
    const invalid = () =>
      new BackendError(
        409,
        purpose === 'activation'
          ? 'OWNER_ACTIVATION_INVALID'
          : 'PASSWORD_RESET_INVALID',
        purpose === 'activation'
          ? 'The activation link is invalid or expired.'
          : 'The password reset link is invalid or expired.',
      );
    await conditionalTransaction(this.db, async (tx) => {
      const tokenRef = this.db.doc(`ownerCredentialTokens/${digest}`);
      const tokenDoc = await tx.get(tokenRef);
      const token = credentialTokenSchema.safeParse(tokenDoc.data());
      if (
        !token.success ||
        token.data.purpose !== purpose ||
        token.data.usedAt !== null ||
        Date.parse(token.data.expiresAt) <= this.now().getTime()
      )
        throw invalid();
      const { uid } = token.data;
      const [userDoc, gateDoc, claimDoc] = await tx.getAll(
        this.db.doc(`users/${uid}`),
        this.db.doc(`ownerCredentialGates/${uid}`),
        this.db.doc(`identityLookup/${identityKey('email', token.data.email)}`),
      );
      const user = userRecordSchema.safeParse(userDoc?.data());
      if (
        !user.success ||
        !userDoc ||
        !gateDoc ||
        claimDoc?.data()?.uid !== uid ||
        gateDoc.data()?.[purpose] !== digest ||
        !eligibleOwnerCredential(purpose, user.data) ||
        user.data.profile.email !== token.data.email ||
        user.data.credentialVersion !== token.data.credentialVersion
      )
        throw invalid();
      const owners = await ownerClinicIds(this.db, tx, uid, user.data);
      if (!owners.length) throw invalid();
      const at = this.now().toISOString();
      tx.update(tokenRef, { usedAt: at });
      tx.update(userDoc.ref, {
        status: 'ACTIVE',
        passwordHash: hash,
        credentialVersion: user.data.credentialVersion + 1,
        emailVerifiedAt:
          purpose === 'activation' ? at : user.data.emailVerifiedAt,
        profile: { ...user.data.profile, mustChangePassword: false },
      });
      // Credential version invalidates every old session and every sibling link.
      tx.set(gateDoc.ref, { activation: null, reset: null });
      for (const clinicId of owners)
        tx.create(
          this.db.doc(`clinics/${clinicId}/auditLogs/${randomUUID()}`),
          {
            action:
              purpose === 'activation'
                ? 'OWNER_ACCOUNT_ACTIVATED'
                : 'OWNER_PASSWORD_RESET',
            actorUserId: user.data.profile.id,
            entityType: 'USER',
            entityId: user.data.profile.id,
            createdAt: at,
            metadata: { activeSessionsRevoked: true },
          },
        );
    });
    return {
      message:
        purpose === 'activation'
          ? 'Your owner account is active. You can now sign in.'
          : 'Your password has been reset. Sign in with your new password.',
    };
  }
}
export function eligibleOwnerCredential(
  purpose: Purpose,
  user: UserRecord,
): boolean {
  return (
    user.profile.email !== null &&
    (purpose === 'activation'
      ? user.status === 'PENDING_VERIFICATION'
      : user.status === 'ACTIVE' && user.emailVerifiedAt !== null)
  );
}
export async function ownerClinicIds(
  db: Firestore,
  tx: Pick<ConditionalTransaction, 'getAll'>,
  uid: string,
  user: UserRecord,
): Promise<string[]> {
  const docs = user.membershipClinics.length
    ? await tx.getAll(
        ...user.membershipClinics.map((id) =>
          db.doc(`clinics/${id}/members/${uid}`),
        ),
      )
    : [];
  return docs
    .filter((doc) => {
      const member = membershipRecordSchema.safeParse(doc.data());
      return (
        member.success &&
        member.data.status === 'ACTIVE' &&
        member.data.role === 'OWNER' &&
        member.data.userId === user.profile.id
      );
    })
    .map((doc) => doc.ref.parent.parent?.id)
    .filter((id): id is string => id !== undefined);
}
