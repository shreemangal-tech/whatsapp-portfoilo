import { randomUUID } from 'node:crypto';
import { createServer, type Server } from 'node:http';
import { once } from 'node:events';
import { describe, expect, it } from 'vitest';
import request from 'supertest';
import { conditionalTransaction } from '@clinic/firestore';
import {
  createConversationContext,
  conversationDetailSchema,
  conversationSummarySchema,
  conversationMessageSchema,
} from '@clinic/contracts';
import { FirebaseInboxService } from '../src/inbox/inbox.service.js';
import { FirebaseInboxLiveService } from '../src/inbox/inbox-live.service.js';
import { FirebaseConversationControlService } from '../src/whatsapp/conversation-control.service.js';
import {
  nativeConversationSchema,
  nativeMessageSchema,
} from '../src/whatsapp/message-records.js';
import { FirebasePatientsService } from '../src/patients/patients.service.js';
import { AuthSessionService } from '../src/identity/auth-session.service.js';
import { AuthRateLimiter } from '../src/identity/auth-rate-limiter.js';
import { createFirebaseApplication } from '../src/app.js';
import {
  db,
  secondDb,
  access,
  secondAccess,
  fixture,
  authProvider,
} from './helpers/whatsapp-fixture.js';
import { setup as bookingSetup } from './helpers/patient-appointment-fixture.js';

const inbox = new FirebaseInboxService(db, access);
async function setup() {
  const c = await fixture();
  const patient = await new FirebasePatientsService(db, access).create(
    c.actor,
    c.clinicId,
    { name: 'Inbox patient', whatsappE164: '+15550001111' },
  );
  const id = randomUUID(),
    at = new Date().toISOString();
  const ref = db.doc(`clinics/${c.clinicId}/conversations/${id}`);
  await ref.create(
    nativeConversationSchema.parse({
      id,
      clinicId: c.clinicId,
      patientId: patient.id,
      whatsappPhoneNumberId: '123456789',
      revision: randomUUID(),
      botContextJson: createConversationContext(new Date()),
      mode: 'BOT',
      status: 'OPEN',
      botState: 'ROOT_MENU',
      assignedUserId: null,
      handoffRequestedAt: null,
      takenOverAt: null,
      takenOverByUserId: null,
      lastInboundAt: at,
      lastOutboundAt: null,
      lastMessageAt: at,
      lastMessageId: null,
      lastMessageCreatedAt: null,
      unreadCount: 3,
      createdAt: at,
      updatedAt: at,
    }),
  );
  return { c, patient, id, ref, at };
}
type Setup = Awaited<ReturnType<typeof setup>>;
async function message(s: Setup, patch: Record<string, unknown> = {}) {
  const id = randomUUID();
  const row = nativeMessageSchema.parse({
    id,
    conversationId: s.id,
    clinicId: s.c.clinicId,
    connectionId: randomUUID(),
    providerAppId: '123456789',
    phoneNumberId: '123456789',
    peerE164: '+15550001111',
    createdAt: s.at,
    updatedAt: s.at,
    direction: 'INBOUND',
    senderType: 'PATIENT',
    status: 'RECEIVED',
    messageType: 'TEXT',
    textBody: 'Patient reply',
    structuredPayload: {
      type: 'TEXT',
      text: 'Patient reply',
      secret: 'private-secret',
    },
    providerPayloadJson: { secret: 'provider-private' },
    failureCode: null,
    failureMessage: 'private-provider-error',
    providerMessageId: 'wamid.' + id,
    sentByUserId: null,
    outboundSendState: 'NOT_STARTED',
    outboundSendAttempts: 0,
    outboundSendStartedAt: null,
    ...patch,
  });
  await db.doc(`clinics/${s.c.clinicId}/messages/${id}`).create(row);
  return row;
}
function application(
  live = new FirebaseInboxLiveService(inbox, {
    pollMs: 20,
    heartbeatMs: 100,
    lifetimeMs: 1500,
  }),
) {
  return createFirebaseApplication({
    access,
    sessions: new AuthSessionService(db, authProvider),
    rateLimiter: new AuthRateLimiter(db),
    allowedOrigins: ['https://admin.example.invalid'],
    secureCookies: true,
    readiness: () => Promise.resolve(),
    inbox: { service: inbox, live },
    conversationControls: new FirebaseConversationControlService(db, access),
  });
}

