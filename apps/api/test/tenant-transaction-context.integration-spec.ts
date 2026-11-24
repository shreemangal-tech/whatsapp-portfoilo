import { randomUUID } from 'node:crypto';

import { createDatabaseClient } from '@clinic/database';
import { afterAll, describe, expect, it } from 'vitest';

import { withTenantTransaction } from '../src/database/tenant-transaction-context.js';

const connectionString = process.env.DATABASE_URL;
if (!connectionString) throw new Error('DATABASE_URL is required.');
if (!new URL(connectionString).pathname.endsWith('_test')) {
  throw new Error('Tenant context tests require a _test database.');
}
const client = createDatabaseClient({ connectionString, maxConnections: 1 });

describe('Tenant transaction context on PostgreSQL', () => {
  afterAll(async () => {
    await client.$disconnect();
  });

  it('does not leak tenant context across commit, rollback or pooled reuse', async () => {
    const first = randomUUID();
    const second = randomUUID();
    const readOutside = () =>
      client.$queryRaw<{ tenant: string | null }[]>`
        SELECT NULLIF(current_setting('app.clinic_id', true), '') AS tenant
      `;
    expect(await readOutside()).toEqual([{ tenant: null }]);
    await withTenantTransaction(client, first, async (tx) => {
      const value = await tx.$queryRaw<{ tenant: string }[]>`
        SELECT current_setting('app.clinic_id') AS tenant
      `;
      expect(value).toEqual([{ tenant: first }]);
    });
    expect(await readOutside()).toEqual([{ tenant: null }]);
    await expect(
      withTenantTransaction(client, second, async (tx) => {
        const value = await tx.$queryRaw<{ tenant: string }[]>`
          SELECT current_setting('app.clinic_id') AS tenant
        `;
        expect(value).toEqual([{ tenant: second }]);
        throw new Error('intentional rollback');
      }),
    ).rejects.toThrow('intentional rollback');
    expect(await readOutside()).toEqual([{ tenant: null }]);
  });
});
