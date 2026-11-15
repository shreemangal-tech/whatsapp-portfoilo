import { describe, expect, it, vi } from 'vitest';
import { OwnerActivationService } from './owner-activation.service.js';

describe('Anonymous business registration (code-only tests)', () => {
  it('offers a neutral resend path even when mail delivery fails', async () => {
    const tx = {
      $queryRaw: vi.fn().mockResolvedValue([]),
      user: {
        findFirst: vi.fn().mockResolvedValue(null),
        createManyAndReturn: vi.fn().mockResolvedValue([{ id: 'new-user' }]),
      },
    };
    const database = {
      client: {
        $transaction: vi.fn(
          async (run: (value: typeof tx) => Promise<unknown>) => run(tx),
        ),
      },
    };
    const service = new OwnerActivationService(
      database as never,
      {} as never,
      {} as never,
      {} as never,
    );
    const attempted = vi.spyOn(service, 'issueForOwner').mockResolvedValue({
      status: 'FAILED',
      attemptedAt: new Date(),
    });
    const response = await service.register({
      name: 'Business Owner',
      email: 'owner@example.com',
    });
    expect(attempted).toHaveBeenCalledWith('new-user');
    expect(response.message).not.toMatch(/has been sent|check your email/i);
    expect(response.message).toMatch(/resend activation/i);
  });

  it('does not reveal whether an address already belongs to another account', async () => {
    const tx = {
      $queryRaw: vi.fn().mockResolvedValue([]),
      user: {
        findFirst: vi.fn().mockResolvedValue({
          id: 'existing',
          status: 'ACTIVE',
          businessSignupAt: null,
        }),
      },
    };
    const service = new OwnerActivationService(
      {
        client: {
          $transaction: vi.fn(
            async (run: (value: typeof tx) => Promise<unknown>) => run(tx),
          ),
        },
      } as never,
      {} as never,
      {} as never,
      {} as never,
    );
    const attempt = vi.spyOn(service, 'issueForOwner');
    const result = await service.register({
      name: 'Another Owner',
      email: 'owner@example.com',
    });
    expect(result.message).toMatch(/if the account is eligible/i);
    expect(attempt).not.toHaveBeenCalled();
  });
});