describe('Native Inbox persistence, public contracts and tenant boundaries', () => {
  it('rejects a message attributed to a nonexistent clinic sender', async () => {
    const s = await setup();
    await message(s, {
      direction: 'OUTBOUND',
      senderType: 'USER',
      sentByUserId: randomUUID(),
    });
    await expect(
      inbox.messages(s.c.actor, s.c.clinicId, s.id, {}),
    ).rejects.toMatchObject({ code: 'CONVERSATION_DATA_INCONSISTENT' });
  });
  it('uses deterministic conversation cursors with tied timestamps and scans past nonmatching rows', async () => {
    const s = await setup();
    const base = (await s.ref.get()).data();
    const ids = [s.id];
    for (let i = 0; i < 3; i++) {
      const id = randomUUID();
      ids.push(id);
      await s.ref.parent.doc(id).create({ ...base, id });
    }
    ids.sort();
    const page = await inbox.list(s.c.actor, s.c.clinicId, { limit: 2 });
    expect(page.map((row) => row.id)).toEqual(ids.slice(0, 2));
    expect(
      (
        await inbox.list(s.c.actor, s.c.clinicId, {
          cursor: page[1]?.id,
          limit: 2,
        })
      ).map((row) => row.id),
    ).toEqual(ids.slice(2));
    await s.ref.parent.doc(ids[3] ?? '').update({ mode: 'HUMAN' });
    expect(
      (
        await inbox.list(s.c.actor, s.c.clinicId, { mode: 'HUMAN', limit: 1 })
      )[0]?.id,
    ).toBe(ids[3]);
  });
  it('repeated unread reset does not create a live-event feedback loop', async () => {
    const s = await setup();
    await inbox.mutate(s.c.actor, s.c.clinicId, s.id, 'read', {});
    const before = await inbox.liveSnapshot(s.c.actor, s.c.clinicId);
    await inbox.mutate(s.c.actor, s.c.clinicId, s.id, 'read', {});
    expect(await inbox.liveSnapshot(s.c.actor, s.c.clinicId)).toBe(before);
    expect(
      (await db.collection(`clinics/${s.c.clinicId}/conversationEvents`).get())
        .size,
    ).toBe(1);
  });
  it('lists actual conversations with case-insensitive patient search, mode/status and handoff filters', async () => {
    const s = await setup();
    const m = await message(s);
    const rows = await inbox.list(s.c.actor, s.c.clinicId, {});
    expect(rows).toHaveLength(1);
    expect(conversationSummarySchema.parse(rows[0]).lastMessage?.id).toBe(m.id);
    expect(
      await inbox.list(s.c.actor, s.c.clinicId, { search: 'PATIENT' }),
    ).toHaveLength(1);
    expect(
      await inbox.list(s.c.actor, s.c.clinicId, { search: '001111' }),
    ).toHaveLength(1);
    expect(
      await inbox.list(s.c.actor, s.c.clinicId, { search: 'missing' }),
    ).toEqual([]);
    expect(
      await inbox.list(s.c.actor, s.c.clinicId, { mode: 'HUMAN' }),
    ).toEqual([]);
    expect(
      await inbox.list(s.c.actor, s.c.clinicId, { status: 'CLOSED' }),
    ).toEqual([]);
    await s.ref.update({ mode: 'HUMAN', handoffRequestedAt: s.at });
    expect(
      await inbox.list(s.c.actor, s.c.clinicId, { handoffOnly: 'true' }),
    ).toHaveLength(1);
    await s.ref.update({ takenOverAt: s.at, takenOverByUserId: s.c.uid });
    expect(
      await inbox.list(s.c.actor, s.c.clinicId, { handoffOnly: 'true' }),
    ).toEqual([]);
  });
  it('paginates tied messages without gaps or duplicates and never returns private payloads', async () => {
    const s = await setup();
    const sent = await message(s, {
      senderType: 'USER',
      direction: 'OUTBOUND',
      sentByUserId: s.c.uid,
      status: 'SENT',
    });
    const another = await message(s),
      third = await message(s);
    const all = [sent, another, third].sort((a, b) => a.id.localeCompare(b.id));
    const page = await inbox.messages(s.c.actor, s.c.clinicId, s.id, {
      limit: 2,
    });
    expect(page.map((m) => m.id)).toEqual(all.slice(1).map((m) => m.id));
    const previous = await inbox.messages(s.c.actor, s.c.clinicId, s.id, {
      before: page[0]?.createdAt,
      beforeId: page[0]?.id,
    });
    expect(previous.map((m) => m.id)).toEqual([all[0]?.id]);
    const serialized = JSON.stringify([...page, ...previous]);
    expect(serialized).not.toContain('private');
    expect(serialized).not.toContain('connectionId');
    expect(serialized).not.toContain('outboundSendState');
    for (const m of [...page, ...previous]) conversationMessageSchema.parse(m);
    expect(
      [...page, ...previous].find((m) => m.id === sent.id)?.sentByUser,
    ).toMatchObject({ id: s.c.uid });
  });
  it('redacts authentication/link descriptors and text in SYSTEM messages', async () => {
    const s = await setup();
    await message(s, {
      senderType: 'SYSTEM',
      direction: 'OUTBOUND',
      messageType: 'TEMPLATE',
      textBody: 'private-code',
      structuredPayload: {
        type: 'AUTHENTICATION_TEMPLATE',
        challengeId: randomUUID(),
        code: 'private-otp',
      },
    });
    const rows = await inbox.messages(s.c.actor, s.c.clinicId, s.id, {});
    expect(rows[0]).toMatchObject({ textBody: null, structuredPayload: null });
    expect(JSON.stringify(rows)).not.toContain('private');
  });
  it('returns empty history and real upcoming appointment context, without fixture fallback', async () => {
    const empty = await setup();
    expect(
      await inbox.messages(empty.c.actor, empty.c.clinicId, empty.id, {}),
    ).toEqual([]);
    expect(
      conversationDetailSchema.parse(
        await inbox.get(empty.c.actor, empty.c.clinicId, empty.id),
      ).upcomingAppointment,
    ).toBeNull();
    const s = await bookingSetup();
    const booked = await s.book();
    const detail = await inbox.get(
      s.c.actor,
      s.c.clinicId,
      s.source.conversationId,
    );
    conversationDetailSchema.parse(detail);
    expect(detail.upcomingAppointment?.id).toBe(booked.id);
  });
  it('rejects foreign clinics, foreign conversation IDs/cursors and inconsistent cross-tenant references', async () => {
    const s = await setup(),
      foreign = await setup();
    await expect(
      inbox.list(s.c.actor, foreign.c.clinicId, {}),
    ).rejects.toMatchObject({ status: 403 });
    await expect(
      inbox.get(s.c.actor, s.c.clinicId, foreign.id),
    ).rejects.toMatchObject({ status: 404 });
    await expect(
      inbox.list(s.c.actor, s.c.clinicId, { cursor: foreign.id }),
    ).rejects.toMatchObject({ status: 404 });
    await s.ref.update({ patientId: foreign.patient.id });
    await expect(
      inbox.get(s.c.actor, s.c.clinicId, s.id),
    ).rejects.toMatchObject({ status: 503 });
  });
  it('assigns only active local staff, exposes assignees and audits ownership/unread changes atomically', async () => {
    const s = await setup(),
      other = await fixture();
    expect(await inbox.assignees(s.c.actor, s.c.clinicId)).toEqual([
      { id: s.c.uid, name: s.c.actor.user.name },
    ]);
    await expect(
      inbox.mutate(s.c.actor, s.c.clinicId, s.id, 'assign', {
        userId: other.uid,
      }),
    ).rejects.toMatchObject({ code: 'CONVERSATION_ASSIGNEE_INVALID' });
    expect(
      (
        await inbox.mutate(s.c.actor, s.c.clinicId, s.id, 'assign', {
          userId: s.c.uid,
        })
      ).assignedUserId,
    ).toBe(s.c.uid);
    expect(
      (await inbox.get(s.c.actor, s.c.clinicId, s.id)).assignedUser?.id,
    ).toBe(s.c.uid);
    await inbox.mutate(s.c.actor, s.c.clinicId, s.id, 'read', {});
    expect((await s.ref.get()).data()?.unreadCount).toBe(0);
    expect(
      (await inbox.mutate(s.c.actor, s.c.clinicId, s.id, 'assign', {}))
        .assignedUserId,
    ).toBeNull();
    const audit = await db
      .collection(`clinics/${s.c.clinicId}/auditLogs`)
      .where('entityId', '==', s.id)
      .get();
    expect(audit.size).toBe(3);
    expect(
      (await db.collection(`clinics/${s.c.clinicId}/conversationEvents`).get())
        .size,
    ).toBe(3);
  });
  it('preserves unread arrivals when read races a separately committed inbound update', async () => {
    const s = await setup();
    await Promise.all([
      inbox.mutate(s.c.actor, s.c.clinicId, s.id, 'read', {}),
      conditionalTransaction(secondDb, async (tx) => {
        const gate = secondDb.doc(`clinics/${s.c.clinicId}`),
          ref = secondDb.doc(s.ref.path);
        await tx.get(gate);
        const row = nativeConversationSchema.parse((await tx.get(ref)).data());
        tx.update(ref, {
          unreadCount: row.unreadCount + 1,
          revision: randomUUID(),
        });
        tx.update(gate, { _conversationFence: randomUUID() });
      }),
    ]);
    expect([0, 1]).toContain((await s.ref.get()).data()?.unreadCount);
    await inbox.mutate(s.c.actor, s.c.clinicId, s.id, 'read', {});
    await s.ref.update({ unreadCount: 1 });
    expect((await inbox.get(s.c.actor, s.c.clinicId, s.id)).unreadCount).toBe(
      1,
    );
  });
  it('denies Doctor clinic-wide access even with explicit read override, and rechecks revoked actors', async () => {
    const s = await setup();
    await db.doc(`clinics/${s.c.clinicId}/members/${s.c.uid}`).update({
      role: 'DOCTOR',
      overrides: [{ permissionKey: 'CONVERSATION_READ', allowed: true }],
    });
    await expect(inbox.list(s.c.actor, s.c.clinicId, {})).rejects.toMatchObject(
      { status: 403 },
    );
    await db
      .doc(`clinics/${s.c.clinicId}/members/${s.c.uid}`)
      .update({ role: 'OWNER', overrides: [] });
    await db
      .doc(`authSessions/${s.c.sid}`)
      .update({ revokedAt: new Date().toISOString() });
    await expect(
      inbox.mutate(s.c.actor, s.c.clinicId, s.id, 'read', {}),
    ).rejects.toMatchObject({ status: 403 });
    expect((await s.ref.get()).data()?.unreadCount).toBe(3);
  });
  it('retains HTTP routes and status codes, validates query/body authority and real empty states', async () => {
    const s = await setup(),
      app = application();
    const call = (path: string) =>
      request(app)
        .get('/api/v1/conversations' + path)
        .set('Authorization', `Bearer ${s.c.token}`)
        .set('X-Clinic-Id', s.c.clinicId);
    expect((await call('')).status).toBe(200);
    expect((await call('/assignees')).body).toHaveLength(1);
    expect((await call(`/${s.id}`)).status).toBe(200);
    expect((await call(`/${s.id}/messages`)).body).toEqual([]);
    expect((await call('?clinicId=injected')).status).toBe(400);
    expect((await call(`/${s.id}/messages?before=${s.at}`)).status).toBe(400);
    expect(
      (
        await request(app)
          .post(`/api/v1/conversations/${s.id}/read`)
          .set('Authorization', `Bearer ${s.c.token}`)
          .set('X-Clinic-Id', s.c.clinicId)
          .send({ clinicId: s.c.clinicId })
      ).status,
    ).toBe(400);
    expect(
      (
        await request(app)
          .post(`/api/v1/conversations/${s.id}/assign`)
          .set('Authorization', `Bearer ${s.c.token}`)
          .set('X-Clinic-Id', s.c.clinicId)
          .send({ userId: s.c.uid })
      ).status,
    ).toBe(201);
  });
});

