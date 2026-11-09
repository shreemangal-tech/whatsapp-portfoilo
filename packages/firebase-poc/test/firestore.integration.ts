import { createHmac } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { deleteApp } from 'firebase-admin/app';
import {
  initializeTestEnvironment,
  assertFails,
  assertSucceeds,
  type RulesTestEnvironment,
} from '@firebase/rules-unit-testing';
import { doc, getDoc, setDoc, onSnapshot } from 'firebase/firestore';
import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from 'vitest';
import { BookingSpike } from '../src/booking.js';
import { emulatorServices, projectId } from '../src/emulator.js';
import { authenticate, docPath, key } from '../src/shared.js';
import { WebhookSpike } from '../src/webhooks.js';
import { KnownRetryableRejection, ReminderSpike } from '../src/tasks.js';
import { consumeIntent } from '../src/portal.js';
import { ConditionalTransaction } from '@clinic/firestore';

const services = emulatorServices();
const secondServices = emulatorServices();
const { db, auth } = services;
const booking = new BookingSpike(db);
const secondBooking = new BookingSpike(secondServices.db);
const principal = { uid: 'owner-a' };
const now = Date.UTC(2026, 9, 13, 8);
const minute = 60_000;
const secret = 'synthetic-meta-secret-only';
const webhook = new WebhookSpike(db, secret);
let rules: RulesTestEnvironment;
const appointment = (id: string, start = now, duration = 30) => ({
  id,
  doctorId: 'doctor',
  patientId: 'patient',
  start,
  end: start + duration * minute,
});
const signed = (ids = ['wamid-synthetic'], phone = 'phone-a') => {
  const raw = Buffer.from(
    JSON.stringify({
      object: 'whatsapp_business_account',
      entry: [
        {
          changes: [
            {
              field: 'messages',
              value: {
                metadata: { phone_number_id: phone },
                messages: ids.map((id) => ({ id })),
              },
            },
          ],
        },
      ],
    }),
  );
  return {
    raw,
    signature: `sha256=${createHmac('sha256', secret).update(raw).digest('hex')}`,
  };
};
async function seedReminder(id = 'reminder', dueAt = now - 1) {
  await db.doc(docPath('a', 'appointments', 'appointment')).set({
    ...appointment('appointment', now + 120 * minute),
    status: 'CONFIRMED',
    generation: 1,
  });
  await db.doc(docPath('a', 'reminders', id)).set({
    appointmentId: 'appointment',
    generation: 1,
    dueAt,
    state: 'PENDING',
    attempts: 0,
  });
}
const task = { clinicId: 'a', reminderId: 'reminder', generation: 1 };
const verifier = {
  verify: async (bearer: string | undefined) =>
    Promise.resolve(bearer === 'synthetic-verified-oidc'),
};
function rejectionSummary(results: PromiseSettledResult<unknown>[]) {
  return [
    ...new Set(
      results
        .filter((r) => r.status === 'rejected')
        .map((r) => (r.reason instanceof Error ? r.reason.message : 'UNKNOWN')),
    ),
  ];
}

beforeAll(async () => {
  rules = await initializeTestEnvironment({
    projectId,
    firestore: {
      host: '127.0.0.1',
      port: 8180,
      rules: await readFile('firestore.rules', 'utf8'),
    },
  });
});
beforeEach(async () => {
  await rules.clearFirestore();
  const batch = db.batch();
  for (const clinicId of ['a', 'b']) {
    batch.set(db.doc(`clinics/${clinicId}`), {
      active: true,
      bookingsEnabled: true,
      inboxEnabled: true,
    });
    batch.set(db.doc(`users/owner-${clinicId}`), {
      active: true,
      mustChangePassword: false,
    });
    batch.set(db.doc(docPath(clinicId, 'members', `owner-${clinicId}`)), {
      active: true,
      bookingWrite: true,
      inboxRead: true,
    });
    batch.set(db.doc(docPath(clinicId, 'doctors', 'doctor')), {
      active: true,
      timezone: 'Asia/Kolkata',
      openStart: now,
      openEnd: now + 8 * 60 * minute,
    });
    batch.set(db.doc(docPath(clinicId, 'patients', 'patient')), {
      active: true,
    });
    batch.set(db.doc(docPath(clinicId, 'tokenSessions', 'session')), {
      nextToken: 1,
      capacity: 200,
      closed: false,
    });
    batch.set(db.doc(docPath(clinicId, 'inboxProjections', 'inbox')), {
      unread: 1,
    });
    batch.set(db.doc(`phoneLookups/phone-${clinicId}`), {
      clinicId,
      active: true,
    });
  }
  await batch.commit();
});
afterAll(async () => {
  await rules.cleanup();
  await db.terminate();
  await deleteApp(services.app);
  await secondServices.db.terminate();
  await deleteApp(secondServices.app);
});

