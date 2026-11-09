import { setup } from './helpers/portal-verification-fixture.js';
import { randomBytes, randomUUID, createHash } from 'node:crypto';
import { afterEach, describe, it, expect } from 'vitest';
import request from 'supertest';
import { z } from 'zod';
import { conditionalTransaction } from '@clinic/firestore';
import { hashPortalCredential } from '@clinic/security';
import { MessagingProviderError } from '@clinic/whatsapp';
import {
  db,
  access,
  vault,
  authProvider,
  edit,
} from './helpers/whatsapp-fixture.js';
import { FirebasePortalReadService } from '../src/patient-portal/portal-read.service.js';
import { FirebasePortalVerificationService } from '../src/patient-portal/portal-verification.service.js';
import { FirebaseConversationControlService } from '../src/whatsapp/conversation-control.service.js';
import { createFirebaseApplication } from '../src/app.js';
import { AuthSessionService } from '../src/identity/auth-session.service.js';
import { AuthRateLimiter } from '../src/identity/auth-rate-limiter.js';

const origin = 'https://portal.synthetic.example',
  base = '/api/v1/patient-portal';
const rateKeys = new Set<string>();
afterEach(async () => {
  if (!rateKeys.size) return;
  const batch = db.batch();
  for (const key of rateKeys) batch.delete(db.doc('authRateLimits/' + key));
  await batch.commit();
  rateKeys.clear();
});