async function listen(app: ReturnType<typeof application>) {
  const server = createServer(app);
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const address = server.address();
  if (!address || typeof address === 'string')
    throw new Error('TEST_SERVER_ADDRESS');
  return {
    server,
    url: `http://127.0.0.1:${String(address.port)}/api/v1/conversations/events`,
  };
}
async function stop(server: Server) {
  server.closeAllConnections();
  await new Promise<void>((resolve, reject) =>
    server.close((error) => {
      if (error) reject(error);
      else resolve();
    }),
  );
}
async function frame(reader: ReadableStreamDefaultReader<Uint8Array>) {
  const value = await reader.read();
  return value.done ? '' : new TextDecoder().decode(value.value);
}
describe('Tenant-scoped live Inbox over real HTTP and independent Firestore clients', () => {
  it('connects, coalesces external commits and closes on current membership revocation without leaking content', async () => {
    const s = await setup(),
      foreign = await setup(),
      { server, url } = await listen(application());
    const controller = new AbortController();
    try {
      const response = await fetch(url, {
        headers: {
          Authorization: `Bearer ${s.c.token}`,
          'X-Clinic-Id': s.c.clinicId,
        },
        signal: controller.signal,
      });
      expect(response.status).toBe(200);
      expect(response.headers.get('content-type')).toContain(
        'text/event-stream',
      );
      const reader = response.body?.getReader();
      if (!reader) throw new Error('MISSING_STREAM');
      expect(await frame(reader)).toContain('CONNECTED');
      const before = await inbox.liveSnapshot(s.c.actor, s.c.clinicId);
      await secondDb
        .doc(`clinics/${foreign.c.clinicId}`)
        .update({ _conversationFence: randomUUID() });
      expect(await inbox.liveSnapshot(s.c.actor, s.c.clinicId)).toBe(before);
      await new FirebaseInboxService(secondDb, secondAccess).mutate(
        s.c.actor,
        s.c.clinicId,
        s.id,
        'read',
        {},
      );
      let data = await frame(reader);
      if (!data.includes('CONVERSATION_UPDATED')) data += await frame(reader);
      expect(data).toContain('CONVERSATION_UPDATED');
      expect(data).not.toContain(s.patient.whatsappE164);
      expect(data).not.toContain(foreign.c.clinicId);
      await db
        .doc(`clinics/${s.c.clinicId}/members/${s.c.uid}`)
        .update({ status: 'DISABLED' });
      let closed = '';
      for (;;) {
        const chunk = await frame(reader);
        if (!chunk) break;
        closed += chunk;
      }
      expect(closed).toMatch(/TENANT_MISMATCH|AUTHENTICATION_FAILED/);
    } finally {
      controller.abort();
      await stop(server);
    }
  });
  it('rejects unauthorized streams before headers, emits heartbeats and bounds connection lifetime', async () => {
    const s = await setup(),
      other = await fixture();
    const { server, url } = await listen(
      application(
        new FirebaseInboxLiveService(inbox, {
          pollMs: 20,
          heartbeatMs: 40,
          lifetimeMs: 180,
        }),
      ),
    );
    try {
      expect(
        (
          await fetch(url, {
            headers: {
              Authorization: `Bearer ${other.token}`,
              'X-Clinic-Id': s.c.clinicId,
            },
          })
        ).status,
      ).toBe(403);
      const response = await fetch(url, {
        headers: {
          Authorization: `Bearer ${s.c.token}`,
          'X-Clinic-Id': s.c.clinicId,
        },
      });
      expect(await response.text()).toContain('event: heartbeat');
    } finally {
      await stop(server);
    }
  });
});