describe('conditional atomic commit invariants', () => {
  it('one stale read aborts every effect and preserves a newly created optional document', async () => {
    const guard = db.doc('clinics/a/tokenSessions/session');
    const optional = db.doc('clinics/a/patients/optional');
    const effect = db.doc('clinics/a/events/atomic-effect');
    const tx = new ConditionalTransaction(db);
    await tx.getAll(guard, optional);
    tx.update(guard, { nextToken: 2 });
    tx.create(effect, { type: 'MUST_NOT_COMMIT' });
    await optional.create({ active: true });
    await expect(tx.commit()).rejects.toThrow();
    expect((await effect.get()).exists).toBe(false);
    expect((await guard.get()).data()?.nextToken).toBe(1);
    expect((await optional.get()).data()?.active).toBe(true);
  });
  it('permission mutation between read and commit prevents business writes', async () => {
    const member = db.doc('clinics/a/members/owner-a');
    const effect = db.doc('clinics/a/events/forbidden-effect');
    const tx = new ConditionalTransaction(db);
    await tx.get(member);
    tx.create(effect, { type: 'MUST_NOT_COMMIT' });
    await member.update({ bookingWrite: false });
    await expect(tx.commit()).rejects.toThrow();
    expect((await effect.get()).exists).toBe(false);
    expect((await member.get()).data()?.bookingWrite).toBe(false);
  });
  it('queries require a read and written gate, and updates coalesce', async () => {
    const gate = db.doc('clinics/a/tokenSessions/session');
    const query = db.collection('clinics/a/tokenEntries');
    const tx = new ConditionalTransaction(db);
    await expect(tx.query(query, gate)).rejects.toThrow('QUERY_GATE_NOT_READ');
    await tx.get(gate);
    await tx.query(query, gate);
    tx.create(db.doc('clinics/a/events/invalid-query'), { type: 'INVALID' });
    await expect(tx.commit()).rejects.toThrow('QUERY_GATE_NOT_WRITTEN');
    const update = new ConditionalTransaction(db);
    await update.get(gate);
    update.update(gate, { nextToken: 2 });
    update.update(gate, { capacity: 250 });
    await update.commit();
    expect((await gate.get()).data()).toMatchObject({
      nextToken: 2,
      capacity: 250,
    });
  });
});

