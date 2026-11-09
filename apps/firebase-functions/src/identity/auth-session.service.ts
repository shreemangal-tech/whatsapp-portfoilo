import {
  createHash,
  randomBytes,
  randomUUID,
  timingSafeEqual,
} from 'node:crypto';
import type { Firestore } from 'firebase-admin/firestore';
import {
  conditionalTransaction,
  type ConditionalTransaction,
} from '@clinic/firestore';
import { Argon2PasswordHasher } from '@clinic/security';
import {
  authResponseSchema,
  loginInputSchema,
  type AuthResponse,
} from '@clinic/contracts';
import { z } from 'zod';
import { BackendError } from '../errors.js';
import {
  authSessionSchema,
  firebaseUidSchema,
  userRecordSchema,
  type UserRecord,
} from './identity-record.js';
import { requireAccountAccess } from './account-access.js';
import type { AuthTokenProvider } from './auth-token-provider.js';

export const REFRESH_COOKIE_NAME = 'clinic_refresh';
export const ACCESS_TTL_SECONDS = 900;
const REFRESH_TTL_MS = 30 * 24 * 60 * 60 * 1_000;
const tokenSchema = z.object({
  sessionId: z.uuid(),
  secret: z.string().regex(/^[A-Za-z0-9_-]{43}$/),
});
export const identityKey = (kind: 'email' | 'loginId', value: string) =>
  createHash('sha256')
    .update(JSON.stringify([kind, value.trim().toLowerCase()]))
    .digest('hex');
export const secretHash = (secret: string) =>
  createHash('sha256').update(secret).digest('hex');
export function authenticationFailed() {
  return new BackendError(
    401,
    'AUTHENTICATION_FAILED',
    'Authentication credentials are invalid.',
  );
}
function sameHash(left: string, right: string) {
  return (
    left.length === right.length &&
    timingSafeEqual(Buffer.from(left), Buffer.from(right))
  );
}
export function parseRefresh(value: string | undefined) {
  const [sessionId, secret, extra] = value?.split('.') ?? [];
  const result = tokenSchema.safeParse({ sessionId, secret });
  return extra === undefined && result.success ? result.data : null;
}
export interface SessionResult {
  public: AuthResponse;
  refreshToken: string;
  expiresAt: Date;
}

export class AuthSessionService {
  private readonly dummyHash: Promise<string>;
  constructor(
    private readonly db: Firestore,
    private readonly tokens: AuthTokenProvider,
    private readonly hasher = new Argon2PasswordHasher(),
    private readonly now = () => new Date(),
  ) {
    this.dummyHash = hasher.hash(randomBytes(32).toString('base64url'));
  }

