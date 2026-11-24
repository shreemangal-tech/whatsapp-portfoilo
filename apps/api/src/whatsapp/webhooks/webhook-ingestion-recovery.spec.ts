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
  const receiptFindMany = vi.fn().mockResolvedValue([]);
  const messageFindFirst = vi.fn().mockResolvedValue(null);
  const purgedFindFirst = vi.fn().mockResolvedValue(null);
  const enqueue = vi.fn().mockResolvedValue(undefined);
  const replay = vi.fn().mockResolvedValue(undefined);
  const service = new WebhookIngestionService(
    {
      client: {
        webhookEvent: {
          findMany: (args: { where: { processingStatus: string } }): unknown =>
            args.where.processingStatus === 'RECEIVED'
              ? findMany(args)
              : receiptFindMany(args),
        },
        message: { findFirst: messageFindFirst },
        purgedMessageReference: { findFirst: purgedFindFirst },
      },
    } as never,
    {} as never,
    { get: vi.fn().mockReturnValue('false') } as never,
    {} as never,
    { enqueue, replay },
  );
  return {
    service,
    findMany,
    receiptFindMany,
    messageFindFirst,
    purgedFindFirst,
    enqueue,
    replay,
  };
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

const receipt = {
  ...row,
  eventKey: 'receipt:delivered',
  payloadJson: {
    type: 'MESSAGE_STATUS',
    providerEventId: 'receipt:delivered',
    providerMessageId: 'provider-message',
    clientCorrelationId: 'd66c1172-46d1-42ba-a173-10407f9c44e6',
    phoneNumberId: 'phone-one',
    recipientE164: '+14155550100',
    occurredAt: '2026-11-24T09:00:00Z',
    status: 'DELIVERED',
  },
  whatsappConnection: { clinicId, phoneNumberId: 'phone-one' },
};

function setupReceipts() {
  const state = setup();
  state.findMany.mockResolvedValue([]);
  state.receiptFindMany.mockResolvedValue([receipt]);
  return state;
}

describe('Durable unmatched receipt recovery', () => {
  it('only scans stale unmatched Meta receipts without requiring an online connection', async () => {
    const { service, receiptFindMany, messageFindFirst, replay } =
      setupReceipts();
    messageFindFirst.mockResolvedValue({ id: 'matched' });
    const now = new Date('2026-11-24T10:00:00Z');
    await service.reconcileReceived(now);
    expect(receiptFindMany).toHaveBeenCalledOnce();
    expect(receiptFindMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          provider: 'META',
          processingStatus: 'FAILED',
          error: 'OUTBOUND_MESSAGE_NOT_FOUND',
          receivedAt: { lt: new Date(now.getTime() - 60_000) },
          whatsappConnection: { provider: 'META' },
        },
        orderBy: [{ receivedAt: 'asc' }, { id: 'asc' }],
        take: 100,
      }),
    );
    expect(replay).toHaveBeenCalledExactlyOnceWith(job);
  });

  it('keeps unknown receipts persisted and does not queue them repeatedly', async () => {
    const { service, messageFindFirst, purgedFindFirst, replay } =
      setupReceipts();
    await service.reconcileReceived();
    await service.reconcileReceived();
    expect(replay).not.toHaveBeenCalled();
    expect(messageFindFirst).toHaveBeenCalledWith({
      where: {
        clinicId,
        id: receipt.payloadJson.clientCorrelationId,
        direction: 'OUTBOUND',
        providerMessageId: null,
        conversation: {
          whatsappPhoneNumberId: 'phone-one',
          patient: { whatsappE164: '+14155550100' },
        },
      },
    });
    expect(purgedFindFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          clinicId,
          OR: [
            { providerMessageId: 'provider-message' },
            { messageId: receipt.payloadJson.clientCorrelationId },
          ],
        },
      }),
    );
  });

  it('lets the existing processor retire a receipt for a scoped purge reference', async () => {
    const { service, purgedFindFirst, replay } = setupReceipts();
    purgedFindFirst.mockResolvedValue({
      messageId: receipt.payloadJson.clientCorrelationId,
    });
    await service.reconcileReceived();
    expect(replay).toHaveBeenCalledExactlyOnceWith(job);
  });

  it.each([
    {
      ...receipt,
      whatsappConnection: { ...receipt.whatsappConnection, clinicId: 'other' },
    },
    { ...receipt, eventKey: 'wrong-event' },
    {
      ...receipt,
      whatsappConnection: {
        ...receipt.whatsappConnection,
        phoneNumberId: 'other-phone',
      },
    },
    { ...receipt, payloadJson: null },
    {
      ...receipt,
      payloadJson: { ...receipt.payloadJson, type: 'INBOUND_MESSAGE' },
    },
  ])(
    'rejects mismatched or malformed persisted receipt %#',
    async (invalid) => {
      const { service, receiptFindMany, messageFindFirst, replay } =
        setupReceipts();
      receiptFindMany.mockResolvedValue([invalid]);
      await service.reconcileReceived();
      expect(messageFindFirst).not.toHaveBeenCalled();
      expect(replay).not.toHaveBeenCalled();
    },
  );

  it('continues a receipt batch after queue failure', async () => {
    const { service, receiptFindMany, messageFindFirst, replay } =
      setupReceipts();
    receiptFindMany.mockResolvedValue([
      receipt,
      { ...receipt, id: 'next-receipt' },
    ]);
    messageFindFirst.mockResolvedValue({ id: 'matched' });
    replay.mockRejectedValueOnce(new Error('queue unavailable'));
    await service.reconcileReceived();
    expect(replay).toHaveBeenCalledTimes(2);
    expect(replay).toHaveBeenLastCalledWith({
      ...job,
      webhookEventId: 'next-receipt',
    });
  });

  it('advances past uncorrelated full pages and wraps independently of inbound recovery', async () => {
    const { service, receiptFindMany } = setupReceipts();
    const batch = Array.from({ length: 100 }, (_, index) => ({
      ...receipt,
      id: `receipt-${String(index).padStart(3, '0')}`,
    }));
    receiptFindMany
      .mockResolvedValueOnce(batch)
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([]);
    await service.reconcileReceived();
    await service.reconcileReceived();
    await service.reconcileReceived();
    expect(receiptFindMany).toHaveBeenNthCalledWith(
      2,
      expect.objectContaining({
        where: expect.objectContaining({
          OR: [
            { receivedAt: { gt: receivedAt } },
            { receivedAt, id: { gt: 'receipt-099' } },
          ],
        }) as unknown,
      }),
    );
    const third = receiptFindMany.mock.calls[2]?.[0] as
      { where: object } | undefined;
    expect(third).toBeDefined();
    expect(third?.where).not.toHaveProperty('OR');
  });

  it('releases the shared guard after a receipt scan database error', async () => {
    const { service, receiptFindMany } = setupReceipts();
    receiptFindMany.mockRejectedValueOnce(new Error('database unavailable'));
    await expect(service.reconcileReceived()).rejects.toThrow(
      'database unavailable',
    );
    await expect(service.reconcileReceived()).resolves.toBeUndefined();
    expect(receiptFindMany).toHaveBeenCalledTimes(2);
  });
});