describe('Firestore appointment contention', () => {
  it('100 simultaneous same-interval requests commit one appointment, event and outbox', async () => {
    const start = performance.now();
    const results = await Promise.allSettled(
      Array.from({ length: 100 }, (_, n) =>
        booking.book(principal, 'a', appointment(`same-${String(n)}`)),
      ),
    );
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    expect(
      results
        .filter((r) => r.status === 'rejected')
        .every(
          (r) =>
            r.reason instanceof Error &&
            ['SLOT_UNAVAILABLE', 'POC_CONTENTION_EXHAUSTED'].includes(
              r.reason.message,
            ),
        ),
    ).toBe(true);
    for (const collection of ['appointments', 'events', 'outbox'])
      expect((await db.collection(`clinics/a/${collection}`).get()).size).toBe(
        1,
      );
    console.log(
      JSON.stringify({
        benchmark: 'same-slot-100',
        committed: 1,
        elapsedMs: Math.round(performance.now() - start),
      }),
    );
  });
  it('different start times and durations cannot overlap', async () => {
    const results = await Promise.allSettled([
      booking.book(principal, 'a', appointment('long', now, 45)),
      booking.book(principal, 'a', appointment('short', now + 30 * minute)),
    ]);
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
  });
  it('adjacent intervals succeed, cancellation releases capacity', async () => {
    await Promise.all([
      booking.book(principal, 'a', appointment('one')),
      booking.book(principal, 'a', appointment('two', now + 30 * minute)),
    ]);
    await booking.cancel(principal, 'a', 'one');
    await booking.book(principal, 'a', appointment('replacement'));
    expect(
      (await db.doc(docPath('a', 'appointments', 'one')).get()).data()
        ?.generation,
    ).toBe(2);
  });
  it('failed reschedule leaves original occupancy and appointment intact', async () => {
    await booking.book(principal, 'a', appointment('one'));
    await booking.book(principal, 'a', appointment('two', now + 60 * minute));
    await expect(
      booking.reschedule(
        principal,
        'a',
        'one',
        now + 60 * minute,
        now + 90 * minute,
      ),
    ).rejects.toThrow('SLOT_UNAVAILABLE');
    expect(
      (await db.doc(docPath('a', 'appointments', 'one')).get()).data()?.start,
    ).toBe(now);
    await expect(
      booking.book(principal, 'a', appointment('conflict')),
    ).rejects.toThrow('SLOT_UNAVAILABLE');
  });
  it('reschedule vs new booking has one winner and atomic generation', async () => {
    await booking.book(principal, 'a', appointment('original'));
    const results = await Promise.allSettled([
      booking.reschedule(
        principal,
        'a',
        'original',
        now + 90 * minute,
        now + 120 * minute,
      ),
      booking.book(principal, 'a', appointment('new', now + 90 * minute)),
    ]);
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    const original = (
      await db.doc(docPath('a', 'appointments', 'original')).get()
    ).data();
    expect(original?.generation).toBe(original?.start === now ? 1 : 2);
  });
  it('fresh doctor/patient state and interval validation fail closed', async () => {
    await db.doc(docPath('a', 'doctors', 'doctor')).update({ active: false });
    await expect(
      booking.book(principal, 'a', appointment('inactive')),
    ).rejects.toThrow('POC_UNAVAILABLE');
    await expect(
      booking.book(principal, 'a', { ...appointment('invalid'), end: now }),
    ).rejects.toThrow();
  });
});

