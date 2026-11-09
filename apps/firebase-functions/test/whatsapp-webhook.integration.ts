import { createHmac, randomUUID } from 'node:crypto';
import { afterEach, describe, expect, it, vi } from 'vitest';
import request from 'supertest';
import { ConditionalTransaction } from '@clinic/firestore';
import {
  FirebaseWhatsAppWebhookService,
  nativeWebhookKey,
} from '../src/whatsapp/webhook.service.js';
import { FirebaseWhatsAppConnectionService } from '../src/whatsapp/connection.service.js';
import { FirebaseWhatsAppOperationsService } from '../src/whatsapp/operations.service.js';
import { webhookRecordSchema } from '../src/whatsapp/webhook-records.js';
import { whatsAppLookupKey } from '../src/whatsapp/connection-records.js';
import { createFirebaseApplication } from '../src/app.js';
import { AuthSessionService } from '../src/identity/auth-session.service.js';
import { AuthRateLimiter } from '../src/identity/auth-rate-limiter.js';
import {
  db,
  secondDb,
  access,
  secondAccess,
  vault,
  fixture,
  input,
  stored,
  edit,
  at,
  authProvider,
} from './helpers/whatsapp-fixture.js';

const config = {
    appId: '123456789',
    appSecret: 'synthetic-native-webhook-secret',
  },
  platformToken = 'synthetic-platform-verify-token';
const sign = (raw: Buffer) =>
  'sha256=' + createHmac('sha256', config.appSecret).update(raw).digest('hex');
function payload(
  phone: string,
  id = 'wamid.' + randomUUID(),
  text = 'synthetic appointment enquiry',
) {
  return {
    object: 'whatsapp_business_account',
    entry: [
      {
        changes: [
          {
            field: 'messages',
            value: {
              metadata: { phone_number_id: phone },
              messages: [
                {
                  id,
                  from: '14155550101',
                  timestamp: '1792323000',
                  type: 'text',
                  text: { body: text },
                },
              ],
            },
          },
        ],
      },
    ],
  };
}
const bytes = (data: unknown) => Buffer.from(JSON.stringify(data));
function setup(global = false) {
  const connections = new FirebaseWhatsAppConnectionService(
    db,
    access,
    vault,
    { validateConnection: () => Promise.resolve({}) },
    undefined,
    config.appId,
  );
  return {
    connections,
    webhooks: new FirebaseWhatsAppWebhookService(db, connections, vault, {
      ...config,
      ...(global ? { verifyToken: platformToken } : {}),
    }),
  };
}
async function ready(s: ReturnType<typeof setup>) {
  const c = await fixture(),
    data = input();
  await s.connections.save(c.actor, c.clinicId, data);
  await s.connections.validate(c.actor, c.clinicId);
  return { ...c, data };
}
afterEach(async () => {
  for (const audit of (
    await db
      .collection('platformAuditLogs')
      .where('appId', '==', config.appId)
      .get()
  ).docs)
    await audit.ref.delete();
  await db.doc('whatsappPlatformState/META').delete();
  await db.doc('whatsappCallbackJobs/META').delete();
});

