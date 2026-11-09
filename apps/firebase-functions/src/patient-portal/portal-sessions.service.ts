import { randomUUID } from 'node:crypto';
import {
  conditionalTransaction,
  type ConditionalTransaction,
} from '@clinic/firestore';
import {
  createPortalCredential,
  hashPortalCredential,
  PORTAL_SESSION_ABSOLUTE_HOURS,
  PORTAL_SESSION_IDLE_MINUTES,
  PORTAL_SESSION_TOUCH_MINUTES,
} from '@clinic/security';
import { portalExchangeSchema, portalTokenSchema } from '@clinic/contracts';
import {
  portalGrantSchema,
  portalSessionSchema,
  portalError,
} from './portal-records.js';
import type { FirebasePortalGrantService } from './portal-grants.service.js';

/** Internal bearer exchange/session authority; no client-supplied clinic or patient ID. */
export class FirebasePortalSessionService {
  constructor(readonly grants: FirebasePortalGrantService) {}
  ref(hash: string) {
    return this.grants.db.doc('portalSessions/' + hash);
  }
  async exchange(raw: unknown) {
    return conditionalTransaction(this.grants.db, async (tx) => {
      const plan = await this.prepareExchange(tx, raw);
      plan.apply();
      return {
        sessionToken: plan.sessionToken,
        cookieExpiresAt: plan.cookieExpiresAt,
        session: plan.session,
      };
    });
  }
  async prepareExchange(tx: ConditionalTransaction, raw: unknown) {
    const input = portalExchangeSchema.safeParse(raw);
    if (!input.success) throw portalError('PORTAL_INPUT_INVALID', 400);
    const token = createPortalCredential(),
      hash = hashPortalCredential(token);
    const scope = await this.grants.resolveWithin(tx, input.data.portalToken);
    const now = this.grants.now().toISOString();
    const end = new Date(
      Math.min(
        Date.parse(scope.grant.expiresAt),
        Date.parse(scope.expiresAt),
        Date.parse(now) + PORTAL_SESSION_ABSOLUTE_HOURS * 3600000,
      ),
    ).toISOString();
    const ref = this.ref(hash);
    if ((await tx.get(ref)).exists)
      throw new Error('PORTAL_CREDENTIAL_COLLISION');
    const record = portalSessionSchema.parse({
      id: randomUUID(),
      clinicId: scope.grant.clinicId,
      appointmentId: scope.grant.appointmentId,
      patientId: scope.grant.patientId,
      grantId: scope.grant.id,
      createdAt: now,
      absoluteExpiresAt: end,
      lastSeenAt: now,
      revokedAt: null,
      csrfTokenHash: null,
      csrfExpiresAt: null,
      stepUpVerifiedAt: null,
    });
    return {
      sessionToken: token,
      cookieExpiresAt: end,
      session: record,
      scope,
      apply: () => {
        tx.create(ref, record);
      },
    };
  }
  async requireWithin(tx: ConditionalTransaction, rawToken: unknown) {
    const token = portalTokenSchema.safeParse(rawToken);
    if (!token.success) throw portalError('PORTAL_SESSION_INVALID');
    const hash = hashPortalCredential(token.data),
      record = await this.requireHashWithin(tx, hash);
    return record;
  }
  async requireHashWithin(tx: ConditionalTransaction, hash: string) {
    if (!/^[a-f0-9]{64}$/.test(hash))
      throw portalError('PORTAL_SESSION_INVALID');
    const ref = this.ref(hash),
      doc = await tx.get(ref);
    if (!doc.exists) throw portalError('PORTAL_SESSION_INVALID');
    const session = portalSessionSchema.parse(doc.data()),
      now = this.grants.now().toISOString();
    if (
      session.revokedAt !== null ||
      session.createdAt > now ||
      session.lastSeenAt > now ||
      session.createdAt > session.lastSeenAt
    )
      throw portalError('PORTAL_SESSION_INVALID');
    if (
      session.absoluteExpiresAt <= now ||
      Date.parse(session.lastSeenAt) + PORTAL_SESSION_IDLE_MINUTES * 60000 <=
        Date.parse(now)
    )
      throw portalError('PORTAL_SESSION_EXPIRED');
    const grant = portalGrantSchema.parse(
      (
        await tx.get(this.grants.grant(session.clinicId, session.grantId))
      ).data(),
    );
    const scope = await this.grants.activeWithin(tx, grant, session);
    return {
      session,
      scope,
      ref,
      apply: () => {
        if (
          Date.parse(session.lastSeenAt) +
            PORTAL_SESSION_TOUCH_MINUTES * 60000 <=
          Date.parse(now)
        )
          tx.update(ref, { lastSeenAt: now });
      },
    };
  }
  async read(rawToken: unknown) {
    return conditionalTransaction(this.grants.db, async (tx) => {
      const auth = await this.requireWithin(tx, rawToken);
      auth.apply();
      return { session: auth.session, appointment: auth.scope.appointment };
    });
  }
  async logout(rawToken: unknown) {
    const token = portalTokenSchema.safeParse(rawToken);
    if (!token.success) return;
    return conditionalTransaction(this.grants.db, async (tx) => {
      const ref = this.ref(hashPortalCredential(token.data)),
        doc = await tx.get(ref);
      if (!doc.exists) return;
      const session = portalSessionSchema.parse(doc.data());
      if (session.revokedAt === null)
        tx.update(ref, { revokedAt: this.grants.now().toISOString() });
    });
  }
}