describe('token counter transaction', () => {
  it('rollback consumes no token and cancellation never reuses committed numbers', async () => {
    await expect(
      booking.allocateToken(principal, 'a', 'session', 'rolled-back', true),
    ).rejects.toThrow('INJECTED_ROLLBACK');
    expect(
      (await db.doc(docPath('a', 'tokenEntries', 'rolled-back')).get()).exists,
    ).toBe(false);
    expect(
      await booking.allocateToken(principal, 'a', 'session', 'first'),
    ).toBe(1);
    await db
      .doc(docPath('a', 'tokenEntries', 'first'))
      .update({ status: 'CANCELLED' });
    expect(
      await booking.allocateToken(principal, 'a', 'session', 'second'),
    ).toBe(2);
    expect(
      await booking.allocateToken(principal, 'a', 'session', 'second'),
    ).toBe(2);
  });
  it('concurrent stale advances cannot skip a waiting patient', async () => {
    for (const id of ['first', 'second', 'third'])
      await booking.allocateToken(principal, 'a', 'session', id);
    const first = await Promise.allSettled([
      booking.advance(principal, 'a', 'session', 0),
      booking.advance(principal, 'a', 'session', 0),
    ]);
    expect(
      first.filter((r) => r.status === 'fulfilled').map((r) => r.value),
    ).toEqual([1]);
    const second = await Promise.allSettled([
      booking.advance(principal, 'a', 'session', 1),
      booking.advance(principal, 'a', 'session', 1),
    ]);
    expect(
      second.filter((r) => r.status === 'fulfilled').map((r) => r.value),
    ).toEqual([2]);
    expect(
      (await db.doc(docPath('a', 'tokenEntries', 'third')).get()).data()
        ?.status,
    ).toBe('WAITING');
  });
  it('100 concurrent allocations are unique and contiguous; rollback/cancel does not reuse tokens', async () => {
    const start = performance.now();
    const allocations = await Promise.allSettled(
      Array.from({ length: 100 }, (_, n) =>
        (n % 2 === 0 ? booking : secondBooking).allocateToken(
          principal,
          'a',
          'session',
          `token-${String(n)}`,
        ),
      ),
    );
    console.log(
      JSON.stringify({
        benchmark: 'token-100',
        successes: allocations.filter((r) => r.status === 'fulfilled').length,
        failures: rejectionSummary(allocations),
      }),
    );
    expect(allocations.filter((r) => r.status === 'rejected')).toHaveLength(0);
    const tokens = allocations
      .filter((r) => r.status === 'fulfilled')
      .map((r) => r.value);
    expect(tokens.sort((a, b) => a - b)).toEqual(
      Array.from({ length: 100 }, (_, n) => n + 1),
    );
    expect(
      (await db.collection('clinics/a/tokenAppointments').get()).size,
    ).toBe(100);
    await expect(
      booking.allocateToken(principal, 'a', 'session', 'rollback', true),
    ).rejects.toThrow('INJECTED_ROLLBACK');
    expect(
      (await db.doc(docPath('a', 'tokenEntries', 'rollback')).get()).exists,
    ).toBe(false);
    await db
      .doc(docPath('a', 'tokenEntries', 'token-0'))
      .update({ status: 'CANCELLED' });
    expect(
      await booking.allocateToken(principal, 'a', 'session', 'after-cancel'),
    ).toBe(101);
    expect(
      await booking.allocateToken(principal, 'a', 'session', 'after-cancel'),
    ).toBe(101);
    console.log(
      JSON.stringify({
        benchmark: 'token-100',
        committed: 100,
        elapsedMs: Math.round(performance.now() - start),
      }),
    );
  });
  it('closed/capacity-exhausted session denies allocations', async () => {
    await db
      .doc(docPath('a', 'tokenSessions', 'session'))
      .update({ closed: true });
    await expect(
      booking.allocateToken(principal, 'a', 'session', 'closed'),
    ).rejects.toThrow('POC_QUEUE_UNAVAILABLE');
    await db
      .doc(docPath('a', 'tokenSessions', 'session'))
      .update({ closed: false, nextToken: 201 });
    await expect(
      booking.allocateToken(principal, 'a', 'session', 'full'),
    ).rejects.toThrow('POC_QUEUE_UNAVAILABLE');
  });
});

