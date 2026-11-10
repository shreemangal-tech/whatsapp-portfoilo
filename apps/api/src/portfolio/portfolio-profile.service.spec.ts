import { BadRequestException, ForbiddenException } from '@nestjs/common';
import { describe, expect, it, vi } from 'vitest';
import { PortfolioProfileService } from './portfolio-profile.service.js';

const clinicId = 'a66c1172-46d1-42ba-a173-10407f9c44e3';
const clinic = {
  id: clinicId,
  name: 'Example Studio',
  phone: null,
  email: null,
  updatedAt: new Date('2026-11-10T00:00:00.000Z'),
  portfolioProfile: null,
};

describe('PostgreSQL business profile', () => {
  const setup = () => {
    const tx = {
      $queryRaw: vi.fn().mockResolvedValue([]),
      clinic: {
        findUniqueOrThrow: vi.fn().mockResolvedValue(clinic),
        update: vi.fn().mockResolvedValue(clinic),
      },
      portfolioProfile: {
        upsert: vi.fn().mockResolvedValue({}),
      },
    };
    const client = {
      clinic: { findUniqueOrThrow: vi.fn().mockResolvedValue(clinic) },
      $transaction: vi.fn(async (callback: (transaction: typeof tx) => Promise<void>) =>
        callback(tx),
      ),
    };
    return { service: new PortfolioProfileService({ client } as never), tx, client };
  };

  it('returns safe defaults for existing tenants without portfolio profile rows', async () => {
    const { service } = setup();
    const result = await service.get(clinicId);
    expect(result).toMatchObject({
      id: clinicId,
      name: 'Example Studio',
      category: 'OTHER',
      website: null,
    });
  });

  it('normalizes blank legacy clinic contact values to null', async () => {
    const { service, client } = setup();
    client.clinic.findUniqueOrThrow.mockResolvedValueOnce({
      ...clinic,
      phone: '   ',
      email: '',
    });
    await expect(service.get(clinicId)).resolves.toMatchObject({
      phone: null,
      email: null,
    });
  });

  it('rejects non-owner writes before opening a transaction', async () => {
    const { service, client } = setup();
    await expect(service.patch(clinicId, 'STAFF', { name: 'Changed' }))
      .rejects.toBeInstanceOf(ForbiddenException);
    expect(client.$transaction).not.toHaveBeenCalled();
  });

  it('rejects tenant override and invalid website', async () => {
    const { service, client } = setup();
    await expect(service.patch(clinicId, 'OWNER', { id: clinicId, name: 'Bad' }))
      .rejects.toBeInstanceOf(BadRequestException);
    await expect(service.patch(clinicId, 'OWNER', { website: 'http://example.com' }))
      .rejects.toBeInstanceOf(BadRequestException);
    expect(client.$transaction).not.toHaveBeenCalled();
  });

  it('upserts profile using authenticated clinic identity only', async () => {
    const { service, tx } = setup();
    await service.patch(clinicId, 'OWNER', { ownerName: 'Solo Owner', website: null });
    expect(tx.$queryRaw).toHaveBeenCalledTimes(1);
    expect(tx.portfolioProfile.upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { clinicId },
        create: expect.objectContaining({
          clinicId,
          ownerName: 'Solo Owner',
          website: null,
        }),
      }),
    );
  });

  it('uses the new business name for first-time owner defaults', async () => {
    const { service, tx } = setup();
    await service.patch(clinicId, 'OWNER', { name: 'New Business' });
    expect(tx.portfolioProfile.upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        create: expect.objectContaining({ ownerName: 'New Business' }),
      }),
    );
  });

  it('updates only explicitly provided shared clinic fields', async () => {
    const { service, tx } = setup();
    await service.patch(clinicId, 'OWNER', { phone: '+919999999999' });
    expect(tx.clinic.update).toHaveBeenCalledWith({
      where: { id: clinicId },
      data: { phone: '+919999999999' },
    });
  });

  it('does not overwrite unrelated clinic fields', async () => {
    const { service, tx } = setup();
    await service.patch(clinicId, 'OWNER', { description: 'Consultation services' });
    expect(tx.clinic.update).not.toHaveBeenCalled();
  });
  it('reads only the authenticated tenant profile', async () => {
    const { service, client } = setup();
    const otherClinicId = 'b66c1172-46d1-42ba-a173-10407f9c44e4';
    await service.get(otherClinicId);
    expect(client.clinic.findUniqueOrThrow).toHaveBeenCalledWith({
      where: { id: otherClinicId },
      include: { portfolioProfile: true },
    });
  });

  it('locks and writes only the authenticated tenant on updates', async () => {
    const { service, tx } = setup();
    const otherClinicId = 'b66c1172-46d1-42ba-a173-10407f9c44e4';
    await service.patch(otherClinicId, 'OWNER', { description: 'Other business' });
    expect(tx.clinic.findUniqueOrThrow).toHaveBeenCalledWith({
      where: { id: otherClinicId },
      include: { portfolioProfile: true },
    });
    expect(tx.portfolioProfile.upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { clinicId: otherClinicId },
        create: expect.objectContaining({ clinicId: otherClinicId }),
      }),
    );
    expect(tx.clinic.update).not.toHaveBeenCalled();
  });

  it('preserves saved profile fields when patching a different field', async () => {
    const { service, tx } = setup();
    tx.clinic.findUniqueOrThrow.mockResolvedValueOnce({
      ...clinic,
      portfolioProfile: {
        ownerName: 'Existing Owner',
        category: 'CONSULTANT',
        description: 'Existing description',
        website: 'https://example.com',
      },
    } as never);
    await service.patch(clinicId, 'OWNER', { description: 'New description' });
    expect(tx.portfolioProfile.upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        update: { description: 'New description' },
        create: expect.objectContaining({
          ownerName: 'Existing Owner',
          category: 'CONSULTANT',
          website: 'https://example.com',
        }),
      }),
    );
  });
  it('explicitly clears a saved website without clearing unrelated fields', async () => {
    const { service, tx } = setup();
    tx.clinic.findUniqueOrThrow.mockResolvedValueOnce({
      ...clinic,
      portfolioProfile: {
        ownerName: 'Existing Owner',
        category: 'CONSULTANT',
        description: 'Existing description',
        website: 'https://example.com',
      },
    } as never);
    await service.patch(clinicId, 'OWNER', { website: null });
    expect(tx.portfolioProfile.upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        update: { website: null },
        create: expect.objectContaining({
          ownerName: 'Existing Owner',
          description: 'Existing description',
          website: null,
        }),
      }),
    );
  });

  it('rejects empty updates and unknown properties before any database work', async () => {
    const { service, client } = setup();
    await expect(service.patch(clinicId, 'OWNER', {}))
      .rejects.toBeInstanceOf(BadRequestException);
    await expect(service.patch(clinicId, 'OWNER', { timezone: 'UTC' }))
      .rejects.toBeInstanceOf(BadRequestException);
    expect(client.$transaction).not.toHaveBeenCalled();
  });
});