describe('native raw signed webhook ingestion', () => {
  it('stores normalized pending work and last-webhook metadata before acknowledging, without workflow actions', async () => {
    const s = setup(),
      c = await ready(s),
      id = 'wamid.' + randomUUID(),
      raw = bytes(payload(c.data.phoneNumberId, id));
    const before = await stored(c);
    expect(await s.webhooks.ingest(raw, sign(raw))).toEqual({
      accepted: true,
      duplicateCount: 0,
      enqueuedCount: 1,
    });
    const event = webhookRecordSchema.parse(
      (
        await db.doc('whatsappWebhookEvents/' + nativeWebhookKey(id)).get()
      ).data(),
    );
    expect(event).toMatchObject({
      clinicId: c.clinicId,
      connectionId: before.id,
      processingStatus: 'RECEIVED',
      workPending: true,
      attempts: 0,
    });
    expect(event.payloadJson).toMatchObject({
      type: 'INBOUND_MESSAGE',
      content: { text: 'synthetic appointment enquiry', type: 'TEXT' },
    });
    expect((await stored(c)).revision).toBe(before.revision);
    expect((await stored(c)).lastWebhookAt).not.toBeNull();
    expect(
      (await db.collection(`clinics/${c.clinicId}/appointments`).get()).size,
    ).toBe(0);
    expect(
      (await db.collection(`clinics/${c.clinicId}/messages`).get()).size,
    ).toBe(0);
  });
  it('deduplicates 100 simultaneous deliveries across independent clients', async () => {
    const s = setup(),
      c = await ready(s),
      raw = bytes(payload(c.data.phoneNumberId));
    const other = new FirebaseWhatsAppWebhookService(
      secondDb,
      new FirebaseWhatsAppConnectionService(
        secondDb,
        secondAccess,
        vault,
        null,
      ),
      vault,
      config,
    );
    const receipts = await Promise.all(
      Array.from({ length: 100 }, (_, i) =>
        (i % 2 ? other : s.webhooks).ingest(raw, sign(raw)),
      ),
    );
    expect(receipts.reduce((sum, r) => sum + r.enqueuedCount, 0)).toBe(1);
    expect(receipts.reduce((sum, r) => sum + r.duplicateCount, 0)).toBe(99);
    expect(
      (
        await db
          .collection('whatsappWebhookEvents')
          .where('clinicId', '==', c.clinicId)
          .get()
      ).size,
    ).toBe(1);
  }, 60000);
  it('routes multiple clinics from stored phone claims and rejects event-key reuse across tenants', async () => {
    const s = setup(),
      a = await ready(s),
      b = await ready(s),
      id = 'wamid.' + randomUUID();
    const first = payload(a.data.phoneNumberId, id),
      second = payload(b.data.phoneNumberId);
    const raw = bytes({
      ...first,
      entry: [...first.entry, ...second.entry],
      clinicId: b.clinicId,
    });
    expect((await s.webhooks.ingest(raw, sign(raw))).enqueuedCount).toBe(2);
    const collision = bytes(payload(b.data.phoneNumberId, id));
    await expect(
      s.webhooks.ingest(collision, sign(collision)),
    ).rejects.toMatchObject({ code: 'INVALID_WEBHOOK_PAYLOAD' });
    expect(
      (
        await db.doc('whatsappWebhookEvents/' + nativeWebhookKey(id)).get()
      ).data()?.clinicId,
    ).toBe(a.clinicId);
  });
  it('keeps the first normalized payload immutable on changed duplicate deliveries', async () => {
    const s = setup(),
      c = await ready(s),
      id = 'wamid.' + randomUUID();
    for (const text of ['first message', 'changed retry']) {
      const raw = bytes(payload(c.data.phoneNumberId, id, text));
      await s.webhooks.ingest(raw, sign(raw));
    }
    const event = webhookRecordSchema.parse(
      (
        await db.doc('whatsappWebhookEvents/' + nativeWebhookKey(id)).get()
      ).data(),
    );
    expect(event.payloadJson).toMatchObject({
      content: { text: 'first message' },
    });
  });
  it.each(['DISABLED', 'SUSPENDED'] as const)(
    'minimizes and permanently suppresses acknowledged %s destinations',
    async (state) => {
      const s = setup(),
        c = await ready(s),
        id = 'wamid.' + randomUUID(),
        raw = bytes(payload(c.data.phoneNumberId, id));
      if (state === 'DISABLED') await edit(c, { connectionStatus: 'DISABLED' });
      else
        await db.doc('clinics/' + c.clinicId).update({ status: 'SUSPENDED' });
      expect((await s.webhooks.ingest(raw, sign(raw))).enqueuedCount).toBe(0);
      const ref = db.doc('whatsappWebhookEvents/' + nativeWebhookKey(id));
      expect(ref).toBeDefined();
      expect(webhookRecordSchema.parse((await ref.get()).data())).toMatchObject(
        {
          payloadJson: null,
          processingStatus: 'SUPPRESSED',
          workPending: false,
        },
      );
      await edit(c, { connectionStatus: 'PENDING' });
      await db.doc('clinics/' + c.clinicId).update({ status: 'ACTIVE' });
      expect((await s.webhooks.ingest(raw, sign(raw))).duplicateCount).toBe(1);
      expect((await ref.get()).data()?.processingStatus).toBe('SUPPRESSED');
    },
  );
  it('rejects missing/forged signatures before parsing and accepts only the original byte representation', async () => {
    const s = setup(),
      c = await ready(s),
      raw = bytes(payload(c.data.phoneNumberId));
    for (const signature of [undefined, 'sha256=' + '0'.repeat(64)])
      await expect(s.webhooks.ingest(raw, signature)).rejects.toMatchObject({
        status: 401,
      });
    await expect(
      s.webhooks.ingest(Buffer.from(raw.toString() + ' '), sign(raw)),
    ).rejects.toMatchObject({ status: 401 });
    const bad = Buffer.from('{');
    await expect(s.webhooks.ingest(bad, sign(bad))).rejects.toMatchObject({
      status: 400,
    });
    for (const nonObject of [[], null]) {
      const b = bytes(nonObject);
      await expect(s.webhooks.ingest(b, sign(b))).rejects.toMatchObject({
        status: 400,
      });
    }
    expect(
      (
        await db
          .collection('whatsappWebhookEvents')
          .where('clinicId', '==', c.clinicId)
          .get()
      ).size,
    ).toBe(0);
  });
  it('rejects unknown destinations and corrupt claims without partially storing known events', async () => {
    const s = setup(),
      c = await ready(s),
      unknown = input(),
      known = payload(c.data.phoneNumberId),
      bad = payload(unknown.phoneNumberId);
    const raw = bytes({ ...known, entry: [...known.entry, ...bad.entry] });
    await expect(s.webhooks.ingest(raw, sign(raw))).rejects.toMatchObject({
      code: 'WEBHOOK_CONNECTION_NOT_FOUND',
    });
    expect(
      (
        await db
          .collection('whatsappWebhookEvents')
          .where('clinicId', '==', c.clinicId)
          .get()
      ).size,
    ).toBe(0);
  });
  it('fences a connection change between claim resolution and receipt commit', async () => {
    const s = setup(),
      c = await ready(s),
      raw = bytes(payload(c.data.phoneNumberId));
    const load = s.connections.load.bind(s.connections);
    const spy = vi
      .spyOn(s.connections, 'load')
      .mockImplementationOnce(async (...args) => {
        const row = await load(...args);
        await db.doc('clinics/' + c.clinicId).update({ status: 'SUSPENDED' });
        return row;
      });
    try {
      expect((await s.webhooks.ingest(raw, sign(raw))).enqueuedCount).toBe(0);
    } finally {
      spy.mockRestore();
    }
    expect(
      (
        await db
          .collection('whatsappWebhookEvents')
          .where('clinicId', '==', c.clinicId)
          .get()
      ).docs[0]?.data().processingStatus,
    ).toBe('SUPPRESSED');
  });
  it('stores delivery/read/failure status events and ignores unsupported envelopes', async () => {
    const s = setup(),
      c = await ready(s),
      body = payload(c.data.phoneNumberId);
    const raw = bytes({
      object: body.object,
      entry: [
        {
          changes: [
            {
              field: 'messages',
              value: {
                metadata: { phone_number_id: c.data.phoneNumberId },
                statuses: [
                  {
                    id: 'wamid.' + randomUUID(),
                    recipient_id: '14155550101',
                    timestamp: '1792323000',
                    status: 'read',
                  },
                  {
                    id: 'wamid.' + randomUUID(),
                    recipient_id: '14155550101',
                    timestamp: '1792323000',
                    status: 'failed',
                    errors: [{ code: 131047 }],
                  },
                ],
              },
            },
          ],
        },
      ],
    });
    expect((await s.webhooks.ingest(raw, sign(raw))).enqueuedCount).toBe(2);
    const noop = bytes({ object: 'unsupported' });
    expect(await s.webhooks.ingest(noop, sign(noop))).toEqual({
      accepted: true,
      enqueuedCount: 0,
      duplicateCount: 0,
    });
  });
  it('requires configured receive services and rejects oversized payloads/batches', async () => {
    const s = setup(),
      disabled = new FirebaseWhatsAppWebhookService(
        db,
        s.connections,
        vault,
        null,
      );
    await expect(disabled.ingest(Buffer.from('{}'), 'x')).rejects.toMatchObject(
      { status: 503 },
    );
    const large = Buffer.alloc(256 * 1024 + 1);
    await expect(s.webhooks.ingest(large, sign(large))).rejects.toMatchObject({
      status: 413,
    });
    const c = await ready(s),
      p = payload(c.data.phoneNumberId);
    const raw = bytes({
      ...p,
      entry: Array.from(
        { length: 101 },
        () => payload(c.data.phoneNumberId).entry[0],
      ),
    });
    await expect(s.webhooks.ingest(raw, sign(raw))).rejects.toMatchObject({
      code: 'WEBHOOK_BATCH_LIMIT',
    });
  });
});