describe('server and listener tenant boundary', () => {
  it('Admin SDK service denies sibling clinic and checks changed permission immediately', async () => {
    await expect(
      booking.book(principal, 'b', appointment('foreign')),
    ).rejects.toThrow('FORBIDDEN');
    await db
      .doc(docPath('a', 'members', principal.uid))
      .update({ bookingWrite: false });
    await expect(
      booking.book(principal, 'a', appointment('revoked')),
    ).rejects.toThrow('FORBIDDEN');
    await db
      .doc(docPath('a', 'members', principal.uid))
      .update({ bookingWrite: true });
    await db.doc('clinics/a').update({ bookingsEnabled: false });
    await expect(
      booking.book(principal, 'a', appointment('downgrade')),
    ).rejects.toThrow('FORBIDDEN');
  });
  it('rules deny all protected reads/writes and other-clinic projections', async () => {
    const client = rules.authenticatedContext('owner-a').firestore();
    await assertSucceeds(
      getDoc(doc(client, 'clinics/a/inboxProjections/inbox')),
    );
    await assertFails(getDoc(doc(client, 'clinics/b/inboxProjections/inbox')));
    for (const collection of [
      'patients',
      'messages',
      'appointments',
      'whatsappConnections',
      'portalSessions',
      'payments',
    ]) {
      await assertFails(getDoc(doc(client, `clinics/b/${collection}/secret`)));
      await assertFails(
        setDoc(doc(client, `clinics/a/${collection}/secret`), { write: true }),
      );
    }
    await assertFails(
      getDoc(
        doc(
          rules.unauthenticatedContext().firestore(),
          'clinics/a/inboxProjections/inbox',
        ),
      ),
    );
    await db
      .doc(docPath('a', 'members', principal.uid))
      .update({ inboxRead: false });
    await assertFails(getDoc(doc(client, 'clinics/a/inboxProjections/inbox')));
  });
  it('active listener is denied when current membership is disabled', async () => {
    const client = rules.authenticatedContext('owner-a').firestore();
    let resolveFirst: (() => void) | undefined;
    const first = new Promise<void>((resolve) => {
      resolveFirst = resolve;
    });
    const denied = new Promise<string>((resolve) => {
      const unsubscribe = onSnapshot(
        doc(client, 'clinics/a/inboxProjections/inbox'),
        () => {
          resolveFirst?.();
        },
        (error) => {
          unsubscribe();
          resolve(error.code);
        },
      );
    });
    await first;
    await db
      .doc(docPath('a', 'members', principal.uid))
      .update({ active: false });
    await db
      .doc(docPath('a', 'inboxProjections', 'inbox'))
      .update({ unread: 2 });
    expect(await denied).toBe('permission-denied');
  });
  it('same resource IDs in two clinics have independent booking capacity', async () => {
    await Promise.all([
      booking.book(principal, 'a', appointment('same-id')),
      booking.book({ uid: 'owner-b' }, 'b', appointment('same-id')),
    ]);
  });
  it('Firebase email/password identity works; forged and disabled tokens fail', async () => {
    const uid = `auth-${crypto.randomUUID()}`;
    await auth.createUser({
      uid,
      email: `${uid}@example.invalid`,
      password: 'Synthetic-password-123',
    });
    const response = await fetch(
      `http://127.0.0.1:9199/identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=demo-key`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          email: `${uid}@example.invalid`,
          password: 'Synthetic-password-123',
          returnSecureToken: true,
        }),
      },
    );
    const result: unknown = await response.json();
    if (
      typeof result !== 'object' ||
      result === null ||
      !('idToken' in result) ||
      typeof result.idToken !== 'string'
    )
      throw new Error('AUTH_EMULATOR_SIGNIN_FAILED');
    expect(await authenticate(auth, result.idToken)).toEqual({ uid });
    await expect(authenticate(auth, 'invalid.token')).rejects.toThrow(
      'UNAUTHENTICATED',
    );
    await auth.updateUser(uid, { disabled: true });
    await expect(authenticate(auth, result.idToken)).rejects.toThrow(
      'UNAUTHENTICATED',
    );
    await auth.deleteUser(uid);
  });
});

