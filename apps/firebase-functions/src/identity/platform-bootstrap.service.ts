import { createHmac, randomUUID, timingSafeEqual } from 'node:crypto';
import type { Auth } from 'firebase-admin/auth';
import type { Firestore } from 'firebase-admin/firestore';
import { conditionalTransaction } from '@clinic/firestore';
import { Argon2PasswordHasher } from '@clinic/security';
import { bootstrapPlatformOwnerSchema } from '@clinic/contracts';
import { z } from 'zod';
import { BackendError } from '../errors.js';
import { identityKey } from './auth-session.service.js';
import { userRecordSchema } from './identity-record.js';

const setupSchema = z.object({
  uid: z.uuid(),
  fingerprint: z.string().regex(/^[a-f0-9]{64}$/),
  status: z.enum(['PENDING', 'ACTIVE']),
});
export class PlatformBootstrapService {
  constructor(
    private readonly db: Firestore,
    private readonly auth: Auth,
    private readonly bootstrapToken: string | undefined,
    private readonly hasher = new Argon2PasswordHasher(),
  ) {}

  async bootstrap(
    supplied: string | undefined,
    raw: unknown,
  ): Promise<{ userId: string }> {
    const expected = this.bootstrapToken;
    if (
      !expected ||
      expected.length < 32 ||
      !supplied ||
      Buffer.byteLength(supplied) !== Buffer.byteLength(expected) ||
      !timingSafeEqual(Buffer.from(supplied), Buffer.from(expected))
    )
      throw new BackendError(
        403,
        'PLATFORM_BOOTSTRAP_DENIED',
        'Platform bootstrap is not authorized.',
      );
    const parsed = bootstrapPlatformOwnerSchema.strict().safeParse(raw);
    if (!parsed.success)
      throw new BackendError(
        400,
        'INVALID_INPUT',
        'The request body is invalid.',
      );
    const input = {
      ...parsed.data,
      email: parsed.data.email.trim().toLowerCase(),
    };
    const fingerprint = createHmac('sha256', expected)
      .update(JSON.stringify(input))
      .digest('hex');
    const passwordHash = await this.hasher.hash(input.password);
    const proposedUid = randomUUID();
    const setupRef = this.db.doc('system/platformBootstrap');
    const identityRef = this.db.doc(
      `identityLookup/${identityKey('email', input.email)}`,
    );
    const uid = await conditionalTransaction(this.db, async (tx) => {
      const existing = await tx.get(setupRef);
      if (existing.exists) {
        const setup = setupSchema.parse(existing.data());
        if (setup.status === 'ACTIVE' || setup.fingerprint !== fingerprint)
          throw new BackendError(
            409,
            'PLATFORM_ALREADY_BOOTSTRAPPED',
            'The first Platform Owner already exists or is being provisioned.',
          );
        return setup.uid;
      }
      const owners = await tx.query(
        this.db
          .collection('users')
          .where('profile.platformRole', '==', 'PLATFORM_OWNER')
          .limit(1),
        setupRef,
      );
      if (!owners.empty)
        throw new BackendError(
          409,
          'PLATFORM_ALREADY_BOOTSTRAPPED',
          'The first Platform Owner already exists.',
        );
      const [emailClaim, loginClaim, user] = await tx.getAll(
        identityRef,
        this.db.doc(`identityLookup/${identityKey('loginId', input.email)}`),
        this.db.doc(`users/${proposedUid}`),
      );
      if (!emailClaim || !loginClaim || !user)
        throw new BackendError(
          503,
          'AUTH_PROVIDER_UNAVAILABLE',
          'Identity storage is unavailable.',
        );
      if (emailClaim.exists || loginClaim.exists || user.exists)
        throw new BackendError(
          409,
          'PLATFORM_OWNER_CONFLICT',
          'The Platform Owner identity is already registered.',
        );
      tx.create(setupRef, {
        uid: proposedUid,
        fingerprint,
        status: 'PENDING',
        createdAt: new Date().toISOString(),
      });
      tx.create(identityRef, { uid: proposedUid });
      tx.create(user.ref, {
        profile: {
          id: proposedUid,
          email: input.email,
          loginId: null,
          name: input.name,
          mustChangePassword: false,
          platformRole: null,
        },
        status: 'PENDING_VERIFICATION',
        validAfterSeconds: 0,
        credentialVersion: 0,
        passwordHash,
        emailVerifiedAt: null,
        membershipClinics: [],
      });
      return proposedUid;
    });
    // External identity provisioning is outside retries. A failed attempt stays
    // inaccessible and the same authenticated input can resume the durable saga.
    try {
      let identity;
      try {
        identity = await this.auth.getUser(uid);
      } catch (error: unknown) {
        if (!(
          typeof error === 'object' &&
          error !== null &&
          'code' in error &&
          error.code === 'auth/user-not-found'
        ))
          throw error;
        try {
          identity = await this.auth.createUser({
            uid,
            email: input.email,
            displayName: input.name,
          });
        } catch (createError: unknown) {
          if (!(
            typeof createError === 'object' &&
            createError !== null &&
            'code' in createError &&
            createError.code === 'auth/uid-already-exists'
          ))
            throw createError;
          identity = await this.auth.getUser(uid);
        }
      }
      if (
        identity.uid !== uid ||
        identity.email?.toLowerCase() !== input.email ||
        identity.disabled
      )
        throw new Error('IDENTITY_PROVISIONING_CONFLICT');
    } catch {
      throw new BackendError(
        503,
        'AUTH_PROVIDER_UNAVAILABLE',
        'Identity provisioning could not finish. Retry with the same input.',
      );
    }
    await conditionalTransaction(this.db, async (tx) => {
      const [setupDoc, userDoc, claimDoc] = await tx.getAll(
        setupRef,
        this.db.doc(`users/${uid}`),
        identityRef,
      );
      if (!setupDoc || !userDoc || !claimDoc)
        throw new BackendError(
          503,
          'AUTH_PROVIDER_UNAVAILABLE',
          'Identity storage is unavailable.',
        );
      const setup = setupSchema.parse(setupDoc.data());
      const user = userRecordSchema.parse(userDoc.data());
      if (
        setup.uid !== uid ||
        setup.fingerprint !== fingerprint ||
        claimDoc.data()?.uid !== uid ||
        user.profile.id !== uid ||
        user.profile.email !== input.email
      )
        throw new BackendError(
          409,
          'PLATFORM_OWNER_CONFLICT',
          'The Platform Owner identity changed during provisioning.',
        );
      if (setup.status === 'ACTIVE') return;
      if (
        user.status !== 'PENDING_VERIFICATION' ||
        user.profile.platformRole !== null
      )
        throw new BackendError(
          409,
          'PLATFORM_OWNER_CONFLICT',
          'The pending identity cannot be activated.',
        );
      tx.update(userDoc.ref, {
        status: 'ACTIVE',
        profile: { ...user.profile, platformRole: 'PLATFORM_OWNER' },
      });
      tx.update(setupRef, {
        status: 'ACTIVE',
        completedAt: new Date().toISOString(),
      });
      tx.create(this.db.doc(`platformAuditLogs/${randomUUID()}`), {
        action: 'PLATFORM_OWNER_BOOTSTRAPPED',
        actorUserId: uid,
        entityType: 'USER',
        entityId: uid,
        createdAt: new Date().toISOString(),
      });
    });
    return { userId: uid };
  }
}