  async login(raw: unknown): Promise<SessionResult> {
    const input = loginInputSchema.strict().safeParse(raw);
    if (!input.success)
      throw new BackendError(
        400,
        'INVALID_INPUT',
        'The request body is invalid.',
      );
    const identifier = input.data.identifier.trim().toLowerCase();
    const claims = await this.db.getAll(
      this.db.doc(`identityLookup/${identityKey('email', identifier)}`),
      this.db.doc(`identityLookup/${identityKey('loginId', identifier)}`),
    );
    const uids = new Set(
      claims
        .filter((doc) => doc.exists)
        .map((doc) => firebaseUidSchema.parse(doc.data()?.uid)),
    );
    const uid = uids.size === 1 ? [...uids][0] : undefined;
    const record =
      uid === undefined
        ? null
        : userRecordSchema.safeParse(
            (await this.db.doc(`users/${uid}`).get()).data(),
          );
    const inspected = record?.success === true ? record.data : null;
    const matched = await this.hasher.verifySafely(
      inspected?.passwordHash ?? (await this.dummyHash),
      input.data.password,
    );
    if (
      !matched ||
      inspected === null ||
      uid === undefined ||
      inspected.status !== 'ACTIVE' ||
      !this.matchesIdentifier(inspected, identifier)
    )
      throw authenticationFailed();
    const sessionId = randomUUID();
    const secret = randomBytes(32).toString('base64url');
    // Firebase IAM/token exchange happens outside the retryable DB callback.
    const token = await this.tokens.issue(uid, sessionId);
    const expiresAt = new Date(this.now().getTime() + REFRESH_TTL_MS);
    const current = await conditionalTransaction(this.db, async (tx) => {
      const currentClaims = await tx.getAll(
        ...claims.map((claim) => claim.ref),
      );
      const currentUids = new Set(
        currentClaims
          .filter((claim) => claim.exists)
          .map((claim) => firebaseUidSchema.parse(claim.data()?.uid)),
      );
      if (currentUids.size !== 1 || !currentUids.has(uid))
        throw authenticationFailed();
      const user = userRecordSchema.parse(
        (await tx.get(this.db.doc(`users/${uid}`))).data(),
      );
      const memberships = await requireAccountAccess(this.db, tx, uid, user);
      if (
        user.passwordHash !== inspected.passwordHash ||
        user.credentialVersion !== inspected.credentialVersion ||
        !this.matchesIdentifier(user, identifier)
      )
        throw authenticationFailed();
      const at = this.now().toISOString();
      tx.create(this.db.doc(`authSessions/${sessionId}`), {
        uid,
        userId: user.profile.id,
        credentialVersion: user.credentialVersion,
        refreshTokenHash: secretHash(secret),
        previousRefreshTokenHash: null,
        previousRotatedAt: null,
        createdAt: at,
        lastUsedAt: at,
        expiresAt: expiresAt.toISOString(),
        revokedAt: null,
      });
      this.audit(tx, uid, user, memberships, 'USER_LOGGED_IN', sessionId);
      return user;
    });
    return {
      public: authResponseSchema.parse({
        accessToken: token,
        expiresInSeconds: ACCESS_TTL_SECONDS,
        user: current.profile,
      }),
      refreshToken: `${sessionId}.${secret}`,
      expiresAt,
    };
  }

  async refresh(value: string | undefined): Promise<SessionResult> {
    const parsed = parseRefresh(value);
    if (parsed === null) throw authenticationFailed();
    const ref = this.db.doc(`authSessions/${parsed.sessionId}`);
    const inspected = authSessionSchema.safeParse((await ref.get()).data());
    if (
      !inspected.success ||
      !sameHash(inspected.data.refreshTokenHash, secretHash(parsed.secret)) ||
      inspected.data.revokedAt !== null ||
      new Date(inspected.data.expiresAt) <= this.now()
    )
      throw authenticationFailed();
    const token = await this.tokens.issue(inspected.data.uid, parsed.sessionId);
    const secret = randomBytes(32).toString('base64url');
    const user = await conditionalTransaction(this.db, async (tx) => {
      const session = authSessionSchema.parse((await tx.get(ref)).data());
      const current = userRecordSchema.parse(
        (await tx.get(this.db.doc(`users/${session.uid}`))).data(),
      );
      await requireAccountAccess(this.db, tx, session.uid, current);
      if (
        session.uid !== inspected.data.uid ||
        session.userId !== current.profile.id ||
        session.credentialVersion !== current.credentialVersion ||
        session.revokedAt !== null ||
        new Date(session.expiresAt) <= this.now() ||
        !sameHash(session.refreshTokenHash, secretHash(parsed.secret))
      )
        throw authenticationFailed();
      tx.update(ref, {
        refreshTokenHash: secretHash(secret),
        previousRefreshTokenHash: session.refreshTokenHash,
        previousRotatedAt: this.now().toISOString(),
        lastUsedAt: this.now().toISOString(),
      });
      return current;
    });
    return {
      public: authResponseSchema.parse({
        accessToken: token,
        expiresInSeconds: ACCESS_TTL_SECONDS,
        user: user.profile,
      }),
      refreshToken: `${parsed.sessionId}.${secret}`,
      expiresAt: new Date(inspected.data.expiresAt),
    };
  }

