import { randomUUID } from 'node:crypto';
import { afterAll, describe, expect, it } from 'vitest';
import request from 'supertest';
import {
  offlinePaymentSchema,
  offlinePaymentListSchema,
  planFeatureKeyValues,
} from '@clinic/contracts';
import {
  db,
  secondDb,
  access,
  secondAccess,
  fixture,
  authProvider,
} from './helpers/whatsapp-fixture.js';
import { FirebasePaymentService } from '../src/billing/payment.service.js';
import { FirebasePlanService } from '../src/billing/plan.service.js';
import { FirebaseSubscriptionService } from '../src/billing/subscription.service.js';
import { subscriptionRecordSchema } from '../src/billing/billing-records.js';
import { createFirebaseApplication } from '../src/app.js';
import { AuthSessionService } from '../src/identity/auth-session.service.js';
import { AuthRateLimiter } from '../src/identity/auth-rate-limiter.js';

const payments = new FirebasePaymentService(db, access),
  secondPayments = new FirebasePaymentService(secondDb, secondAccess),
  plans = new FirebasePlanService(db, access),
  subscriptions = new FirebaseSubscriptionService(db, access);
const ownedPlans: { id: string; code: string }[] = [];
afterAll(async () => {
  for (const plan of ownedPlans) {
    await db.doc('plans/' + plan.id).delete();
    await db.doc('planCodes/' + plan.code).delete();
    const audit = await db
      .collection('platformAuditLogs')
      .where('entityId', '==', plan.id)
      .get();
    await Promise.all(audit.docs.map((doc) => doc.ref.delete()));
  }
});

async function configured() {
  const c = await fixture();
  await db.doc('clinics/' + c.clinicId).update({
    name: 'Synthetic payment clinic',
    slug: 'payment-' + c.clinicId,
    ownerUids: [c.uid],
    whatsappStatus: null,
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  });
  await db
    .doc('users/' + c.uid)
    .update({ 'profile.platformRole': 'PLATFORM_OWNER' });
  return { ...c, actor: await access.authenticate('Bearer ' + c.token) };
}
const input = (extra: Record<string, unknown> = {}) => ({
  idempotencyKey: randomUUID(),
  amountMinor: 12500,
  method: 'UPI',
  paidAt: '2026-10-01T10:00:00.000Z',
  periodFrom: '2026-10-01',
  periodTo: '2026-10-31',
  ...extra,
});
async function subscribe(
  c: Awaited<ReturnType<typeof configured>>,
  currency = 'INR',
) {
  const plan = await plans.create(c.actor, {
    name: 'Synthetic payment plan',
    code: 'PAY_' + randomUUID().replaceAll('-', '_'),
    priceMinor: 12500,
    currency,
    doctorLimit: 10,
    receptionistLimit: 10,
    features: [...planFeatureKeyValues],
  });
  ownedPlans.push(plan);
  return subscriptions.create(c.actor, c.clinicId, {
    planId: plan.id,
    currency,
    startsAt: '2026-10-01T00:00:00.000Z',
    endsAt: '2026-11-01T00:00:00.000Z',
  });
}

