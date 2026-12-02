import type { ConfigService } from '@nestjs/config';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { BullMqReminderQueue } from './reminders/reminder-queue.js';
import { BullMqOutboundMessageQueue } from './whatsapp/outbound/outbound-message-queue.js';
import { BullMqReadReceiptQueue } from './whatsapp/read-receipts/read-receipt-queue.js';
import { BullMqWebhookQueue } from './whatsapp/webhooks/webhook-queue.js';

const queue = vi.hoisted(() => ({
  add: vi
    .fn<
      (
        name: string,
        data: unknown,
        options: { jobId?: string },
      ) => Promise<void>
    >()
    .mockResolvedValue(undefined),
  on: vi.fn(),
  close: vi.fn().mockResolvedValue(undefined),
  waitUntilReady: vi.fn().mockResolvedValue(undefined),
}));

vi.mock('bullmq', () => ({
  Queue: function MockQueue() {
    return queue;
  },
}));

const config = {
  get: vi.fn(() => 'redis://localhost:6379'),
} as unknown as ConfigService;

describe('BullMQ producer readiness', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it.each([
    [
      'webhook',
      () =>
        new BullMqWebhookQueue(config).enqueue({
          clinicId: 'clinic-a',
          webhookEventId: 'event-a',
          whatsappConnectionId: 'connection-a',
        }),
    ],
    [
      'outbound',
      () =>
        new BullMqOutboundMessageQueue(config).enqueue({
          clinicId: 'clinic-a',
          messageId: 'message-a',
          whatsappConnectionId: 'connection-a',
        }),
    ],
    [
      'read receipt',
      () =>
        new BullMqReadReceiptQueue(config).enqueue({
          clinicId: 'clinic-a',
          providerMessageId: 'wamid-a',
          whatsappConnectionId: 'connection-a',
        }),
    ],
    [
      'reminder',
      () =>
        new BullMqReminderQueue(config).enqueue(
          { clinicId: 'clinic-a', reminderId: 'reminder-a' },
          new Date(),
        ),
    ],
  ])('waits for Redis before the first %s enqueue', async (_name, enqueue) => {
    await enqueue();

    expect(queue.on).toHaveBeenCalledWith('error', expect.any(Function));
    expect(queue.waitUntilReady).toHaveBeenCalledOnce();
    expect(queue.add).toHaveBeenCalledOnce();
    expect(queue.waitUntilReady.mock.invocationCallOrder[0]).toBeLessThan(
      queue.add.mock.invocationCallOrder[0] ?? 0,
    );
  });

  it('uses a BullMQ-safe stable read-receipt job ID', async () => {
    await new BullMqReadReceiptQueue(config).enqueue({
      clinicId: 'clinic-a',
      providerMessageId: 'wamid:with:colons',
      whatsappConnectionId: 'connection-a',
    });

    expect(queue.add.mock.calls[0]?.[2].jobId).toMatch(/^[a-f0-9]{64}$/);
  });
});
