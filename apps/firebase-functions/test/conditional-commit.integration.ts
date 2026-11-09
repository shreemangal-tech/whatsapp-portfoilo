import { randomUUID } from 'node:crypto';
import type { DocumentReference } from 'firebase-admin/firestore';
import { beforeAll, describe, expect, it } from 'vitest';
import {
  ConditionalTransaction,
  conditionalTransaction,
} from '@clinic/firestore';
import { db, fixture } from './helpers/whatsapp-fixture.js';

let rows: DocumentReference[] = [];
beforeAll(async () => {
  const scope = await fixture();
  const collection = db.collection(
    `clinics/${scope.clinicId}/commitBudgetChecks`,
  );
  rows = Array.from({ length: 1251 }, (_, index) =>
    collection.doc(String(index).padStart(4, '0')),
  );
  const batch = db.batch();
  for (const ref of rows) batch.create(ref, { value: 0 });
  await batch.commit();
}, 30000);

function row(index: number) {
  const ref = rows[index];
  if (!ref) throw new Error('TEST_COMMIT_ROW_REQUIRED');
  return ref;
}

describe('bounded conditional commit budgets', () => {
  it('preserves the default 450-read ceiling without committing staged effects', async () => {
    const before = await row(0).get();
    await expect(
      conditionalTransaction(db, async (tx) => {
        await tx.getAll(...rows.slice(0, 451));
        tx.update(row(0), { value: 1 });
      }),
    ).rejects.toThrow('TRANSACTION_TOO_LARGE');
    expect((await row(0).get()).updateTime).toEqual(before.updateTime);
  });

  it('commits exactly 1250 fenced documents with the explicit bounded budget', async () => {
    const lastBefore = await row(1249).get();
    await conditionalTransaction(
      db,
      async (tx) => {
        await tx.getAll(...rows.slice(0, 1250));
        tx.update(row(0), { value: 1 });
      },
      { maxOperations: 1250 },
    );
    expect((await row(0).get()).data()?.value).toBe(1);
    const lastAfter = await row(1249).get();
    expect(lastAfter.updateTime).not.toEqual(lastBefore.updateTime);
    expect(lastAfter.data()?._commitFence).toEqual(expect.any(String));
  });

  it.each(['reads', 'replacement'] as const)(
    'rejects an oversized explicit %s budget without partial writes',
    async (kind) => {
      const before = await row(0).get();
      await expect(
        conditionalTransaction(
          db,
          async (tx) => {
            await tx.getAll(...rows.slice(0, kind === 'reads' ? 1251 : 1250));
            if (kind === 'reads') tx.update(row(0), { value: 2 });
            else tx.set(row(0), { value: 2 }); // A replacement uses two writes.
          },
          { maxOperations: 1250 },
        ),
      ).rejects.toThrow('TRANSACTION_TOO_LARGE');
      expect((await row(0).get()).updateTime).toEqual(before.updateTime);
    },
  );

  it.each(['existing', 'absent'] as const)(
    'still rolls back the entire larger commit when an observed %s document changes',
    async (kind) => {
      const before = await row(0).get();
      const absent = row(0).parent.doc('absent-' + randomUUID());
      const effect = row(0).parent.doc('effect-' + randomUUID());
      const tx = new ConditionalTransaction(db, { maxOperations: 1250 });
      await tx.getAll(...rows.slice(0, 700), absent);
      tx.update(row(0), { value: 3 });
      tx.create(effect, { committed: true });
      if (kind === 'existing') await row(699).update({ value: 88 });
      else await absent.create({ appearedAfterRead: true });
      await expect(tx.commit()).rejects.toThrow();
      expect((await row(0).get()).updateTime).toEqual(before.updateTime);
      expect((await effect.get()).exists).toBe(false);
    },
  );

  it('refuses invalid or unbounded operation budgets', () => {
    for (const maxOperations of [0, -1, 1.5, 1251, Number.NaN, Infinity])
      expect(() => new ConditionalTransaction(db, { maxOperations })).toThrow(
        'TRANSACTION_OPERATION_LIMIT_INVALID',
      );
  });
});
