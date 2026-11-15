import { ConflictException } from '@nestjs/common';
import { describe, expect, it, vi } from 'vitest';
import { PlatformService } from './platform.service.js';

const actor = 'c77d7885-371c-439a-8661-f05769b9f410';
const verifiedOwnerId = 'cb10e3ba-a844-4b7b-adee-5287e8d02d4b';
const input = (name: string) => ({
  clinic: { name, timezone: 'Asia/Kolkata', currency: 'INR' },
  owner: { name: 'An Owner', email: 'owner@example.com' },
});

function setup() {
  const tx = {
    $queryRaw: vi.fn().mockResolvedValue([]),
    user: {
      findFirst: vi.fn().mockResolvedValue(null),
      findUniqueOrThrow: vi.fn().mockResolvedValue({
        email: 'owner@example.com',
        status: 'ACTIVE',
        platformRole: null,
        emailVerifiedAt: new Date(),
      }),
      create: vi
        .fn()
        .mockResolvedValue({ id: verifiedOwnerId, email: 'owner@example.com' }),
    },
    clinicUser: {
      count: vi.fn().mockResolvedValue(0),
      create: vi.fn().mockResolvedValue({}),
    },
    clinic: {
      create: vi.fn(({ data }: { data: { name: string; slug: string } }) => ({
        id: '3a0061f6-efda-4abd-b09d-e3e4d89ba2ed',
        ...data,
      })),
    },
  };
  const client = {
    $transaction: vi.fn(async (run: (value: typeof tx) => Promise<unknown>) =>
      run(tx),
    ),
  };
  const audit = { record: vi.fn().mockResolvedValue(undefined) };
  const activation = {
    issueForOwner: vi
      .fn()
      .mockResolvedValue({ status: 'SENT', attemptedAt: new Date() }),
  };
  const service = new PlatformService(
    { client } as never,
    {} as never,
    {} as never,
    audit,
    {} as never,
    {} as never,
    {} as never,
    activation as never,
    {} as never,
  );
  return { service, tx, activation, audit };
}

describe('Provider business provisioning (code-only tests)', () => {
  it('creates collision-resistant identifiers for identical names', async () => {
    const { service, tx } = setup();
    await service.provisionClinic(actor, input('Same Brand'), true);
    await service.provisionClinic(actor, input('Same Brand'), true);
    const first = tx.clinic.create.mock.calls[0]?.[0].data.slug;
    const second = tx.clinic.create.mock.calls[1]?.[0].data.slug;
    expect(first).toMatch(/^same-brand-[a-f0-9]{12}$/);
    expect(second).toMatch(/^same-brand-[a-f0-9]{12}$/);
    expect(first).not.toBe(second);
  });

  it('supports names written only in Hindi', async () => {
    const { service, tx } = setup();
    await service.provisionClinic(actor, input('श्री मंगल'), true);
    expect(tx.clinic.create.mock.calls[0]?.[0].data.slug).toMatch(
      /^business-[a-f0-9]{12}$/,
    );
  });

  it('links a verified, unassigned owner without replacing their password', async () => {
    const { service, tx, activation, audit } = setup();
    tx.user.findFirst.mockResolvedValue({ id: verifiedOwnerId });
    const result = await service.provisionClinic(
      actor,
      input('Available Owner'),
      true,
    );
    expect(result.activationEmailStatus).toBe('NOT_REQUIRED');
    expect(tx.user.create).not.toHaveBeenCalled();
    expect(tx.clinicUser.create).toHaveBeenCalledWith({
      data: {
        clinicId: result.clinicId,
        role: 'OWNER',
        userId: verifiedOwnerId,
      },
    });
    expect(activation.issueForOwner).not.toHaveBeenCalled();
    expect(audit.record).toHaveBeenCalledWith(
      tx,
      expect.objectContaining({
        after: expect.objectContaining({
          reusedVerifiedOwner: true,
        }) as unknown,
      }),
    );
  });

  it('refuses an already assigned owner under the user lock', async () => {
    const { service, tx } = setup();
    tx.user.findFirst.mockResolvedValue({ id: verifiedOwnerId });
    tx.clinicUser.count.mockResolvedValue(1);
    await expect(
      service.provisionClinic(actor, input('Another Business'), true),
    ).rejects.toBeInstanceOf(ConflictException);
    expect(tx.clinic.create).not.toHaveBeenCalled();
  });
});
