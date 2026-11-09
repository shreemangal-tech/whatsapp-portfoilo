import { randomUUID } from 'node:crypto';
import { describe, expect, it, vi } from 'vitest';
import request from 'supertest';
import { FirebaseMetrics } from '../src/observability/metrics.service.js';
import { createFirebaseApplication } from '../src/app.js';
import { AuthSessionService } from '../src/identity/auth-session.service.js';
import { AuthRateLimiter } from '../src/identity/auth-rate-limiter.js';
import { db, access, authProvider } from './helpers/whatsapp-fixture.js';
import { setup } from './helpers/patient-appointment-fixture.js';
import { nativeMessageSchema } from '../src/whatsapp/message-records.js';

function app(metrics: FirebaseMetrics) {
  return createFirebaseApplication({
    metrics,
    access,
    sessions: new AuthSessionService(db, authProvider),
    rateLimiter: new AuthRateLimiter(db),
    allowedOrigins: ['http://localhost:3000'],
    secureCookies: false,
    readiness: () => Promise.resolve(),
  });
}
function gauge(body: string, name: string) {
  const line = body.split('\n').find((row) => row.startsWith(name + ' '));
  if (!line) throw new Error('METRIC_MISSING');
  return Number(line.slice(name.length + 1));
}
describe('private real-persistence Prometheus metrics', () => {
  it('fails closed in cloud without a token and checks a configured token exactly', async () => {
    const closed = app(new FirebaseMetrics(db, undefined));
    expect((await request(closed).get('/metrics')).body).toMatchObject({
      code: 'METRICS_AUTHENTICATION_REQUIRED',
    });
    const secured = app(new FirebaseMetrics(db, 'synthetic-metrics-secret'));
    for (const token of [
      undefined,
      'Bearer wrong',
      'bearer synthetic-metrics-secret',
    ]) {
      const query = request(secured).get('/metrics');
      if (token) query.set('Authorization', token);
      expect((await query).status).toBe(401);
    }
    const good = await request(secured)
      .get('/metrics')
      .set('Authorization', 'Bearer synthetic-metrics-secret');
    expect(good.status).toBe(200);
    expect(good.headers['content-type']).toContain('text/plain');
    expect(good.text).not.toContain('synthetic-metrics-secret');
  });
  it('exports actual message, webhook, reminder and handoff counts across clinic scopes', async () => {
    const s = await setup(),
      metrics = new FirebaseMetrics(db, undefined, true),
      before = await metrics.render(),
      template = nativeMessageSchema.parse(
        (await s.col('messages').get()).docs[0]?.data(),
      ),
      at = Date.now();
    const records = [
      { status: 'FAILED', outboundSendState: 'REJECTED', age: 0 },
      { status: 'QUEUED', outboundSendState: 'UNCERTAIN', age: 0 },
      { status: 'QUEUED', outboundSendState: 'NOT_STARTED', age: 3 * 60000 },
      { status: 'QUEUED', outboundSendState: 'NOT_STARTED', age: 11 * 60000 },
      { status: 'QUEUED', outboundSendState: 'NOT_STARTED', age: 0 },
      { status: 'SENT', outboundSendState: 'ACKNOWLEDGED', age: 20 * 60000 },
    ];
    const batch = db.batch();
    for (const record of records) {
      const id = randomUUID();
      batch.create(
        s.col('messages').doc(id),
        nativeMessageSchema.parse({
          ...template,
          ...record,
          id,
          direction: 'OUTBOUND',
          senderType: 'USER',
          sentByUserId: s.c.uid,
          createdAt: new Date(at - record.age).toISOString(),
        }),
      );
    }
    await batch.commit();
    const event = (
      await db
        .collection('whatsappWebhookEvents')
        .where('clinicId', '==', s.c.clinicId)
        .get()
    ).docs[0];
    if (!event) throw new Error('TEST_EVENT_REQUIRED');
    await s
      .col('conversations')
      .doc(s.source.conversationId)
      .update({ mode: 'HUMAN', handoffRequestedAt: new Date().toISOString() });
    // Booking writes real domain reminders; pending fresh confirmation messages
    // do not contribute to the old-dispatch gauges.
    await s
      .col('conversations')
      .doc(s.source.conversationId)
      .update({ mode: 'BOT' });
    await s.book();
    await event.ref.update({ processingStatus: 'FAILED' });
    const reminder = (await s.col('reminders').get()).docs[0];
    if (!reminder) throw new Error('TEST_REMINDER_REQUIRED');
    await reminder.ref.update({ status: 'FAILED' });
    await s
      .col('conversations')
      .doc(s.source.conversationId)
      .update({ mode: 'HUMAN' });
    const after = await metrics.render();
    for (const [name, delta] of [
      ['clinic_failed_outbound_messages', 2],
      ['clinic_uncertain_outbound_messages', 1],
      ['clinic_pending_outbound_messages_warning', 2],
      ['clinic_pending_outbound_messages_critical', 1],
      ['clinic_failed_webhook_events', 1],
      ['clinic_failed_reminders', 1],
      ['clinic_handoff_waiting', 1],
    ] as const)
      expect(gauge(after, name) - gauge(before, name)).toBe(delta);
    expect(after).not.toContain(s.c.clinicId);
    expect(after).not.toContain('14155550101');
  }, 60000);
  it('uses trusted route templates and a fixed fallback without query/URL/token values', async () => {
    const instance = app(new FirebaseMetrics(db, undefined, true));
    await request(instance).get('/health/live?patient=PRIVATE_QUERY');
    await request(instance).get('/health/live');
    await request(instance)
      .get('/api/v1/platform/clinics/PRIVATE_ID/owner-invitation/resend')
      .set('Authorization', 'Bearer PRIVATE_TOKEN');
    await request(instance).post(
      '/api/v1/platform/clinics/PRIVATE_ID/owner-invitation/resend',
    );
    const result = await request(instance).get('/metrics');
    expect(result.text).toContain('route="/health/live",status="200"} 2');
    expect(result.text).toContain('route="<unmatched>"');
    expect(result.text).toContain(
      'route="/api/v1/platform/clinics/:clinicId/owner-invitation/resend"',
    );
    for (const privateValue of ['PRIVATE_QUERY', 'PRIVATE_ID', 'PRIVATE_TOKEN'])
      expect(result.text).not.toContain(privateValue);
  });
  it('returns a stable dependency error and enforces its read deadline', async () => {
    const metrics = new FirebaseMetrics(db, undefined, true);
    const failing = vi
      .spyOn(db, 'collectionGroup')
      .mockImplementationOnce(() => {
        throw new Error('PRIVATE_DEPENDENCY_DETAIL');
      });
    const result = await request(app(metrics)).get('/metrics');
    failing.mockRestore();
    expect(result.status).toBe(503);
    expect(result.body).toMatchObject({
      code: 'METRICS_DEPENDENCY_UNAVAILABLE',
    });
    expect(JSON.stringify(result.body)).not.toContain(
      'PRIVATE_DEPENDENCY_DETAIL',
    );
    const bounded = new FirebaseMetrics(
      db,
      undefined,
      true,
      () => new Date(),
      20,
    );
    // Isolate only a stalled aggregate dependency; the preceding test exercises
    // the real Firestore query plans and counter semantics.
    const stalled = vi
      .spyOn(
        bounded as unknown as { collect: () => Promise<string> },
        'collect',
      )
      .mockImplementation(() => new Promise(() => undefined));
    await expect(bounded.render()).rejects.toMatchObject({
      status: 503,
      code: 'METRICS_DEPENDENCY_UNAVAILABLE',
    });
    stalled.mockRestore();
  });
});
