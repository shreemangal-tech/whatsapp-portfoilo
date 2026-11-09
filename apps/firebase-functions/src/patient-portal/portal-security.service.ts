import { timingSafeEqual } from 'node:crypto';
import {
  conditionalTransaction,
  type ConditionalTransaction,
} from '@clinic/firestore';
import {
  createPortalCredential,
  hashPortalCredential,
  PORTAL_CSRF_MINUTES,
  PORTAL_STEP_UP_MINUTES,
} from '@clinic/security';
import { portalCsrfSchema, portalTokenSchema } from '@clinic/contracts';
import { portalError } from './portal-records.js';
import type { FirebasePortalSessionService } from './portal-sessions.service.js';

export class FirebasePortalSecurityService {
  constructor(readonly sessions: FirebasePortalSessionService) {}
  assertOrigin(origin: unknown) {
    if (origin !== this.sessions.grants.origin)
      throw portalError('PORTAL_SECURITY_REQUIRED', 403);
  }
  async logout(input: {
    sessionToken: unknown;
    origin: unknown;
    contentType: unknown;
    csrfToken: unknown;
  }) {
    return conditionalTransaction(this.sessions.grants.db, async (tx) => {
      const auth = await this.authorizeWithin(tx, {
        ...input,
        requireStepUp: false,
      });
      auth.apply();
      tx.update(auth.ref, {
        revokedAt: this.sessions.grants.now().toISOString(),
      });
    });
  }
  async csrf(sessionToken: unknown, origin: unknown) {
    this.assertOrigin(origin);
    return conditionalTransaction(this.sessions.grants.db, async (tx) => {
      const auth = await this.sessions.requireWithin(tx, sessionToken);
      const token = createPortalCredential();
      const expiresAt = new Date(
        Math.min(
          Date.parse(auth.session.absoluteExpiresAt),
          this.sessions.grants.now().getTime() + PORTAL_CSRF_MINUTES * 60000,
        ),
      ).toISOString();
      auth.apply();
      tx.update(auth.ref, {
        csrfTokenHash: hashPortalCredential(token),
        csrfExpiresAt: expiresAt,
      });
      return portalCsrfSchema.parse({ csrfToken: token, expiresAt });
    });
  }
  async authorizeWithin(
    tx: ConditionalTransaction,
    input: {
      sessionToken: unknown;
      origin: unknown;
      contentType: unknown;
      csrfToken: unknown;
      requireStepUp: boolean;
    },
  ) {
    this.assertOrigin(input.origin);
    const token = portalTokenSchema.safeParse(input.csrfToken);
    if (
      typeof input.contentType !== 'string' ||
      input.contentType.split(';', 1)[0]?.trim() !== 'application/json' ||
      !token.success
    )
      throw portalError('PORTAL_SECURITY_REQUIRED', 403);
    const auth = await this.sessions.requireWithin(tx, input.sessionToken),
      now = this.sessions.grants.now();
    if (
      auth.session.csrfTokenHash === null ||
      auth.session.csrfExpiresAt === null ||
      auth.session.csrfExpiresAt <= now.toISOString() ||
      !timingSafeEqual(
        Buffer.from(hashPortalCredential(token.data), 'hex'),
        Buffer.from(auth.session.csrfTokenHash, 'hex'),
      )
    )
      throw portalError('PORTAL_SECURITY_REQUIRED', 403);
    if (
      input.requireStepUp &&
      (auth.session.stepUpVerifiedAt === null ||
        auth.session.stepUpVerifiedAt > now.toISOString() ||
        Date.parse(auth.session.stepUpVerifiedAt) +
          PORTAL_STEP_UP_MINUTES * 60000 <=
          now.getTime())
    )
      throw portalError('PORTAL_STEP_UP_REQUIRED', 403);
    return auth;
  }
}
