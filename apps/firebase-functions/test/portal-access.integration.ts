import { randomUUID } from 'node:crypto';
import { describe, it, expect, vi } from 'vitest';
import { conditionalTransaction } from '@clinic/firestore';
import { hashPortalCredential } from '@clinic/security';
import { setup as patientSetup } from './helpers/patient-appointment-fixture.js';
import { configured } from './helpers/workflow-fixture.js';
import { db, access } from './helpers/whatsapp-fixture.js';
import { FirebasePortalGrantService } from '../src/patient-portal/portal-grants.service.js';
import { FirebasePortalSessionService } from '../src/patient-portal/portal-sessions.service.js';
import { FirebasePortalSecurityService } from '../src/patient-portal/portal-security.service.js';

const origin = 'https://portal.synthetic.example';
async function setup() {
  const s = await patientSetup();
  const booked = await s.book();
  return attach(s, booked.id);
}
function attach(s: Awaited<ReturnType<typeof patientSetup>>, aid: string) {
  const grants = new FirebasePortalGrantService(
    db,
    access,
    { baseUrl: origin, mode: 'emulator' },
    s.bots,
    s.now,
  );
  const sessions = new FirebasePortalSessionService(grants),
    security = new FirebasePortalSecurityService(sessions);
  const issue = (status: 'ACTIVE' | 'PENDING' = 'ACTIVE') =>
    conditionalTransaction(db, async (tx) => {
      const plan = await grants.prepareStaffIssue(
        tx,
        s.c.actor,
        s.c.clinicId,
        aid,
        status,
      );
      plan.apply();
      return plan;
    });
  return { ...s, aid, grants, sessions, security, issue };
}

