import { describe, expect, it, vi } from 'vitest';

import { withTenantTransaction } from './tenant-transaction-context.js';

const clinicId = 'a66c1172-46d1-42ba-a173-10407f9c44e3';

function setup() {
  const queryRaw = vi.fn().mockResolvedValue([]);
  const tx = { $queryRaw: queryRaw };
  const transaction = vi.fn(
    async (run: (value: typeof tx) => Promise<unknown>) => run(tx),
  );
  const client = { $transaction: transaction };
  return { client, tx, queryRaw, transaction };
}

describe('Transaction-local tenant context', () => {
  it('rejects missing or malformed tenant IDs before opening a transaction', async () => {
    const { client, transaction } = setup();
    const run = vi.fn();
    await expect(
      withTenantTransaction(client as never, '', run),
    ).rejects.toThrow();
    await expect(
      withTenantTransaction(client as never, 'invalid', run),
    ).rejects.toThrow();
    expect(transaction).not.toHaveBeenCalled();
    expect(run).not.toHaveBeenCalled();
  });

  it('sets parameterized transaction-local context before invoking work', async () => {
    const { client, tx, queryRaw } = setup();
    const run = vi.fn().mockResolvedValue('ok');
    await expect(
      withTenantTransaction(client as never, clinicId, run),
    ).resolves.toBe('ok');
    expect(queryRaw).toHaveBeenCalledWith(
      ["SELECT set_config('app.clinic_id', ", ', true)'],
      clinicId,
    );
    expect(run).toHaveBeenCalledWith(tx);
    expect(queryRaw.mock.invocationCallOrder[0]).toBeLessThan(
      run.mock.invocationCallOrder[0] ?? 0,
    );
  });

  it('fails closed when context setup fails', async () => {
    const { client, queryRaw } = setup();
    queryRaw.mockRejectedValueOnce(new Error('database unavailable'));
    const run = vi.fn();
    await expect(
      withTenantTransaction(client as never, clinicId, run),
    ).rejects.toThrow('database unavailable');
    expect(run).not.toHaveBeenCalled();
  });
});
