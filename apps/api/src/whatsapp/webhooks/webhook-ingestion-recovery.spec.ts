import { describe, expect, it, vi } from 'vitest';

import { WebhookIngestionService } from './webhook-ingestion.service.js';

const clinicId = 'a66c1172-46d1-42ba-a173-10407f9c44e3';
const id = 'b66c1172-46d1-42ba-a173-10407f9c44e4';
const whatsappConnectionId = 'c66c1172-46d1-42ba-a173-10407f9c44e5';
const row = { clinicId, id, whatsappConnectionId };
const job = { clinicId, webhookEventId: id, whatsappConnectionId };

function setup() {
  const findMany = vi.fn().mockResolvedValue([row]);
  const enqueue = vi.fn().mockResolvedValue(undefined);
  const replay = vi.fn().mockResolvedValue(undefined);
  const service = new WebhookIngestionService(
    { client: { webhookEvent: { findMany } } } as never,
    {} as never,
    { get: vi.fn().mockReturnValue('false') } as never,
    {} as never,
    { enqueue, replay },
  );
  return { service, findMany, enqueue, replay };
}

describe('Durable inbound recovery', () => {
  it('only scans stale received events on connected channels', async () => {
    const { service, findMany, replay } = setup();
    const now = new Date('2026-11-24T10:00:00Z');
    await service.reconcileReceived(now);
    expect(findMany).toHaveBeenCalledWith({
      where: {
        processingStatus: 'RECEIVED',
        receivedAt: { lt: new Date(now.getTime() - 60_000) },
        whatsappConnection: { connectionStatus: 'CONNECTED' },
      },
      select: { id: true, clinicId: true, whatsappConnectionId: true },
      orderBy: [{ receivedAt: 'asc' }, { id: 'asc' }],
      take: 100,
    });
    expect(replay).toHaveBeenCalledWith(job);
  });

  it('continues scanning after one queue rejection', async () => {
    const { service, findMany, replay } = setup();
    const second = { ...row, id: 'second-event' };
    findMany.mockResolvedValueOnce([row, second]);
    replay.mockRejectedValueOnce(new Error('queue unavailable'));
    await service.reconcileReceived();
    expect(replay).toHaveBeenCalledTimes(2);
    expect(replay).toHaveBeenLastCalledWith({
      ...job,
      webhookEventId: second.id,
    });
  });

  it('releases scan guard after a database failure', async () => {
    const { service, findMany, replay } = setup();
    findMany.mockRejectedValueOnce(new Error('database unavailable'));
    await expect(service.reconcileReceived()).rejects.toThrow();
    await service.reconcileReceived();
    expect(replay).toHaveBeenCalledOnce();
  });

  it('does not run two concurrent scans in the same process', async () => {
    const { service, findMany, replay } = setup();
    await Promise.all([
      service.reconcileReceived(),
      service.reconcileReceived(),
    ]);
    expect(findMany).toHaveBeenCalledOnce();
    expect(replay).toHaveBeenCalledOnce();
  });
});
