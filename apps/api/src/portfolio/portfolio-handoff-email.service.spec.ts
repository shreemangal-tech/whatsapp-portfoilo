import { ConfigService } from '@nestjs/config';
import { describe, expect, it, vi } from 'vitest';

import { PortfolioHandoffEmailService } from './portfolio-handoff-email.service.js';

describe('Portfolio owner handoff email recovery', () => {
  it('retries a one-day-old unresolved handoff without taking over the chat', async () => {
    const now = new Date('2026-11-18T10:00:00.000Z');
    const handoffAt = new Date('2026-11-17T10:00:00.000Z');
    const findMany = vi.fn().mockResolvedValue([
      {
        id: '22222222-2222-4222-8222-222222222222',
        clinicId: '11111111-1111-4111-8111-111111111111',
        automationRevision: 3,
        handoffRequestedAt: handoffAt,
        clinic: {
          memberships: [
            {
              userId: '33333333-3333-4333-8333-333333333333',
              user: { email: 'owner@example.test' },
            },
          ],
        },
      },
    ]);
    const updateMany = vi.fn().mockResolvedValue({ count: 1 });
    const sendHandoffAlert = vi.fn().mockResolvedValue(undefined);
    const service = new PortfolioHandoffEmailService(
      { client: { conversation: { findMany, updateMany } } } as never,
      { sendHandoffAlert } as never,
      new ConfigService(),
    );

    await service.reconcile(now);

    expect(findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          mode: 'HUMAN',
          // Include unresolved legacy handoffs with a null reason.
          handoffNotifiedAt: null,
          handoffRequestedAt: {
            gt: new Date('2026-11-11T10:00:00.000Z'),
            lte: now,
          },
          clinic: expect.objectContaining({
            portfolioAssistant: { handoffEmailEnabled: true },
          }) as unknown,
        }) as unknown,
      }) as unknown,
    );
    expect(sendHandoffAlert).toHaveBeenCalledWith(
      'owner@example.test',
      expect.stringContaining(
        'business-handoff/22222222-2222-4222-8222-222222222222/3/',
      ) as unknown,
    );
    expect(updateMany).toHaveBeenCalledTimes(2);
    expect(updateMany.mock.calls[0]?.[0]).toMatchObject({
      data: { handoffEmailAttemptAt: now },
    });
    expect(updateMany.mock.calls[1]?.[0]).toMatchObject({
      data: { handoffNotifiedAt: expect.any(Date) as unknown },
    });
  });

  it('does not send a duplicate email if the handoff was taken over before claiming it', async () => {
    const findMany = vi.fn().mockResolvedValue([
      {
        id: '22222222-2222-4222-8222-222222222222',
        clinicId: '11111111-1111-4111-8111-111111111111',
        automationRevision: 3,
        handoffRequestedAt: new Date('2026-11-18T09:30:00.000Z'),
        clinic: {
          memberships: [
            {
              userId: '33333333-3333-4333-8333-333333333333',
              user: { email: 'owner@example.test' },
            },
          ],
        },
      },
    ]);
    const updateMany = vi.fn().mockResolvedValue({ count: 0 });
    const sendHandoffAlert = vi.fn();
    const service = new PortfolioHandoffEmailService(
      { client: { conversation: { findMany, updateMany } } } as never,
      { sendHandoffAlert } as never,
      new ConfigService(),
    );

    await service.reconcile(new Date('2026-11-18T10:00:00.000Z'));

    expect(sendHandoffAlert).not.toHaveBeenCalled();
    expect(updateMany).toHaveBeenCalledOnce();
  });
});