describe('native webhook callback verification', () => {
  it('validates encrypted per-clinic tokens, preserves subscription and configuration revision, and returns an unchanged challenge', async () => {
    const s = setup(),
      c = await ready(s);
    await edit(c, {
      phoneRegistrationStatus: 'REGISTERED',
      subscriptionStatus: 'SUBSCRIBED',
    });
    const before = await stored(c);
    expect(
      await s.webhooks.verify('subscribe', c.data.verifyToken, '00123456'),
    ).toBe('00123456');
    const row = await stored(c);
    expect(row.revision).toBe(before.revision);
    expect(row.subscriptionStatus).toBe('SUBSCRIBED');
    expect(row.callbackAppId).toBe(config.appId);
    const audit = (
      await db
        .collection(`clinics/${c.clinicId}/auditLogs`)
        .where('action', '==', 'WHATSAPP_CALLBACK_VERIFIED')
        .get()
    ).docs[0]?.data();
    expect(audit).toMatchObject({
      actorType: 'SYSTEM',
      entityId: row.id,
      appId: config.appId,
    });
    expect(JSON.stringify(audit)).not.toContain(c.data.verifyToken);
    expect((await s.connections.get(c.actor, c.clinicId)).ready).toBe(true);
    for (const args of [
      ['subscribe', 'wrong-token-long-enough', 'x'],
      ['unsubscribe', c.data.verifyToken, 'x'],
      ['subscribe', c.data.verifyToken, ['x']],
    ])
      await expect(
        s.webhooks.verify(...(args as [unknown, unknown, unknown])),
      ).rejects.toMatchObject({ status: 403 });
  });
  it('platform token mode cannot be bypassed with a clinic token; the fact projects asynchronously', async () => {
    const s = setup(true),
      c = await ready(s);
    await expect(
      s.webhooks.verify('subscribe', c.data.verifyToken, 'x'),
    ).rejects.toMatchObject({ status: 403 });
    await s.webhooks.verify('subscribe', platformToken, 'abc');
    expect((await stored(c)).callbackVerifiedAt).toBeNull();
    await s.webhooks.projectCallback();
    expect((await stored(c)).callbackVerifiedAt).not.toBeNull();
    const after = await ready(s);
    expect((await stored(after)).callbackVerifiedAt).not.toBeNull();
  });
  it('does not activate unvalidated, locked, review-required or wrong-app connections', async () => {
    const s = setup(true),
      c = await ready(s);
    await edit(c, {
      phoneRegistrationStatus: 'REGISTERED',
      subscriptionStatus: 'SUBSCRIBED',
      providerReviewRequired: true,
    });
    await s.webhooks.verify('subscribe', platformToken, 'x');
    await s.webhooks.projectCallback();
    expect((await s.connections.get(c.actor, c.clinicId)).ready).toBe(false);
    await edit(c, {
      providerReviewRequired: false,
      providerAppId: '987654321',
      callbackAppId: '987654321',
      callbackVerifiedAt: at(),
    });
    expect((await s.connections.get(c.actor, c.clinicId)).ready).toBe(false);
    await s.connections.validate(c.actor, c.clinicId);
    const row = await stored(c);
    expect(row.providerAppId).toBe(config.appId);
    expect(row.subscriptionStatus).toBe('NOT_CONFIGURED');
    expect(row.phoneRegistrationStatus).toBe('NOT_REGISTERED');
  });
  it('processes resumable pages and fences a concurrent registry writer', async () => {
    const s = setup(true),
      base = await ready(s),
      row = await stored(base),
      owned: string[] = [];
    try {
      const batch = db.batch();
      for (let i = 0; i < 51; i++) {
        const cid = randomUUID(),
          id = randomUUID(),
          data = input();
        owned.push(cid);
        batch.set(db.doc('clinics/' + cid), {
          id: cid,
          status: 'ACTIVE',
          deletedAt: null,
        });
        batch.set(db.doc(`clinics/${cid}/whatsappConnections/main`), {
          ...row,
          id,
          clinicId: cid,
          phoneNumberId: data.phoneNumberId,
          wabaId: data.wabaId,
          verifyTokenHash: whatsAppLookupKey(data.verifyToken),
          ...vault.seal(cid, id, {
            accessToken: data.accessToken,
            verifyToken: data.verifyToken,
            registrationPin: null,
          }),
        });
        for (const [kind, value] of [
          ['phone', data.phoneNumberId],
          ['verify', data.verifyToken],
        ] as const)
          batch.set(
            db.doc(
              `whatsapp${kind === 'phone' ? 'Phone' : 'Verify'}Claims/${whatsAppLookupKey(value)}`,
            ),
            {
              clinicId: cid,
              connectionId: id,
              kind,
              digest: whatsAppLookupKey(value),
            },
          );
      }
      batch.set(db.doc('whatsappAccountRegistry/main'), {
        revision: randomUUID(),
      });
      await batch.commit();
      await s.webhooks.verify('subscribe', platformToken, 'x');
      // eslint-disable-next-line @typescript-eslint/unbound-method -- Invoked with the original transaction through apply below.
      const original = ConditionalTransaction.prototype.query;
      const spy = vi
        .spyOn(ConditionalTransaction.prototype, 'query')
        .mockImplementationOnce(async function (
          this: ConditionalTransaction,
          ...args
        ) {
          const snapshot = await original.apply(this, args);
          await ready(s);
          return snapshot;
        });
      try {
        await s.webhooks.projectCallback();
        expect(spy.mock.calls.length).toBeGreaterThan(1);
      } finally {
        spy.mockRestore();
      }
      expect(
        (await db.doc('whatsappCallbackJobs/META').get()).data()?.workPending,
      ).toBe(true);
      const created = await ready(s);
      expect((await stored(created)).callbackVerifiedAt).not.toBeNull();
      for (
        let i = 0;
        i < 6 &&
        (await db.doc('whatsappCallbackJobs/META').get()).data()?.workPending;
        i++
      )
        await s.webhooks.projectCallback();
      expect(
        (await db.doc('whatsappCallbackJobs/META').get()).data()?.workPending,
      ).toBe(false);
      for (const cid of owned)
        expect(
          (await db.doc(`clinics/${cid}/whatsappConnections/main`).get()).data()
            ?.callbackAppId,
        ).toBe(config.appId);
    } finally {
      for (const cid of owned)
        await db.recursiveDelete(db.doc('clinics/' + cid));
    }
  }, 60000);
  it('does not dispatch an approved provider operation after its app configuration changes', async () => {
    const s = setup(),
      c = await ready(s);
    const provider = {
      registerPhoneNumber: vi.fn().mockResolvedValue(undefined),
      subscribeBusinessAccount: vi.fn().mockResolvedValue(undefined),
      unsubscribeBusinessAccount: vi.fn().mockResolvedValue(undefined),
    };
    const ops = new FirebaseWhatsAppOperationsService(
      db,
      access,
      s.connections,
      vault,
      provider,
      undefined,
      null,
      undefined,
      config.appId,
    );
    const spy = vi.spyOn(ops, 'run').mockResolvedValueOnce(undefined);
    try {
      await expect(ops.register(c.actor, c.clinicId)).rejects.toMatchObject({
        code: 'WHATSAPP_OPERATION_PENDING',
      });
    } finally {
      spy.mockRestore();
    }
    const id = (await stored(c)).operationId;
    if (!id) throw new Error('Missing approved operation');
    const changed = new FirebaseWhatsAppOperationsService(
      db,
      access,
      s.connections,
      vault,
      provider,
      undefined,
      null,
      undefined,
      '987654321',
    );
    await changed.run(id);
    expect((await changed.status(c.actor, c.clinicId, id)).status).toBe(
      'FAILED',
    );
    expect(provider.registerPhoneNumber).not.toHaveBeenCalled();
  });
  it('serves raw HTTP verification and signature ingestion before JSON middleware', async () => {
    const s = setup(),
      c = await ready(s);
    const app = createFirebaseApplication({
      access,
      whatsAppWebhooks: s.webhooks,
      sessions: new AuthSessionService(db, authProvider),
      rateLimiter: new AuthRateLimiter(db),
      allowedOrigins: [],
      secureCookies: false,
      readiness: () => Promise.resolve(),
    });
    const verified = await request(app).get('/webhooks/whatsapp').query({
      'hub.mode': 'subscribe',
      'hub.verify_token': c.data.verifyToken,
      'hub.challenge': '00123',
    });
    expect(verified.status).toBe(200);
    expect(verified.text).toBe('00123');
    const raw = Buffer.from(
      JSON.stringify(payload(c.data.phoneNumberId), null, 2),
    );
    const sent = await request(app)
      .post('/webhooks/whatsapp')
      .set('content-type', 'application/json')
      .set('x-hub-signature-256', sign(raw))
      .send(raw.toString());
    expect(sent.status).toBe(200);
    expect(sent.body).toEqual({
      accepted: true,
      enqueuedCount: 1,
      duplicateCount: 0,
    });
    expect(
      (
        await request(app)
          .post('/webhooks/whatsapp')
          .set('content-type', 'application/json')
          .set('content-encoding', 'gzip')
          .send('{}')
      ).status,
    ).toBe(415);
  });
});