describe('portal verification with real native SYSTEM outbox', () => {
  it('stages encrypted secrets atomically, sends one approved authentication template and verifies exactly once', async () => {
    const s = await setup(),
      result = await s.requestCode(),
      challenge = await s.challenge(result.challengeId);
    expect(result.maskedDestination).toMatch(/^[•]{6,}0101$/);
    expect(challenge).toMatchObject({
      sessionId: s.session.session.id,
      appointmentId: s.aid,
      status: 'PENDING',
      attempts: 0,
    });
    const message = (
      await s.col('messages').doc(challenge.messageId).get()
    ).data();
    expect(message).toMatchObject({
      senderType: 'SYSTEM',
      sentByUserId: null,
      messageType: 'TEMPLATE',
      textBody: null,
    });
    expect(JSON.stringify(message)).not.toContain('encryptedCode');
    expect(JSON.stringify(message)).not.toContain('codeDigest');
    await Promise.all([
      s.worker.run(challenge.messageId),
      s.worker.run(challenge.messageId),
    ]);
    expect(s.send).toHaveBeenCalledTimes(1);
    const code = s.send.mock.calls[0]?.[0].code;
    if (!code) throw new Error('TEST_DELIVERED_CODE_REQUIRED');
    expect(challenge.encryptedCode).not.toBe(code);
    expect(challenge.codeDigest).toMatch(/^[a-f0-9]{64}$/);
    expect(await s.job(challenge.messageId)).toMatchObject({
      status: 'SUCCEEDED',
      origin: { type: 'PORTAL_VERIFICATION' },
      actor: null,
    });
    const sent = await s.job(challenge.messageId);
    const raw = Buffer.from(
      JSON.stringify({
        object: 'whatsapp_business_account',
        entry: [
          {
            changes: [
              {
                field: 'messages',
                value: {
                  metadata: { phone_number_id: sent.phoneNumberId },
                  statuses: [
                    {
                      id: sent.providerMessageId,
                      status: 'read',
                      timestamp: String(Math.floor(s.now().getTime() / 1000)),
                      recipient_id: '14155550101',
                    },
                  ],
                },
              },
            ],
          },
        ],
      }),
    );
    await s.webhooks.ingest(raw, s.signWebhook(raw));
    for (const event of (
      await db
        .collection('whatsappWebhookEvents')
        .where('clinicId', '==', s.c.clinicId)
        .get()
    ).docs)
      await s.processor.run(event.id);
    expect(
      (await s.col('messages').doc(challenge.messageId).get()).data()?.status,
    ).toBe('READ');
    const verified = await s.verification.verify(
      { challengeId: challenge.id, code },
      s.auth,
    );
    expect(verified).toMatchObject({
      verified: true,
      stepUpExpiresAt: new Date(s.now().getTime() + 10 * 60000).toISOString(),
    });
    await conditionalTransaction(db, async (tx) => {
      const auth = await s.security.authorizeWithin(tx, {
        ...s.auth,
        requireStepUp: true,
      });
      auth.apply();
    });
    await expect(
      s.verification.verify({ challengeId: challenge.id, code }, s.auth),
    ).rejects.toMatchObject({ code: 'PORTAL_VERIFICATION_INVALID' });
    expect(
      (
        await s
          .col('auditLogs')
          .where('action', '==', 'PORTAL_VERIFICATION_SUCCEEDED')
          .get()
      ).size,
    ).toBe(1);
  });

  it.each(['phone', 'configuration', 'rotation'])(
    'rejects a previously delivered code after %s changes',
    async (change) => {
      const s = await setup(),
        challenge = await s.requestCode(),
        code = await s.deliver(challenge.challengeId);
      let verifier = s.verification;
      if (change === 'phone')
        await s
          .col('patients')
          .doc(s.session.session.patientId)
          .update({ whatsappE164: '+14155550999' });
      if (change === 'rotation') await s.issue();
      if (change === 'configuration')
        verifier = new FirebasePortalVerificationService(
          s.security,
          s.catalogue,
          vault,
          { ...s.config, pepper: randomBytes(32).toString('base64url') },
        );
      await expect(
        verifier.verify({ challengeId: challenge.challengeId, code }, s.auth),
      ).rejects.toThrow();
      expect(
        (
          await s.sessions
            .ref(hashPortalCredential(s.session.sessionToken))
            .get()
        ).data()?.stepUpVerifiedAt,
      ).toBeNull();
    },
  );

  it('caps code and step-up lifetime at the absolute session boundary', async () => {
    const s = await setup();
    s.advance(12 * 3600000 - 60000);
    await s.sessions
      .ref(hashPortalCredential(s.session.sessionToken))
      .update({ lastSeenAt: s.now().toISOString() });
    const csrf = await s.security.csrf(s.session.sessionToken, origin),
      auth = { ...s.auth, csrfToken: csrf.csrfToken };
    const challenge = await s.verification.request({}, auth),
      code = await s.deliver(challenge.challengeId);
    expect(challenge.expiresAt).toBe(s.session.cookieExpiresAt);
    expect(
      (
        await s.verification.verify(
          { challengeId: challenge.challengeId, code },
          auth,
        )
      ).stepUpExpiresAt,
    ).toBe(s.session.cookieExpiresAt);
  });

  it('never revives an explicitly rejected queued SYSTEM message', async () => {
    const s = await setup(),
      challenge = await s.requestCode(),
      row = await s.challenge(challenge.challengeId);
    await s.col('messages').doc(row.messageId).update({
      status: 'FAILED',
      outboundSendState: 'REJECTED',
      failureCode: 'SYNTHETIC_CANCELLED_INTENT',
    });
    await s.worker.run(row.messageId);
    expect(s.send).not.toHaveBeenCalled();
    expect(await s.job(row.messageId)).toMatchObject({
      status: 'FAILED',
      attempts: 0,
      failureCode: 'SYNTHETIC_CANCELLED_INTENT',
    });
  });

  it('commits all five failed guesses before rejecting and cannot be revived by the correct code', async () => {
    const s = await setup(),
      result = await s.requestCode(),
      code = await s.deliver(result.challengeId);
    const wrong = String((Number(code) + 1) % 1000000).padStart(6, '0');
    const results = await Promise.allSettled(
      Array.from({ length: 5 }, () =>
        s.verification.verify(
          { challengeId: result.challengeId, code: wrong },
          s.auth,
        ),
      ),
    );
    expect(results.every((result) => result.status === 'rejected')).toBe(true);
    expect(await s.challenge(result.challengeId)).toMatchObject({
      status: 'FAILED',
      attempts: 5,
    });
    await expect(
      s.verification.verify({ challengeId: result.challengeId, code }, s.auth),
    ).rejects.toMatchObject({ code: 'PORTAL_VERIFICATION_INVALID' });
    await expect(
      conditionalTransaction(db, (tx) =>
        s.security.authorizeWithin(tx, { ...s.auth, requireStepUp: true }),
      ),
    ).rejects.toMatchObject({ code: 'PORTAL_STEP_UP_REQUIRED' });
  });

  it('permits only one concurrent successful verification', async () => {
    const s = await setup(),
      result = await s.requestCode(),
      code = await s.deliver(result.challengeId);
    const results = await Promise.allSettled(
      Array.from({ length: 6 }, () =>
        s.verification.verify(
          { challengeId: result.challengeId, code },
          s.auth,
        ),
      ),
    );
    expect(
      results.filter((result) => result.status === 'fulfilled'),
    ).toHaveLength(1);
    expect(
      (
        await s
          .col('auditLogs')
          .where('action', '==', 'PORTAL_VERIFICATION_SUCCEEDED')
          .get()
      ).size,
    ).toBe(1);
  });

  it('binds a delivered code to its session and clinic without spending another session attempts', async () => {
    const s = await setup(),
      result = await s.requestCode(),
      code = await s.deliver(result.challengeId),
      other = await s.newSession();
    await expect(
      s.verification.verify(
        { challengeId: result.challengeId, code },
        other.auth,
      ),
    ).rejects.toMatchObject({ code: 'PORTAL_VERIFICATION_INVALID' });
    expect((await s.challenge(result.challengeId)).attempts).toBe(0);
    const foreign = await setup();
    await expect(
      foreign.verification.verify(
        { challengeId: result.challengeId, code },
        foreign.auth,
      ),
    ).rejects.toMatchObject({ code: 'PORTAL_VERIFICATION_INVALID' });
    expect(
      (
        await s.verification.verify(
          { challengeId: result.challengeId, code },
          s.auth,
        )
      ).verified,
    ).toBe(true);
  });

  it('expires at the exact five-minute boundary and preserves the current session', async () => {
    const s = await setup(),
      result = await s.requestCode(),
      code = await s.deliver(result.challengeId);
    s.advance(5 * 60000);
    await expect(
      s.verification.verify({ challengeId: result.challengeId, code }, s.auth),
    ).rejects.toMatchObject({ code: 'PORTAL_VERIFICATION_INVALID' });
    expect((await s.challenge(result.challengeId)).status).toBe('EXPIRED');
    expect((await s.sessions.read(s.session.sessionToken)).appointment.id).toBe(
      s.aid,
    );
  });

  it('enforces durable cooldown and session limits, invalidates the earlier challenge and restores only the elapsed window', async () => {
    const s = await setup(),
      first = await s.requestCode(),
      code = await s.deliver(first.challengeId);
    await expect(s.requestCode()).rejects.toMatchObject({
      code: 'PORTAL_VERIFICATION_LIMITED',
    });
    s.advance(60000);
    await s.requestCode();
    await expect(
      s.verification.verify({ challengeId: first.challengeId, code }, s.auth),
    ).rejects.toMatchObject({ code: 'PORTAL_VERIFICATION_INVALID' });
    s.advance(60000);
    await s.requestCode();
    s.advance(60000);
    await expect(s.requestCode()).rejects.toMatchObject({
      code: 'PORTAL_VERIFICATION_LIMITED',
    });
    s.advance(15 * 60000);
    expect((await s.requestCode()).challengeId).toBeTruthy();
  });

  it('enforces the appointment daily budget across fresh browser sessions', async () => {
    const s = await setup();
    for (let index = 0; index < 5; index++) {
      const other = await s.newSession();
      await s.verification.request({}, other.auth);
      s.advance(61000);
    }
    const sixth = await s.newSession();
    await expect(s.verification.request({}, sixth.auth)).rejects.toMatchObject({
      code: 'PORTAL_VERIFICATION_LIMITED',
    });
    expect(
      (
        await db
          .collection('portalVerificationChallenges')
          .where('clinicId', '==', s.c.clinicId)
          .get()
      ).size,
    ).toBe(5);
  });

  it('arbitrates concurrent resend requests into one challenge and one outbox intent', async () => {
    const s = await setup(),
      results = await Promise.allSettled(
        Array.from({ length: 4 }, () => s.requestCode()),
      );
    expect(
      results.filter((result) => result.status === 'fulfilled'),
    ).toHaveLength(1);
    expect(
      (
        await db
          .collection('portalVerificationChallenges')
          .where('clinicId', '==', s.c.clinicId)
          .get()
      ).size,
    ).toBe(1);
  });

  it.each([
    'logout',
    'rotation',
    'patient',
    'phone',
    'connection',
    'plan',
    'approval',
    'superseded',
    'expiry',
    'configuration',
    'cipher',
  ])(
    'revalidates %s before dispatching an authentication message',
    async (change) => {
      const s = await setup(),
        result = await s.requestCode(),
        challenge = await s.challenge(result.challengeId);
      let worker = s.worker;
      if (change === 'logout') await s.sessions.logout(s.session.sessionToken);
      if (change === 'rotation') await s.issue();
      if (change === 'patient')
        await s
          .col('patients')
          .doc(challenge.patientId)
          .update({ status: 'INACTIVE' });
      if (change === 'phone')
        await s
          .col('patients')
          .doc(challenge.patientId)
          .update({ whatsappE164: '+14155550999' });
      if (change === 'connection')
        await edit(s.c, {
          businessAccountName: 'Synthetic changed connection',
        });
      if (change === 'plan')
        await s.root.update({ entitlementMode: 'RESTRICTED' });
      if (change === 'approval') {
        if (s.remote[0]) s.remote[0].status = 'PAUSED';
        await s.refresh();
      }
      if (change === 'superseded') {
        s.advance(60000);
        await s.requestCode();
      }
      if (change === 'expiry') s.advance(5 * 60000);
      if (change === 'configuration')
        worker = s.workerFor(
          new FirebasePortalVerificationService(
            s.security,
            s.catalogue,
            vault,
            { ...s.config, pepper: randomBytes(32).toString('base64url') },
          ),
        );
      if (change === 'cipher')
        await s.verification.challenge(challenge.id).update({
          encryptedCode: vault.sealPortalCode(
            s.c.clinicId,
            randomUUID(),
            '123456',
          ).encryptedCode,
        });
      await worker.run(challenge.messageId);
      expect(s.send).not.toHaveBeenCalled();
      expect(await s.job(challenge.messageId)).toMatchObject({
        status: 'FAILED',
        attempts: 0,
        workPending: false,
      });
    },
  );

  it('uses neutral conversation identity without inventing inbound activity and can send during HUMAN ownership', async () => {
    const s = await setup(true),
      result = await s.requestCode(),
      challenge = await s.challenge(result.challengeId);
    const conversation = s.col('conversations').doc(challenge.conversationId);
    expect((await conversation.get()).data()).toMatchObject({
      lastInboundAt: null,
      unreadCount: 0,
    });
    await new FirebaseConversationControlService(db, access, s.now).changeMode(
      s.c.actor,
      s.c.clinicId,
      challenge.conversationId,
      'HUMAN',
      {},
    );
    await s.deliver(challenge.id);
    expect(s.send).toHaveBeenCalledTimes(1);
    expect((await conversation.get()).data()).toMatchObject({
      lastInboundAt: null,
      mode: 'HUMAN',
    });
  });

  it('uses bounded known-rejection retries with the same code and quarantines an unknown outcome', async () => {
    const s = await setup(),
      result = await s.requestCode(),
      challenge = await s.challenge(result.challengeId);
    s.send.mockRejectedValueOnce(
      new MessagingProviderError(
        'PROVIDER_RATE_LIMITED',
        'Synthetic rejected request',
        true,
        {
          httpStatus: 429,
          sendOutcome: 'KNOWN_REJECTED',
          retryAfterSeconds: 10,
        },
      ),
    );
    await s.worker.run(challenge.messageId);
    expect(await s.job(challenge.messageId)).toMatchObject({
      status: 'PENDING',
      attempts: 1,
    });
    s.advance(11000);
    await s.worker.run(challenge.messageId);
    expect(await s.job(challenge.messageId)).toMatchObject({
      status: 'SUCCEEDED',
      attempts: 2,
    });
    expect(s.send.mock.calls[0]?.[0].code).toBe(s.send.mock.calls[1]?.[0].code);
    s.advance(60000);
    const next = await s.requestCode(),
      row = await s.challenge(next.challengeId);
    s.send.mockRejectedValueOnce(
      new Error('Synthetic unknown transport effect'),
    );
    await s.worker.run(row.messageId);
    await s.worker.run(row.messageId);
    expect(await s.job(row.messageId)).toMatchObject({
      status: 'UNCERTAIN',
      workPending: false,
      reviewRequired: true,
    });
    expect(s.send).toHaveBeenCalledTimes(3);
  });

  it('never stages an unapproved template or accepts client-selected identity and invalid CSRF', async () => {
    const s = await setup();
    await expect(
      s.verification.request({ patientId: randomUUID() }, s.auth),
    ).rejects.toMatchObject({ code: 'PORTAL_INPUT_INVALID' });
    await expect(
      s.verification.request({}, { ...s.auth, csrfToken: 'invalid' }),
    ).rejects.toMatchObject({ code: 'PORTAL_SECURITY_REQUIRED' });
    if (s.remote[0]) s.remote[0].category = 'UTILITY';
    await s.refresh();
    await expect(s.requestCode()).rejects.toMatchObject({
      code: 'PORTAL_VERIFICATION_UNAVAILABLE',
    });
    expect(
      (
        await db
          .collection('portalVerificationChallenges')
          .where('clinicId', '==', s.c.clinicId)
          .get()
      ).empty,
    ).toBe(true);
  });

  it('serves protected request/verify HTTP routes without revealing the code or weakening portal action capabilities', async () => {
    const s = await setup(),
      clock = s.now().getTime() + 999 * 86400000;
    class TrackedLimiter extends AuthRateLimiter {
      override async consume(route: string, address: string, limit = 5) {
        rateKeys.add(
          createHash('sha256')
            .update(JSON.stringify([route, address, Math.floor(clock / 60000)]))
            .digest('hex'),
        );
        await super.consume(route, address, limit);
      }
    }
    const app = createFirebaseApplication({
      access,
      readiness: () => Promise.resolve(),
      sessions: new AuthSessionService(db, authProvider),
      rateLimiter: new TrackedLimiter(db, () => clock),
      allowedOrigins: [origin],
      secureCookies: true,
      portal: {
        read: new FirebasePortalReadService(s.sessions),
        security: s.security,
        verification: s.verification,
      },
    });
    const cookie = '__Host-clinic_portal_session=' + s.session.sessionToken;
    const result = await request(app)
      .post(base + '/verification/request')
      .set('Origin', origin)
      .set('Cookie', cookie)
      .set('X-Portal-Csrf', s.auth.csrfToken)
      .send({})
      .expect(201);
    const challengeId = z
      .object({ challengeId: z.uuid() })
      .parse(result.body).challengeId;
    expect(Object.keys(result.body as object).sort()).toEqual([
      'challengeId',
      'expiresAt',
      'maskedDestination',
    ]);
    const code = await s.deliver(challengeId);
    const verified = await request(app)
      .post(base + '/verification/verify')
      .set('Origin', origin)
      .set('Cookie', cookie)
      .set('X-Portal-Csrf', s.auth.csrfToken)
      .send({ challengeId, code })
      .expect(200);
    expect(verified.body).toMatchObject({ verified: true });
    await request(app)
      .post(base + '/verification/verify')
      .set('Origin', origin)
      .set('Cookie', cookie)
      .send({ challengeId, code })
      .expect(403);
    const read = await request(app)
      .get(base + '/appointment')
      .set('Cookie', cookie)
      .expect(200);
    expect(
      z
        .object({ capabilities: z.object({ canCancel: z.boolean() }) })
        .parse(read.body).capabilities.canCancel,
    ).toBe(false);
  });
});
