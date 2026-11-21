import { describe, expect, it, vi } from 'vitest';

import { WebhookIngestionService } from './webhook-ingestion.service.js';

describe('Durable WhatsApp webhook recovery after queue failures', () => {
  const clinicId = 'a66c1172-46d1-42ba-a173-10407f9c44e3';
  const webhookEventId = 'b66c1172-46d1-42ba-a173-10407f9c44e4';
  function setup() {
    const db = {
      client: {
        webhookEvent: {
          findMany: vi.fn().mockResolvedValue([
            {
              id: webhookEventId,
              clinicId,
              whatsappConnectionId: 'c66c1172-46d1-42ba-a173-10407f9c44e5',
            },
          ]),
        },
      },
    };
    const queue = {
      enqueue: vi.fn().mockResolvedValue(undefined),
      replay: vi.fn().mockResolvedValue(undefined),
    };
    const config = { get: vi.fn().mockReturnValue('false') };
    const service = new WebhookIngestionService(
      db as never, {} as never, config as never, {} as never, queue as never,
    );
    return { service, db, queue };
  }

  it('scans only stale RECEIVED events from connected tenant phones', async () => {
    const { service, db, queue } = setup();
    const now = new Date('2026-11-22T01:00:00Z');
    await service.reconcileReceived(now);
    expect(db.client.webhookEvent.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          processingStatus: 'RECEIVED',
          receivedAt: { lt: new Date(now.getTime() - 60_000) },
          whatsappConnection: { connectionStatus: 'CONNECTED' },
        }) as unknown,
        take: 100,
      }),
    );
    expect(queue.replay).toHaveBeenCalledWith({
      clinicId,
      webhookEventId,
      whatsappConnectionId: 'c66c1172-46d1-42ba-a173-10407f9c44e5',
    });
  });

  it('does not abort the batch when one Redis queue attempt fails', async () => {
    const { service, db, queue } = setup();
    db.client.webhookEvent.findMany.mockResolvedValue([
      {
        id: webhookEventId, clinicId,
        whatsappConnectionId: 'c66c1172-46d1-42ba-a173-10407f9c44e5',
      },
      {
        id: 'd66c1172-46d1-42ba-a173-10407f9c44e6', clinicId,
        whatsappConnectionId: 'c66c1172-46d1-42ba-a173-10407f9c44e5',
      },
    ]);
    queue.replay.mockRejectedValueOnce(new Error('Redis unavailable'));
    await expect(service.reconcileReceived()).resolves.toBeUndefined();
    expect(queue.replay).toHaveBeenCalledTimes(2);
  });
});