describe('native portal grant and session authority', () => {
  it('stores hashes only and exchanges a real scoped appointment link for a bounded session', async () => {
    const s = await setup(),
      issued = await s.issue();
    const url = new URL(issued.portalUrl);
    expect(url.origin).toBe(origin);
    expect(url.pathname).toBe('/a');
    expect(url.search).toBe('');
    expect(url.hash).toBe('#p=' + issued.portalToken);
    const exchanged = await s.sessions.exchange({
      portalToken: issued.portalToken,
    });
    expect(exchanged.session).toMatchObject({
      clinicId: s.c.clinicId,
      appointmentId: s.aid,
      csrfTokenHash: null,
      stepUpVerifiedAt: null,
    });
    expect(exchanged.cookieExpiresAt).toBe(
      new Date(s.now().getTime() + 12 * 3600000).toISOString(),
    );
    expect((await s.sessions.read(exchanged.sessionToken)).appointment.id).toBe(
      s.aid,
    );
    const stored = JSON.stringify([
      (await s.grants.grant(s.c.clinicId, issued.grantId).get()).data(),
      (
        await db
          .doc('portalTokenClaims/' + hashPortalCredential(issued.portalToken))
          .get()
      ).data(),
      (
        await s.sessions.ref(hashPortalCredential(exchanged.sessionToken)).get()
      ).data(),
      ...(await s.col('auditLogs').get()).docs.map((row) => row.data()),
    ]);
    expect(stored).not.toContain(issued.portalToken);
    expect(stored).not.toContain(exchanged.sessionToken);
  });

  it('derives verified patient issuance from the inbound source and refuses a different patient appointment', async () => {
    const s = await setup(),
      source = await s.ingest();
    const issue = () =>
      conditionalTransaction(db, async (tx) => {
        const plan = await s.grants.preparePatientIssue(
          tx,
          s.c.clinicId,
          source.id,
          s.aid,
        );
        plan.apply();
        return plan;
      });
    const issued = await issue();
    expect(
      (await s.sessions.exchange({ portalToken: issued.portalToken })).session
        .appointmentId,
    ).toBe(s.aid);
    const other = await s.ingest('14155550102');
    await expect(
      conditionalTransaction(db, (tx) =>
        s.grants.preparePatientIssue(tx, s.c.clinicId, other.id, s.aid),
      ),
    ).rejects.toMatchObject({ code: 'PORTAL_LINK_INVALID' });
    expect((await s.col('portalGrants').get()).size).toBe(1);
  });

  it('blocks cross-clinic staff issuance and a corrupted token lookup scope', async () => {
    const s = await setup(),
      other = await setup(),
      issued = await s.issue();
    await expect(
      conditionalTransaction(db, (tx) =>
        s.grants.prepareStaffIssue(tx, other.c.actor, s.c.clinicId, s.aid),
      ),
    ).rejects.toMatchObject({ code: 'TENANT_MISMATCH' });
    const foreign = await other.issue();
    const foreignGrant = (
      await other.grants.grant(other.c.clinicId, foreign.grantId).get()
    ).data();
    await db
      .doc('portalTokenClaims/' + hashPortalCredential(issued.portalToken))
      .set({
        clinicId: other.c.clinicId,
        appointmentId: other.aid,
        patientId: foreignGrant?.patientId as string,
        grantId: foreign.grantId,
      });
    await expect(
      s.sessions.exchange({ portalToken: issued.portalToken }),
    ).rejects.toMatchObject({ code: 'PORTAL_LINK_INVALID' });
    expect((await other.col('portalGrants').get()).size).toBe(1);
  });

  it('enforces current RBAC even if the caller retains an earlier owner actor', async () => {
    const s = await setup();
    await s.root
      .collection('members')
      .doc(s.c.uid)
      .update({
        role: 'RECEPTIONIST',
        overrides: [{ permissionKey: 'APPOINTMENT_WRITE', allowed: false }],
      });
    await expect(s.issue()).rejects.toMatchObject({ status: 403 });
    expect((await s.col('portalGrants').get()).empty).toBe(true);
  });

  it('rotates one active pointer and invalidates every existing session from the previous grant', async () => {
    const s = await setup(),
      first = await s.issue();
    const old = await s.sessions.exchange({ portalToken: first.portalToken });
    const second = await s.issue();
    await expect(s.sessions.read(old.sessionToken)).rejects.toThrow();
    await expect(
      s.sessions.exchange({ portalToken: first.portalToken }),
    ).rejects.toMatchObject({ code: 'PORTAL_LINK_INVALID' });
    expect(
      (await s.sessions.exchange({ portalToken: second.portalToken })).session
        .grantId,
    ).toBe(second.grantId);
    expect(
      (await s.grants.grant(s.c.clinicId, first.grantId).get()).data()?.status,
    ).toBe('REVOKED');
  });

  it('does not turn a Doctor permission override into clinic-wide portal issuance', async () => {
    const s = await setup();
    await s.root
      .collection('members')
      .doc(s.c.uid)
      .update({
        role: 'DOCTOR',
        overrides: [{ permissionKey: 'APPOINTMENT_WRITE', allowed: true }],
      });
    await expect(s.issue()).rejects.toMatchObject({ status: 403 });
    expect((await s.col('portalGrants').get()).empty).toBe(true);
  });

  it('keeps the active link and sessions usable while replacing a pending grant', async () => {
    const s = await setup(),
      active = await s.issue(),
      session = await s.sessions.exchange({ portalToken: active.portalToken });
    const one = await s.issue('PENDING'),
      two = await s.issue('PENDING');
    await expect(
      s.sessions.exchange({ portalToken: one.portalToken }),
    ).rejects.toThrow();
    await expect(
      s.sessions.exchange({ portalToken: two.portalToken }),
    ).rejects.toThrow();
    expect((await s.sessions.read(session.sessionToken)).appointment.id).toBe(
      s.aid,
    );
    expect(
      (await s.grants.grant(s.c.clinicId, one.grantId).get()).data()?.status,
    ).toBe('REVOKED');
  });

  it('arbitrates concurrent rotations without leaving two active links', async () => {
    const s = await setup();
    const issued = await Promise.all([s.issue(), s.issue(), s.issue()]);
    const results = await Promise.allSettled(
      issued.map((grant) =>
        s.sessions.exchange({ portalToken: grant.portalToken }),
      ),
    );
    expect(
      results.filter((result) => result.status === 'fulfilled'),
    ).toHaveLength(1);
    expect(
      (await s.col('portalGrants').where('status', '==', 'ACTIVE').get()).size,
    ).toBe(1);
  });

  it('revalidates a revocation racing the final session exchange commit', async () => {
    const s = await setup(),
      grant = await s.issue();
    const original = s.grants.activeWithin.bind(s.grants);
    let revoked = false;
    const spy = vi
      .spyOn(s.grants, 'activeWithin')
      .mockImplementation(async (...args) => {
        const result = await original(...args);
        if (!revoked) {
          revoked = true;
          await s.grants.revoke(s.c.actor, s.c.clinicId, s.aid);
        }
        return result;
      });
    try {
      await expect(
        s.sessions.exchange({ portalToken: grant.portalToken }),
      ).rejects.toMatchObject({ code: 'PORTAL_LINK_INVALID' });
    } finally {
      spy.mockRestore();
    }
    expect(revoked).toBe(true);
    expect(
      (
        await db
          .collection('portalSessions')
          .where('clinicId', '==', s.c.clinicId)
          .get()
      ).empty,
    ).toBe(true);
  });

  it('revokes grants and all session access without depending on patient activity', async () => {
    const s = await setup(),
      issued = await s.issue(),
      session = await s.sessions.exchange({ portalToken: issued.portalToken });
    const patient = (await s.col('appointments').doc(s.aid).get()).data()
      ?.patientId as string;
    await s.col('patients').doc(patient).update({ status: 'INACTIVE' });
    await s.grants.revoke(s.c.actor, s.c.clinicId, s.aid);
    expect(
      (await s.grants.pointer(s.c.clinicId, s.aid).get()).data()?.activeGrantId,
    ).toBeNull();
    await s.col('patients').doc(patient).update({ status: 'ACTIVE' });
    await expect(s.sessions.read(session.sessionToken)).rejects.toThrow();
  });

  it('rolls back a grant, token lookup and pointer when the containing operation fails', async () => {
    const s = await setup();
    let token = '';
    await expect(
      conditionalTransaction(db, async (tx) => {
        const plan = await s.grants.prepareStaffIssue(
          tx,
          s.c.actor,
          s.c.clinicId,
          s.aid,
        );
        token = plan.portalToken;
        plan.apply();
        throw new Error('SYNTHETIC_PORTAL_ROLLBACK');
      }),
    ).rejects.toThrow('SYNTHETIC_PORTAL_ROLLBACK');
    expect((await s.col('portalGrants').get()).empty).toBe(true);
    expect((await s.grants.pointer(s.c.clinicId, s.aid).get()).exists).toBe(
      false,
    );
    expect(
      (await db.doc('portalTokenClaims/' + hashPortalCredential(token)).get())
        .exists,
    ).toBe(false);
  });

  it('enforces the exact idle boundary and periodically touches an active session', async () => {
    const s = await setup(),
      issued = await s.issue(),
      session = await s.sessions.exchange({ portalToken: issued.portalToken });
    s.advance(5 * 60000);
    await s.sessions.read(session.sessionToken);
    const ref = s.sessions.ref(hashPortalCredential(session.sessionToken));
    expect((await ref.get()).data()?.lastSeenAt).toBe(s.now().toISOString());
    s.advance(30 * 60000);
    await expect(s.sessions.read(session.sessionToken)).rejects.toMatchObject({
      code: 'PORTAL_SESSION_EXPIRED',
    });
  });

  it('enforces absolute expiry despite a recent activity timestamp and supports idempotent logout', async () => {
    const s = await setup(),
      issued = await s.issue(),
      session = await s.sessions.exchange({ portalToken: issued.portalToken });
    s.advance(12 * 3600000);
    await s.sessions
      .ref(hashPortalCredential(session.sessionToken))
      .update({ lastSeenAt: s.now().toISOString() });
    await expect(s.sessions.read(session.sessionToken)).rejects.toMatchObject({
      code: 'PORTAL_SESSION_EXPIRED',
    });
    await s.sessions.logout(session.sessionToken);
    await s.sessions.logout(session.sessionToken);
    await s.sessions.logout(undefined);
    await expect(s.sessions.read(session.sessionToken)).rejects.toMatchObject({
      code: 'PORTAL_SESSION_INVALID',
    });
  });

  it.each(['clinic', 'patient', 'entitlement'])(
    'rechecks current %s on link exchange and existing session reads',
    async (change) => {
      const s = await setup(),
        issued = await s.issue(),
        session = await s.sessions.exchange({
          portalToken: issued.portalToken,
        });
      if (change === 'clinic') await s.root.update({ status: 'SUSPENDED' });
      if (change === 'entitlement')
        await s.root.update({ entitlementMode: 'RESTRICTED' });
      if (change === 'patient')
        await s
          .col('patients')
          .doc(session.session.patientId)
          .update({ deletedAt: s.now().toISOString() });
      await expect(
        s.sessions.exchange({ portalToken: issued.portalToken }),
      ).rejects.toThrow();
      await expect(s.sessions.read(session.sessionToken)).rejects.toThrow();
    },
  );

  it('expires grants at the current appointment retention boundary even after a staff change', async () => {
    const s = await setup(),
      issued = await s.issue();
    await s
      .col('appointments')
      .doc(s.aid)
      .update({
        startAt: new Date(
          s.now().getTime() - 8 * 86400000 - 3600000,
        ).toISOString(),
        endAt: new Date(s.now().getTime() - 8 * 86400000).toISOString(),
      });
    await expect(
      s.sessions.exchange({ portalToken: issued.portalToken }),
    ).rejects.toMatchObject({ code: 'PORTAL_LINK_INVALID' });
  });

  it('uses the actual queue-session end for grant retention', async () => {
    const s = await configured(true, true, true),
      confirm = await s.confirmation();
    await s.pick(confirm.message, 'Confirm booking');
    const doc = (await s.col('appointments').get()).docs[0];
    if (!doc) throw new Error('TEST_QUEUE_APPOINTMENT_MISSING');
    const q = attach(s, doc.id),
      grant = await q.issue();
    const sessionId = doc.data().tokenQueueSessionId as string;
    const end = (await s.col('tokenQueueSessions').doc(sessionId).get()).data()
      ?.endsAt as string;
    expect(grant.expiresAt).toBe(
      new Date(Date.parse(end) + 7 * 86400000).toISOString(),
    );
  });

  it('requires origin, JSON, current session-bound CSRF and genuine step-up for mutation authority', async () => {
    const s = await setup(),
      grant = await s.issue(),
      session = await s.sessions.exchange({ portalToken: grant.portalToken });
    await expect(
      s.security.csrf(
        session.sessionToken,
        'https://foreign.synthetic.example',
      ),
    ).rejects.toMatchObject({ code: 'PORTAL_SECURITY_REQUIRED' });
    const csrf = await s.security.csrf(session.sessionToken, origin);
    const input = {
      sessionToken: session.sessionToken,
      origin,
      contentType: 'application/json',
      csrfToken: csrf.csrfToken,
      requireStepUp: false,
    };
    const authorize = (raw: typeof input) =>
      conditionalTransaction(db, async (tx) => {
        const auth = await s.security.authorizeWithin(tx, raw);
        auth.apply();
        return auth.session.appointmentId;
      });
    expect(await authorize(input)).toBe(s.aid);
    await expect(
      authorize({ ...input, contentType: 'text/plain' }),
    ).rejects.toMatchObject({ code: 'PORTAL_SECURITY_REQUIRED' });
    await expect(
      authorize({ ...input, csrfToken: randomUUID() }),
    ).rejects.toMatchObject({ code: 'PORTAL_SECURITY_REQUIRED' });
    await expect(
      authorize({ ...input, requireStepUp: true }),
    ).rejects.toMatchObject({ code: 'PORTAL_STEP_UP_REQUIRED' });
    const next = await s.security.csrf(session.sessionToken, origin);
    await expect(authorize(input)).rejects.toMatchObject({
      code: 'PORTAL_SECURITY_REQUIRED',
    });
    expect(await authorize({ ...input, csrfToken: next.csrfToken })).toBe(
      s.aid,
    );
  });

  it('rejects extra client authority fields, malformed or unknown canonical tokens', async () => {
    const s = await setup(),
      grant = await s.issue();
    await expect(
      s.sessions.exchange({
        portalToken: grant.portalToken,
        clinicId: s.c.clinicId,
      }),
    ).rejects.toMatchObject({ code: 'PORTAL_INPUT_INVALID' });
    await expect(
      s.sessions.exchange({ portalToken: 'bad' }),
    ).rejects.toMatchObject({ code: 'PORTAL_INPUT_INVALID' });
    await expect(s.sessions.read(randomUUID())).rejects.toMatchObject({
      code: 'PORTAL_SESSION_INVALID',
    });
    await expect(
      s.sessions.exchange({ portalToken: 'A'.repeat(43) }),
    ).rejects.toMatchObject({ code: 'PORTAL_LINK_INVALID' });
  });

  it('rejects another session CSRF token and expires CSRF at the exact boundary while the session remains active', async () => {
    const s = await setup(),
      grant = await s.issue(),
      one = await s.sessions.exchange({ portalToken: grant.portalToken }),
      two = await s.sessions.exchange({ portalToken: grant.portalToken });
    const csrf = await s.security.csrf(one.sessionToken, origin);
    const input = {
      sessionToken: two.sessionToken,
      origin,
      contentType: 'application/json',
      csrfToken: csrf.csrfToken,
      requireStepUp: false,
    };
    const authorize = () =>
      conditionalTransaction(db, (tx) => s.security.authorizeWithin(tx, input));
    await expect(authorize()).rejects.toMatchObject({
      code: 'PORTAL_SECURITY_REQUIRED',
    });
    s.advance(20 * 60000);
    await s.sessions.read(one.sessionToken);
    s.advance(10 * 60000);
    input.sessionToken = one.sessionToken;
    await expect(authorize()).rejects.toMatchObject({
      code: 'PORTAL_SECURITY_REQUIRED',
    });
  });
});
