import { randomUUID } from 'node:crypto';
import { initializeApp, deleteApp } from 'firebase-admin/app';
import { getFirestore } from 'firebase-admin/firestore';
import { conditionalTransaction } from '@clinic/firestore';
import { afterAll, expect, it } from 'vitest';
import { BackendError } from '../src/errors.js';
if (process.env.FIRESTORE_EMULATOR_HOST !== '127.0.0.1:8280')
  throw new Error('ISOLATED_EMULATOR_REQUIRED');
const app = initializeApp(
    { projectId: 'demo-clinic-firebase-backend' },
    `rejection-${randomUUID()}`,
  ),
  db = getFirestore(app);
const root = db.doc(`transactionRejectionTests/${randomUUID()}`);
afterAll(async () => {
  await db.recursiveDelete(root);
  await db.terminate();
  await deleteApp(app);
});

it('retries a rejected stale gated query and never publishes that attempts staged writes', async () => {
  const gate = root.collection('cases').doc('gate'),
    intent = root.collection('cases').doc('intent'),
    item = root.collection('rows').doc('new');
  await gate.create({ revision: 1 });
  let attempts = 0;
  const result = await conditionalTransaction(db, async (tx) => {
    attempts++;
    const before = await tx.get(gate);
    if (attempts === 1) {
      const batch = db.batch();
      batch.update(gate, { revision: 2 });
      batch.create(item, { revision: 2 });
      await batch.commit();
    }
    const rows = await tx.gatedSnapshot(root.collection('rows'), gate);
    if (
      rows.docs.some((doc) => doc.data().revision !== before.data()?.revision)
    ) {
      tx.create(intent, { value: 'MUST_NOT_PUBLISH' });
      throw new BackendError(
        503,
        'INCONSISTENT',
        'Observed incompatible revisions.',
      );
    }
    tx.create(intent, { value: 'CURRENT' });
    tx.update(gate, { accepted: true });
    return Number(before.data()?.revision);
  });
  expect(attempts).toBe(2);
  expect(result).toBe(2);
  expect((await intent.get()).data()).toEqual({ value: 'CURRENT' });
});

it('retries when a missing dependency appears before a callback rejection', async () => {
  const ref = root.collection('cases').doc('appeared');
  let attempts = 0;
  const result = await conditionalTransaction(db, async (tx) => {
    attempts++;
    const doc = await tx.get(ref);
    if (!doc.exists) {
      await ref.create({ active: true });
      throw new BackendError(404, 'MISSING', 'Dependency absent.');
    }
    tx.update(ref, { accepted: true });
    return true;
  });
  expect(result).toBe(true);
  expect(attempts).toBe(2);
});

it('retries a rejected record deleted after its first observation', async () => {
  const ref = root.collection('cases').doc('deleted');
  await ref.create({ blocked: true });
  let attempts = 0;
  await conditionalTransaction(db, async (tx) => {
    attempts++;
    const doc = await tx.get(ref);
    if (doc.exists) {
      await ref.delete();
      throw new BackendError(409, 'BLOCKED', 'Dependency is blocked.');
    }
    tx.create(ref, { accepted: true });
  });
  expect(attempts).toBe(2);
  expect((await ref.get()).data()).toEqual({ accepted: true });
});

it('surfaces stable callback errors once and leaves every staged mutation uncommitted', async () => {
  const ref = root.collection('cases').doc('stable'),
    intent = root.collection('cases').doc('stable-intent');
  await ref.create({ active: false });
  const before = await ref.get();
  let attempts = 0;
  await expect(
    conditionalTransaction(db, async (tx) => {
      attempts++;
      await tx.get(ref);
      tx.create(intent, { mustNotExist: true });
      throw new BackendError(403, 'DENIED', 'Stable permission denial.');
    }),
  ).rejects.toMatchObject({ code: 'DENIED', status: 403 });
  expect(attempts).toBe(1);
  expect((await intent.get()).exists).toBe(false);
  if (!before.updateTime) throw new Error('TEST_VERSION_REQUIRED');
  expect((await ref.get()).updateTime?.isEqual(before.updateTime)).toBe(true);
});