describe('durable signed webhook ingestion', () => {
  it('100 duplicate envelopes and processors create one event/inbound/reply', async () => {
    const { raw, signature } = signed();
    const receipts = await Promise.all(
      Array.from({ length: 100 }, () => webhook.ingest(raw, signature)),
    );
    const id = receipts[0]?.[0];
    if (id === undefined) throw new Error('MISSING_RECEIPT');
    await expect(webhook.process(id, true)).rejects.toThrow(
      'INJECTED_FUNCTION_FAILURE',
    );
    expect((await db.collection('clinics/a/messages').get()).size).toBe(0);
    const processed = await Promise.allSettled(
      Array.from({ length: 100 }, () => webhook.process(id)),
    );
    expect(processed.filter((r) => r.status === 'rejected')).toHaveLength(0);
    for (const collection of ['messages', 'outbox'])
      expect((await db.collection(`clinics/a/${collection}`).get()).size).toBe(
        1,
      );
    expect((await db.collection('providerEvents').get()).size).toBe(1);
  });
  it('multiple events are individual records; lost task enqueue recovers', async () => {
    const { raw, signature } = signed(['one', 'two']);
    await webhook.ingest(raw, signature);
    expect((await db.collection('clinics/a/messages').get()).size).toBe(0);
    await webhook.recover('a');
    expect((await db.collection('clinics/a/messages').get()).size).toBe(2);
    await webhook.recover('a');
    expect((await db.collection('clinics/a/messages').get()).size).toBe(2);
  });
  it('invalid signature and unknown phone persist nothing; HUMAN suppresses reply', async () => {
    const { raw } = signed();
    await expect(webhook.ingest(raw)).rejects.toThrow('INVALID_SIGNATURE');
    const unknown = signed(['unknown'], 'unknown-phone');
    await expect(
      webhook.ingest(unknown.raw, unknown.signature),
    ).rejects.toThrow();
    expect((await db.collection('providerEvents').get()).size).toBe(0);
    await db.doc(docPath('a', 'conversations', 'poc')).set({ mode: 'HUMAN' });
    const valid = signed();
    const [id] = await webhook.ingest(valid.raw, valid.signature);
    if (id === undefined) throw new Error('MISSING_RECEIPT');
    await webhook.process(id);
    expect((await db.collection('clinics/a/outbox').get()).size).toBe(0);
  });
});

describe('task replay, uncertain sends and reminders', () => {
  it('rejects forged task identity, stale generation and early execution', async () => {
    await seedReminder('reminder', now + minute);
    const send = vi.fn(async () => Promise.resolve('provider-id'));
    const worker = new ReminderSpike(db, verifier, { send }, () => now);
    await expect(worker.execute(task, 'forged-header')).rejects.toThrow(
      'TASK_UNAUTHENTICATED',
    );
    await expect(
      worker.execute({ ...task, generation: 2 }, 'synthetic-verified-oidc'),
    ).rejects.toThrow('TASK_STALE');
    await expect(
      worker.execute(task, 'synthetic-verified-oidc'),
    ).rejects.toThrow('TASK_NOT_DUE');
    expect(send).not.toHaveBeenCalled();
  });
  it('100 duplicate executions send once and persist provider ID', async () => {
    await seedReminder();
    const send = vi.fn(async () => Promise.resolve('provider-id'));
    const worker = new ReminderSpike(db, verifier, { send }, () => now);
    const executions = await Promise.allSettled(
      Array.from({ length: 100 }, () =>
        worker.execute(task, 'synthetic-verified-oidc'),
      ),
    );
    console.log(
      JSON.stringify({
        benchmark: 'task-100',
        successes: executions.filter((r) => r.status === 'fulfilled').length,
        failures: rejectionSummary(executions),
      }),
    );
    expect(executions.filter((r) => r.status === 'rejected')).toHaveLength(0);
    expect(send).toHaveBeenCalledTimes(1);
    expect(
      (await db.doc(docPath('a', 'reminders', 'reminder')).get()).data()
        ?.providerId,
    ).toBe('provider-id');
  });
  it('cancel during claim prevents send on final authoritative check', async () => {
    await seedReminder();
    const send = vi.fn(async () => Promise.resolve('provider-id'));
    const worker = new ReminderSpike(db, verifier, { send }, () => now);
    await worker.execute(task, 'synthetic-verified-oidc', async () => {
      await db
        .doc(docPath('a', 'appointments', 'appointment'))
        .update({ status: 'CANCELLED', generation: 2 });
    });
    expect(send).not.toHaveBeenCalled();
    expect(
      (await db.doc(docPath('a', 'reminders', 'reminder')).get()).data()?.state,
    ).toBe('CANCELLED');
  });
  it('crash after claim recovers after lease without duplicating an external call', async () => {
    await seedReminder();
    let clock = now;
    const send = vi.fn(async () => Promise.resolve('provider-id'));
    const worker = new ReminderSpike(db, verifier, { send }, () => clock);
    await expect(
      worker.execute(task, 'synthetic-verified-oidc', () =>
        Promise.reject(new Error('INJECTED_CRASH')),
      ),
    ).rejects.toThrow('INJECTED_CRASH');
    clock += 61_000;
    await worker.execute(task, 'synthetic-verified-oidc');
    expect(send).toHaveBeenCalledTimes(1);
  });
  it('unknown external outcome never resends; stale SENDING becomes UNCERTAIN', async () => {
    await seedReminder();
    const send = vi.fn(() => Promise.reject(new Error('TIMEOUT_AFTER_ACCEPT')));
    const worker = new ReminderSpike(db, verifier, { send }, () => now);
    await worker.execute(task, 'synthetic-verified-oidc');
    await worker.execute(task, 'synthetic-verified-oidc');
    expect(send).toHaveBeenCalledTimes(1);
    expect(
      (await db.doc(docPath('a', 'reminders', 'reminder')).get()).data()?.state,
    ).toBe('UNCERTAIN');
    await db
      .doc(docPath('a', 'reminders', 'reminder'))
      .update({ state: 'SENDING', leaseUntil: now - 1 });
    await worker.execute(task, 'synthetic-verified-oidc');
    expect(send).toHaveBeenCalledTimes(1);
    expect(
      (await db.doc(docPath('a', 'reminders', 'reminder')).get()).data()?.state,
    ).toBe('UNCERTAIN');
  });
  it('known retryable rejection is bounded and surfaces failure', async () => {
    await seedReminder();
    const send = vi.fn(() =>
      Promise.reject(new KnownRetryableRejection('KNOWN_REJECTION')),
    );
    const worker = new ReminderSpike(db, verifier, { send }, () => now);
    for (let n = 0; n < 3; n++)
      await expect(
        worker.execute(task, 'synthetic-verified-oidc'),
      ).rejects.toThrow('KNOWN_REJECTION');
    await worker.execute(task, 'synthetic-verified-oidc');
    expect(send).toHaveBeenCalledTimes(3);
    expect(
      (await db.doc(docPath('a', 'reminders', 'reminder')).get()).data()?.state,
    ).toBe('FAILED');
  });
});

