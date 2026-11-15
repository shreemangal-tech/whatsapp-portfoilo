import { describe, expect, it, vi } from 'vitest';
import { ConflictException } from '@nestjs/common';
import { PasswordResetService } from './password-reset.service.js';

const platformOwner = {
  id: '9f7e58a6-2707-441e-9b3f-ff32797fdd21',
  email: 'platform@example.com',
  name: 'Platform Owner',
  platformRole: 'PLATFORM_OWNER',
  emailVerifiedAt: null,
  businessSignupAt: null,
  status: 'ACTIVE',
  memberships: [],
};

function setup() {
  const tx = {
    passwordResetToken: {
      findUnique: vi.fn().mockResolvedValue(null),
      updateMany: vi.fn().mockResolvedValue({ count: 1 }),
      create: vi.fn().mockResolvedValue({ id: 'reset-id' }),
    },
    user: { update: vi.fn().mockResolvedValue({}) },
    authSession: { updateMany: vi.fn().mockResolvedValue({ count: 2 }) },
    $queryRaw: vi.fn().mockResolvedValue([]),
  };
  const client = {
    user: { findFirst: vi.fn().mockResolvedValue(platformOwner) },
    $transaction: vi.fn(async (run: (value: typeof tx) => Promise<unknown>) =>
      run(tx),
    ),
  };
  const mail = { sendPasswordReset: vi.fn().mockResolvedValue(undefined) };
  const audit = { record: vi.fn().mockResolvedValue(undefined) };
  const service = new PasswordResetService(
    { client } as never,
    { hash: vi.fn().mockResolvedValue('hash') } as never,
    mail as never,
    audit,
  );
  return { service, client, mail, tx, audit };
}

describe('Platform Owner recovery (code-only tests)', () => {
  it('offers recovery to a bootstrapped Platform Owner without a membership', async () => {
    const { service, client, mail } = setup();
    await service.request(platformOwner.email);
    expect(client.user.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          email: platformOwner.email,
          status: 'ACTIVE',
          OR: expect.arrayContaining([
            { platformRole: 'PLATFORM_OWNER' },
          ]) as unknown,
        }) as unknown,
      }),
    );
    expect(mail.sendPasswordReset).toHaveBeenCalledOnce();
  });

  it('accepts a one-time token, verifies email possession, revokes sessions and audits', async () => {
    const { service, tx, audit } = setup();
    tx.passwordResetToken.findUnique.mockResolvedValue({
      id: 'reset-id',
      userId: platformOwner.id,
      user: platformOwner,
      usedAt: null,
      expiresAt: new Date(Date.now() + 60_000),
    });
    await service.reset('one-time-secret', 'a-long-new-password');
    expect(tx.user.update).toHaveBeenCalledWith({
      where: { id: platformOwner.id },
      data: expect.objectContaining({
        passwordHash: 'hash',
        emailVerifiedAt: expect.any(Date) as unknown,
      }) as unknown,
    });
    expect(tx.authSession.updateMany).toHaveBeenCalledWith({
      where: { revokedAt: null, userId: platformOwner.id },
      data: { revokedAt: expect.any(Date) as unknown },
    });
    expect(audit.record).toHaveBeenCalledWith(
      tx,
      expect.objectContaining({
        action: 'PLATFORM_OWNER_PASSWORD_RESET',
        actorUserId: platformOwner.id,
      }),
    );
  });

  it('rejects an already-used or expired reset token', async () => {
    const { service, tx } = setup();
    tx.passwordResetToken.findUnique.mockResolvedValue({
      id: 'reset-id',
      userId: platformOwner.id,
      user: platformOwner,
      usedAt: new Date(),
      expiresAt: new Date(Date.now() - 60_000),
    });
    await expect(
      service.reset('used-token', 'new-password'),
    ).rejects.toBeInstanceOf(ConflictException);
    expect(tx.user.update).not.toHaveBeenCalled();
  });
});
