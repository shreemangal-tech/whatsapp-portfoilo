import { randomUUID } from 'node:crypto';
import { FieldValue } from 'firebase-admin/firestore';
import { describe, it, expect } from 'vitest';
import request from 'supertest';
import { conditionalTransaction } from '@clinic/firestore';
import { setup } from './helpers/patient-appointment-fixture.js';
import {
  setup as messageSetup,
  reportDelivery,
} from './helpers/message-recovery-fixture.js';
import {
  db,
  access,
  fixture,
  secondDb,
  secondAccess,
  authProvider,
} from './helpers/whatsapp-fixture.js';
import { FirebasePayloadRetention } from '../src/operations/payload-retention.service.js';
import { nativeMessageSchema } from '../src/whatsapp/message-records.js';
import { outboundJobSchema } from '../src/whatsapp/outbound-records.js';
import { acceptedFailure } from '../src/whatsapp/outbound-replay.js';
import { createFirebaseApplication } from '../src/app.js';
import { AuthSessionService } from '../src/identity/auth-session.service.js';
import { AuthRateLimiter } from '../src/identity/auth-rate-limiter.js';

const DAY = 86_400_000;
async function aged() {
  const s = await setup();
  s.advance(31 * DAY);
  const retention = new FirebasePayloadRetention(db, access, 30, s.now);
  return { ...s, retention, run: () => retention.run(s.c.actor, s.c.clinicId) };
}
describe('retained provider payload cleanup', () => {
  it('fails closed on invalid stored message data without clearing its payload', async () => {
    const s = await aged(),
      ref = s.col('messages').doc(s.source.messageId);
    await ref.update({ senderType: 'INVALID' });
    await expect(s.run()).rejects.toMatchObject({
      status: 503,
      code: 'OPERATIONAL_DATA_INVALID',
    });
    expect((await ref.get()).data()?.providerPayloadJson).not.toBeNull();
  });
  it('redacts only old raw payloads, preserves domain history and is idempotent', async () => {
    const s = await aged(),
      message = s.col('messages').doc(s.source.messageId);
    const before = nativeMessageSchema.parse((await message.get()).data());
    expect(before.providerPayloadJson).not.toBeNull();
    expect(await s.run()).toEqual({
      messagePayloadsRedacted: 1,
      webhookPayloadsRedacted: 1,
    });
    expect(nativeMessageSchema.parse((await message.get()).data())).toEqual({
      ...before,
      providerPayloadJson: null,
    });
    expect(
      (await db.doc('whatsappWebhookEvents/' + s.source.id).get()).data(),
    ).toMatchObject({
      payloadJson: null,
      processingStatus: 'PROCESSED',
      messageId: s.source.messageId,
    });
    expect(await s.run()).toEqual({
      messagePayloadsRedacted: 0,
      webhookPayloadsRedacted: 0,
    });
    const audit = await s
      .col('auditLogs')
      .where('action', '==', 'PROVIDER_PAYLOADS_REDACTED')
      .get();
    expect(audit.size).toBe(2);
    expect(audit.docs.map((doc): unknown => doc.data().after)).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ kind: 'messages', count: 1 }),
        expect.objectContaining({ kind: 'webhooks', count: 1 }),
      ]),
    );
  });
  it('keeps exact-cutoff/fresh payloads and redacts them only after the retention interval', async () => {
    const s = await setup();
    s.advance(30 * DAY);
    const retention = new FirebasePayloadRetention(db, access, 30, s.now);
    expect(await retention.run(s.c.actor, s.c.clinicId)).toEqual({
      messagePayloadsRedacted: 0,
      webhookPayloadsRedacted: 0,
    });
    s.advance(1);
    expect(await retention.run(s.c.actor, s.c.clinicId)).toEqual({
      messagePayloadsRedacted: 1,
      webhookPayloadsRedacted: 1,
    });
  });
  it('continues across multiple bounded pages and reports each payload exactly once', async () => {
    const s = await aged(),
      original = (await s.col('messages').doc(s.source.messageId).get()).data();
    if (!original) throw new Error('TEST_MESSAGE_REQUIRED');
    const batch = db.batch();
    for (let i = 0; i < 80; i++) {
      const id = randomUUID();
      batch.create(s.col('messages').doc(id), {
        ...original,
        id,
        providerMessageId: 'wamid.retention.' + String(i),
      });
    }
    await batch.commit();
    expect(await s.run()).toEqual({
      messagePayloadsRedacted: 81,
      webhookPayloadsRedacted: 1,
    });
    expect(
      (await s.col('messages').where('providerPayloadJson', '!=', null).get())
        .size,
    ).toBe(0);
  });
  it.each([
    'FAILED',
    'RECEIVED',
    'PROCESSING',
    'LEASED',
    'UNVERIFIED',
  ] as const)('preserves %s webhook recovery evidence', async (status) => {
    const s = await aged(),
      ref = db.doc('whatsappWebhookEvents/' + s.source.id);
    const original: unknown = (await ref.get()).data()?.payloadJson;
    if (status === 'LEASED')
      await ref.update({
        leaseId: randomUUID(),
        leaseUntil: s.now().toISOString(),
      });
    else if (status === 'UNVERIFIED')
      await ref.update({ routingVerified: false });
    else
      await ref.update({
        processingStatus: status,
        workPending: status !== 'FAILED',
      });
    expect((await s.run()).webhookPayloadsRedacted).toBe(0);
    expect((await ref.get()).data()?.payloadJson).toEqual(original);
  });
  it('preserves real signed failure proof for legacy facts after removing raw status payloads', async () => {
    const s = await messageSetup(false, true);
    await reportDelivery(s, s.queued.id, 'failed');
    const facts = await db
      .collection('whatsappDeliveryEvents')
      .where('messageId', '==', s.queued.id)
      .where('providerStatus', '==', 'FAILED')
      .get();
    const fact = facts.docs[0];
    if (!fact) throw new Error('TEST_SIGNED_FAILURE_REQUIRED');
    await fact.ref.update({ providerStatus: FieldValue.delete() });
    s.advance(31 * DAY);
    await new FirebasePayloadRetention(db, access, 30, s.now).run(
      s.c.actor,
      s.c.clinicId,
    );
    expect((await fact.ref.get()).data()?.providerStatus).toBe('FAILED');
    expect(
      (await db.doc('whatsappWebhookEvents/' + fact.id).get()).data()
        ?.payloadJson,
    ).toBeNull();
    const source = outboundJobSchema.parse((await s.job.get()).data());
    const proof = await conditionalTransaction(db, async (tx) => {
      await access.clinic(tx, s.c.actor, s.c.clinicId, ['WHATSAPP_MANAGE']);
      return acceptedFailure(db, tx, source);
    });
    expect(proof.providerMessageId).toBe(source.providerMessageId);
  });
  it('counts concurrent redactions once across independent Firestore clients', async () => {
    const s = await aged();
    const other = new FirebasePayloadRetention(
      secondDb,
      secondAccess,
      30,
      s.now,
    );
    const results = await Promise.all([
      s.run(),
      other.run(s.c.actor, s.c.clinicId),
    ]);
    expect(
      results.reduce((sum, row) => sum + row.messagePayloadsRedacted, 0),
    ).toBe(1);
    expect(
      results.reduce((sum, row) => sum + row.webhookPayloadsRedacted, 0),
    ).toBe(1);
  });
  it('enforces current clinic/permission access without touching foreign payloads', async () => {
    const s = await aged(),
      foreign = await fixture();
    await expect(
      s.retention.run(foreign.actor, s.c.clinicId),
    ).rejects.toMatchObject({ status: 403 });
    await db
      .doc(`clinics/${s.c.clinicId}/members/${s.c.uid}`)
      .update({ role: 'RECEPTIONIST', overrides: [] });
    await expect(s.run()).rejects.toMatchObject({ status: 403 });
    expect(
      (await db.doc('whatsappWebhookEvents/' + s.source.id).get()).data()
        ?.payloadJson,
    ).not.toBeNull();
  });
  it('keeps status payloads intact when their minimal evidence is inconsistent', async () => {
    const s = await messageSetup(false, true);
    await reportDelivery(s, s.queued.id, 'failed');
    const facts = await db
      .collection('whatsappDeliveryEvents')
      .where('messageId', '==', s.queued.id)
      .where('providerStatus', '==', 'FAILED')
      .get();
    const fact = facts.docs[0];
    if (!fact) throw new Error('TEST_SIGNED_FAILURE_REQUIRED');
    await fact.ref.update({ providerMessageId: 'wamid.inconsistent' });
    s.advance(31 * DAY);
    await expect(
      new FirebasePayloadRetention(db, access, 30, s.now).run(
        s.c.actor,
        s.c.clinicId,
      ),
    ).rejects.toMatchObject({ status: 503 });
    expect(
      (await db.doc('whatsappWebhookEvents/' + fact.id).get()).data()
        ?.payloadJson,
    ).not.toBeNull();
  });
  it('serves the retained authenticated HTTP count contract and validates empty input', async () => {
    const s = await aged();
    const app = createFirebaseApplication({
      access,
      payloadRetention: s.retention,
      sessions: new AuthSessionService(db, authProvider),
      rateLimiter: new AuthRateLimiter(db),
      readiness: () => Promise.resolve(),
      allowedOrigins: [],
      secureCookies: true,
    });
    const path = '/api/v1/operations/retention/run',
      headers = {
        Authorization: 'Bearer ' + s.c.token,
        'X-Clinic-Id': s.c.clinicId,
      };
    await request(app).post(path).send({}).expect(401);
    await request(app).post(path).set(headers).send({ days: 1 }).expect(400);
    expect(
      (await request(app).post(path).set(headers).send({}).expect(201)).body,
    ).toEqual({ messagePayloadsRedacted: 1, webhookPayloadsRedacted: 1 });
  });
});
