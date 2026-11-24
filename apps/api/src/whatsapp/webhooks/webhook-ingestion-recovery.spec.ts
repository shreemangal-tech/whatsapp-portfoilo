import { describe, expect, it, vi } from 'vitest';

import { WebhookIngestionService } from './webhook-ingestion.service.js';

const clinicId = 'a66c1172-46d1-42ba-a173-10407f9c44e3';
const id = 'b66c1172-46d1-42ba-a173-10407f9c44e4';
const whatsappConnectionId = 'c66c1172-46d1-42ba-a173-10407f9c44e5';
const receivedAt = new Date('2026-11-24T09:00:00Z');
const row = {
  clinicId,
  id,
  whatsappConnectionId,
  receivedAt,
  whatsappConnection: { clinicId },
};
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
        whatsappConnection: {
          connectionStatus: 'CONNECTED',
          provider: 'META',
        },
      },
      select: {
        id: true,
        clinicId: true,
        whatsappConnectionId: true,
        receivedAt: true,
        whatsappConnection: { select: { clinicId: true } },
      },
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

  it('never enqueues a mismatched connection tenant', async () => {
    const { service, findMany, replay, enqueue } = setup();
    findMany.mockResolvedValueOnce([
      { ...row, whatsappConnection: { clinicId: 'another-tenant' } },
    ]);
    await service.reconcileReceived();
    expect(replay).not.toHaveBeenCalled();
    expect(enqueue).not.toHaveBeenCalled();
  });

  it('advances a full batch even when its jobs cannot be queued', async () => {
    const { service, findMany, replay } = setup();
    const batch = Array.from({ length: 100 }, (_, index) => ({
      ...row,
      id: `event-${String(index).padStart(3, '0')}`,
    }));
    findMany.mockResolvedValueOnce(batch).mockResolvedValueOnce([row]);
    replay.mockRejectedValueOnce(new Error('queue unavailable'));
    await service.reconcileReceived();
    await service.reconcileReceived();
    expect(findMany).toHaveBeenNthCalledWith(
      2,
      expect.objectContaining({
        where: expect.objectContaining({
          OR: [
            { receivedAt: { gt: receivedAt } },
            { receivedAt, id: { gt: 'event-099' } },
          ],
        }) as unknown,
      }),
    );
    expect(replay).toHaveBeenCalledTimes(101);
    await service.reconcileReceived();
    expect(findMany).toHaveBeenNthCalledWith(
      3,
      expect.objectContaining({
        where: {
          processingStatus: 'RECEIVED',
          receivedAt: expect.objectContaining({
            lt: expect.any(Date) as Date,
          }) as unknown,
          whatsappConnection: {
            connectionStatus: 'CONNECTED',
            provider: 'META',
          },
        },
      }),
    );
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