describe('native retained offline payment ledger', () => {
  it('records an actual payment and atomic audit, keeping private metadata out of all responses', async () => {
    const c = await configured(),
      body = input({ reference: '  SYN-REF  ', notes: '  Offline receipt  ' });
    const result = offlinePaymentSchema.parse(
      await payments.create(c.actor, c.clinicId, body, 'synthetic-request'),
    );
    expect(result).toMatchObject({
      amountMinor: 12500,
      currency: 'INR',
      subscription: null,
      reference: 'SYN-REF',
      notes: 'Offline receipt',
      clinic: { id: c.clinicId },
      recordedBy: { id: c.uid },
    });
    expect(await payments.get(c.actor, result.id)).toEqual(result);
    expect(await payments.list(c.actor, { clinicId: c.clinicId })).toEqual({
      items: [result],
      nextCursor: null,
      truncated: false,
    });
    const audit = await db
      .collection('platformAuditLogs')
      .where('entityId', '==', result.id)
      .get();
    expect(audit.size).toBe(1);
    expect(audit.docs[0]?.data()).toMatchObject({
      action: 'PLATFORM_PAYMENT_RECORDED',
      actorUserId: c.uid,
      clinicId: c.clinicId,
      requestId: 'synthetic-request',
      before: {},
      after: result,
    });
    const raw = await payments.get(c.actor, result.id);
    for (const key of [
      'recordedByUid',
      'recordedByUserId',
      'clinicId',
      'subscriptionId',
      'idempotencyKey',
    ])
      expect(raw).not.toHaveProperty(key);
    expect(
      (
        await db
          .doc(`clinics/${c.clinicId}/paymentRequests/${body.idempotencyKey}`)
          .get()
      ).data(),
    ).toEqual({ paymentId: result.id });
  });

  it('deduplicates concurrent requests from independent Firestore clients, recording exactly one audit', async () => {
    const c = await configured(),
      body = input();
    const results = await Promise.all(
      Array.from({ length: 6 }, (_, i) =>
        (i % 2 ? payments : secondPayments).create(c.actor, c.clinicId, body),
      ),
    );
    expect(new Set(results.map((row) => row.id)).size).toBe(1);
    const canonical = await payments.create(c.actor, c.clinicId.toUpperCase(), {
      ...body,
      idempotencyKey: body.idempotencyKey.toUpperCase(),
    });
    expect(canonical.id).toBe(results[0]?.id);
    expect((await payments.get(c.actor, canonical.id.toUpperCase())).id).toBe(
      canonical.id,
    );
    expect(
      (
        await db
          .collection('payments')
          .where('clinicId', '==', c.clinicId)
          .get()
      ).size,
    ).toBe(1);
    expect(
      (
        await db
          .collection('platformAuditLogs')
          .where('entityId', '==', results[0]?.id)
          .get()
      ).size,
    ).toBe(1);
    await expect(
      payments.create(c.actor, c.clinicId, { ...body, amountMinor: 1 }),
    ).rejects.toMatchObject({
      status: 409,
      code: 'PAYMENT_IDEMPOTENCY_CONFLICT',
    });
    await expect(
      payments.create(c.actor, c.clinicId, {
        ...body,
        notes: 'Different receipt',
      }),
    ).rejects.toMatchObject({ status: 409 });
  });

  it('keeps request keys clinic scoped and rejects a foreign subscription', async () => {
    const a = await configured(),
      b = await configured(),
      sub = await subscribe(b),
      body = input();
    const first = await payments.create(a.actor, a.clinicId, body);
    const second = await payments.create(a.actor, b.clinicId, body);
    expect(first.id).not.toBe(second.id);
    await expect(
      payments.create(a.actor, a.clinicId, input({ subscriptionId: sub.id })),
    ).rejects.toMatchObject({
      status: 404,
      code: 'PAYMENT_SUBSCRIPTION_NOT_FOUND',
    });
    expect(
      (
        await db
          .collection('payments')
          .where('clinicId', '==', a.clinicId)
          .get()
      ).size,
    ).toBe(1);
  });

  it('uses subscription currency and current subscription/plan references without changing entitlements', async () => {
    const c = await configured(),
      sub = await subscribe(c, 'USD');
    const ref = db.doc('clinicSubscriptions/' + c.clinicId),
      before = subscriptionRecordSchema.parse((await ref.get()).data());
    const payment = await payments.create(
      c.actor,
      c.clinicId,
      input({ subscriptionId: sub.id }),
    );
    expect(payment).toMatchObject({
      currency: 'USD',
      subscription: { id: sub.id, plan: { id: sub.plan.id } },
    });
    expect(subscriptionRecordSchema.parse((await ref.get()).data())).toEqual(
      before,
    );
    await expect(
      payments.create(
        c.actor,
        c.clinicId,
        input({ subscriptionId: sub.id, currency: 'INR' }),
      ),
    ).rejects.toMatchObject({
      status: 400,
      code: 'PAYMENT_CURRENCY_MISMATCH',
      details: { expectedCurrency: 'USD' },
    });
    await expect(
      payments.create(c.actor, c.clinicId, input({ currency: 'USD' })),
    ).rejects.toMatchObject({ code: 'PAYMENT_CURRENCY_MISMATCH' });
    await subscriptions.update(c.actor, c.clinicId, {
      endsAt: '2026-12-01T00:00:00.000Z',
    });
    expect((await payments.get(c.actor, payment.id)).subscription?.endsAt).toBe(
      '2026-12-01T00:00:00.000Z',
    );
  });

  it('requires current platform authority for every action, even for clinic owners and stale actors', async () => {
    const c = await configured(),
      regular = await fixture(),
      payment = await payments.create(c.actor, c.clinicId, input());
    for (const run of [
      () => payments.list(regular.actor, {}),
      () => payments.get(regular.actor, payment.id),
      () => payments.create(regular.actor, c.clinicId, input()),
    ])
      await expect(run()).rejects.toMatchObject({ status: 403 });
    await db.doc('users/' + c.uid).update({ 'profile.platformRole': null });
    await expect(payments.get(c.actor, payment.id)).rejects.toMatchObject({
      status: 403,
    });
    await expect(payments.list(c.actor, {})).rejects.toMatchObject({
      status: 403,
    });
    await expect(
      payments.create(c.actor, c.clinicId, input()),
    ).rejects.toMatchObject({ status: 403 });
  });

  it.each([
    [{ amountMinor: 0 }, 'PAYMENT_INPUT_INVALID'],
    [{ periodTo: '2026-09-30' }, 'PAYMENT_PERIOD_INVALID'],
    [{ paidAt: 'invalid' }, 'PAYMENT_INPUT_INVALID'],
    [{ arbitrary: true }, 'PAYMENT_INPUT_INVALID'],
  ])(
    'rejects invalid payment inputs without creating a record: %j',
    async (patch, code) => {
      const c = await configured();
      await expect(
        payments.create(c.actor, c.clinicId, input(patch)),
      ).rejects.toMatchObject({ status: 400, code });
      expect(
        (
          await db
            .collection('payments')
            .where('clinicId', '==', c.clinicId)
            .get()
        ).empty,
      ).toBe(true);
    },
  );

  it('validates nonexistent references and list constraints', async () => {
    const c = await configured();
    await expect(
      payments.create(c.actor, randomUUID(), input()),
    ).rejects.toMatchObject({ status: 404, code: 'PAYMENT_CLINIC_NOT_FOUND' });
    await expect(payments.get(c.actor, randomUUID())).rejects.toMatchObject({
      status: 404,
      code: 'PAYMENT_NOT_FOUND',
    });
    await expect(
      payments.list(c.actor, {
        paidFrom: '2026-10-02T00:00:00.000Z',
        paidTo: '2026-10-01T00:00:00.000Z',
      }),
    ).rejects.toMatchObject({
      status: 400,
      code: 'PAYMENT_DATE_RANGE_INVALID',
    });
    await expect(payments.list(c.actor, { limit: 101 })).rejects.toMatchObject({
      status: 400,
    });
    expect(await payments.list(c.actor, { cursor: randomUUID() })).toEqual({
      items: [],
      nextCursor: null,
      truncated: false,
    });
  });

  it('paginates deterministically, applying all filters and inclusive timestamp boundaries', async () => {
    const c = await configured(),
      other = await configured(),
      sub = await subscribe(c);
    const rows = [];
    for (let i = 0; i < 5; i++)
      rows.push(
        await payments.create(
          c.actor,
          c.clinicId,
          input({ subscriptionId: sub.id }),
        ),
      );
    for (const row of rows)
      await db
        .doc('payments/' + row.id)
        .update({ createdAt: '2026-10-01T10:00:00.000Z' });
    await payments.create(c.actor, c.clinicId, input({ method: 'CASH' }));
    await payments.create(c.actor, other.clinicId, input());
    const query = {
      clinicId: c.clinicId,
      subscriptionId: sub.id,
      method: 'UPI',
      limit: '2',
      paidFrom: '2026-10-01T10:00:00.000Z',
      paidTo: '2026-10-01T10:00:00.000Z',
    };
    const ids: string[] = [];
    let cursor: string | undefined;
    do {
      const page = offlinePaymentListSchema.parse(
        await payments.list(c.actor, {
          ...query,
          ...(cursor ? { cursor } : {}),
        }),
      );
      ids.push(...page.items.map((row) => row.id));
      cursor = page.nextCursor ?? undefined;
      expect(page.truncated).toBe(cursor !== undefined);
    } while (cursor);
    expect(ids).toEqual(
      rows
        .map((row) => row.id)
        .sort()
        .reverse(),
    );
    expect(
      (await payments.list(c.actor, { clinicId: c.clinicId, method: 'CASH' }))
        .items,
    ).toHaveLength(1);
    expect(
      (
        await payments.list(c.actor, {
          clinicId: c.clinicId,
          paidFrom: '2026-10-01T10:00:00.001Z',
        })
      ).items,
    ).toEqual([]);
  });

  it('serves all three authenticated HTTP contracts and includes server request correlation in the audit', async () => {
    const c = await configured();
    const app = createFirebaseApplication({
      access,
      payments,
      sessions: new AuthSessionService(db, authProvider),
      rateLimiter: new AuthRateLimiter(db),
      readiness: () => Promise.resolve(),
      allowedOrigins: [],
      secureCookies: true,
    });
    const headers = { Authorization: 'Bearer ' + c.token };
    await request(app).get('/api/v1/platform/payments').expect(401);
    const response = await request(app)
      .post(`/api/v1/platform/clinics/${c.clinicId}/payments`)
      .set(headers)
      .send(input())
      .expect(201);
    const payment = offlinePaymentSchema.parse(response.body);
    const list = await request(app)
      .get('/api/v1/platform/payments?clinicId=' + c.clinicId)
      .set(headers)
      .expect(200);
    expect(offlinePaymentListSchema.parse(list.body).items[0]).toEqual(payment);
    const detail = await request(app)
      .get('/api/v1/platform/payments/' + payment.id)
      .set(headers)
      .expect(200);
    expect(offlinePaymentSchema.parse(detail.body)).toEqual(payment);
    const audit = await db
      .collection('platformAuditLogs')
      .where('entityId', '==', payment.id)
      .get();
    expect(audit.docs[0]?.data().requestId).toBe(
      response.headers['x-request-id'],
    );
    await request(app)
      .post(`/api/v1/platform/clinics/${c.clinicId}/payments`)
      .set(headers)
      .send(input({ currency: 'USD' }))
      .expect(400);
  });
});