  async logout(value: string | undefined): Promise<void> {
    const parsed = parseRefresh(value);
    if (parsed === null) return;
    await conditionalTransaction(this.db, async (tx) => {
      const ref = this.db.doc(`authSessions/${parsed.sessionId}`);
      const session = authSessionSchema.safeParse((await tx.get(ref)).data());
      if (!session.success || session.data.revokedAt !== null) return;
      const hash = secretHash(parsed.secret);
      const previous = session.data.previousRefreshTokenHash;
      const recentPrevious =
        previous !== null &&
        session.data.previousRotatedAt !== null &&
        this.now().getTime() -
          new Date(session.data.previousRotatedAt).getTime() <=
          60_000 &&
        sameHash(previous, hash);
      if (!sameHash(session.data.refreshTokenHash, hash) && !recentPrevious)
        return;
      tx.update(ref, { revokedAt: this.now().toISOString() });
    });
  }

  async changeRequiredPassword(
    uid: string,
    sessionId: string,
    password: string,
  ) {
    const input = z.string().min(12).max(128).safeParse(password);
    if (!input.success)
      throw new BackendError(
        400,
        'INVALID_INPUT',
        'The request body is invalid.',
      );
    const userRef = this.db.doc(`users/${firebaseUidSchema.parse(uid)}`);
    const inspected = userRecordSchema.parse((await userRef.get()).data());
    if (await this.hasher.verifySafely(inspected.passwordHash ?? '', password))
      throw new BackendError(
        400,
        'PASSWORD_MUST_DIFFER',
        'Choose a password different from the temporary password.',
      );
    const hash = await this.hasher.hash(password);
    await conditionalTransaction(this.db, async (tx) => {
      const user = userRecordSchema.parse((await tx.get(userRef)).data());
      const sessionRef = this.db.doc(
        `authSessions/${z.uuid().parse(sessionId)}`,
      );
      const session = authSessionSchema.parse(
        (await tx.get(sessionRef)).data(),
      );
      const memberships = await requireAccountAccess(this.db, tx, uid, user);
      if (
        session.uid !== uid ||
        session.userId !== user.profile.id ||
        session.revokedAt !== null ||
        new Date(session.expiresAt) <= this.now() ||
        session.credentialVersion !== user.credentialVersion ||
        user.passwordHash !== inspected.passwordHash
      )
        throw authenticationFailed();
      if (!user.profile.mustChangePassword)
        throw new BackendError(
          409,
          'PASSWORD_CHANGE_NOT_REQUIRED',
          'A temporary-password change is not required for this account.',
        );
      const version = user.credentialVersion + 1;
      tx.update(userRef, {
        profile: { ...user.profile, mustChangePassword: false },
        passwordHash: hash,
        credentialVersion: version,
      });
      tx.update(sessionRef, { credentialVersion: version });
      this.audit(
        tx,
        uid,
        user,
        memberships,
        'STAFF_PASSWORD_CHANGED',
        sessionId,
      );
    });
    return { message: 'Password changed successfully.' };
  }

  private matchesIdentifier(user: UserRecord, identifier: string): boolean {
    return [user.profile.email, user.profile.loginId].some(
      (value) => value !== null && value.trim().toLowerCase() === identifier,
    );
  }

  private audit(
    tx: ConditionalTransaction,
    uid: string,
    user: UserRecord,
    clinics: string[],
    action: string,
    sessionId: string,
  ) {
    for (const clinicId of clinics)
      tx.create(this.db.doc(`clinics/${clinicId}/auditLogs/${randomUUID()}`), {
        actorType: 'USER',
        actorUserId: user.profile.id,
        action,
        entityType: 'USER',
        entityId: user.profile.id,
        createdAt: this.now().toISOString(),
        metadata: { sessionId, uid },
      });
  }
}
