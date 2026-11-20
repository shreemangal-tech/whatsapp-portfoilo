import { afterEach, describe, expect, it, vi } from 'vitest';
import { PortfolioIntentIndexerService, nextIntentRetryDelayMs } from './portfolio-intent-indexer.service.js';
import { compilePublishedIntentBatch } from './portfolio-intent-catalog.js';

vi.mock('./portfolio-intent-catalog.js', () => ({
  compilePublishedIntentBatch: vi.fn(),
}));

const clinicId = 'a66c1172-46d1-42ba-a173-10407f9c44e3';
const now = new Date('2026-11-20T10:00:00.000Z');
const compile = vi.mocked(compilePublishedIntentBatch);

function setup(claimed = true) {
  const client = {
    portfolioAssistant: {
      findMany: vi.fn().mockResolvedValue([{ clinicId }]),
    },
    $queryRaw: vi.fn().mockResolvedValue(
      claimed ? [{ claimedAt: now, attempts: 1 }] : [],
    ),
    $executeRaw: vi.fn().mockResolvedValue(1),
  };
  return {
    service: new PortfolioIntentIndexerService({ client } as never),
    client,
  };
}

describe('Durable intent indexing worker', () => {
  afterEach(() => vi.clearAllMocks());

  it('uses bounded exponential retries rather than unbounded busy loops', () => {
    expect(nextIntentRetryDelayMs(1)).toBe(30_000);
    expect(nextIntentRetryDelayMs(2)).toBe(60_000);
    expect(nextIntentRetryDelayMs(100)).toBe(30 * 60_000);
  });

  it('does not call the provider without an atomic tenant claim', async () => {
    const { service, client } = setup(false);
    await service.reconcile(now);
    expect(compile).not.toHaveBeenCalled();
    expect(client.$executeRaw).not.toHaveBeenCalled();
  });

  it('clears a completed claim, preserving any concurrently enqueued newer job', async () => {
    compile.mockResolvedValueOnce('DONE');
    const { service, client } = setup();
    await service.reconcile(now);
    expect(compile).toHaveBeenCalledWith(
      client,
      clinicId,
      now,
    );
    expect(client.$executeRaw).toHaveBeenCalledOnce();
    const args = client.$executeRaw.mock.calls[0] as unknown[];
    expect(args).toContain(clinicId);
    expect(args).toContain(now);
  });

  it('leaves resumable progress in the database for the next worker pass', async () => {
    compile.mockResolvedValueOnce('PROGRESS');
    const { service, client } = setup();
    await service.reconcile(now);
    expect(compile).toHaveBeenCalledOnce();
    expect(client.$executeRaw).not.toHaveBeenCalled();
  });

  it('does not replace a new owner revision when a prior compiler claim turns stale', async () => {
    compile.mockResolvedValueOnce('STALE');
    const { service, client } = setup();
    await service.reconcile(now);
    expect(client.$executeRaw).not.toHaveBeenCalled();
  });

  it('releases transient AI budget/provider failures for a delayed retry', async () => {
    compile.mockResolvedValueOnce('RETRY');
    const { service, client } = setup();
    await service.reconcile(now);
    expect(client.$executeRaw).toHaveBeenCalledOnce();
    const call = client.$executeRaw.mock.calls[0] as unknown[];
    expect(call).toContain(clinicId);
    expect(call).toContain(now);
    expect(call).toContain('MODEL_OR_BUDGET_UNAVAILABLE');
  });

  it('isolates provider exceptions from the rest of the reconciliation loop', async () => {
    compile.mockRejectedValueOnce(new Error('RateLimit'));
    const { service, client } = setup();
    await expect(service.reconcile(now)).resolves.toBeUndefined();
    expect(client.$executeRaw).toHaveBeenCalledOnce();
  });
});