describe('portal one-use result ledger', () => {
  it('100 intent replays have one effect; changed digest and different key conflict', async () => {
    await db
      .doc(docPath('a', 'portalIntents', 'intent'))
      .set({ sessionId: 'session', expiresAt: now + minute, used: false });
    const replays = await Promise.allSettled(
      Array.from({ length: 100 }, () =>
        consumeIntent(
          db,
          'a',
          'session',
          'intent',
          'request',
          key(['cancel']),
          now,
        ),
      ),
    );
    console.log(
      JSON.stringify({
        benchmark: 'portal-100',
        successes: replays.filter((r) => r.status === 'fulfilled').length,
        failures: rejectionSummary(replays),
      }),
    );
    expect(replays.filter((r) => r.status === 'rejected')).toHaveLength(0);
    const result = replays
      .filter((r) => r.status === 'fulfilled')
      .map((r) => r.value);
    expect(new Set(result).size).toBe(1);
    expect((await db.collection('clinics/a/events').get()).size).toBe(1);
    await expect(
      consumeIntent(
        db,
        'a',
        'session',
        'intent',
        'request',
        key(['reschedule']),
        now,
      ),
    ).rejects.toThrow('PORTAL_REPLAY_CONFLICT');
    await expect(
      consumeIntent(
        db,
        'a',
        'session',
        'intent',
        'new-key',
        key(['cancel']),
        now,
      ),
    ).rejects.toThrow('PORTAL_INTENT_UNAVAILABLE');
    await expect(
      consumeIntent(
        db,
        'a',
        'wrong-session',
        'intent',
        'request',
        key(['cancel']),
        now,
      ),
    ).rejects.toThrow('PORTAL_FORBIDDEN');
  });
});
