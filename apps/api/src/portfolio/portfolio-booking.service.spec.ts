import { describe, expect, it, vi } from 'vitest';
import { BadRequestException, ForbiddenException } from '@nestjs/common';
import { PortfolioBookingService } from './portfolio-booking.service.js';

const clinicId = 'a66c1172-46d1-42ba-a173-10407f9c44e3';
const valid = () => ({
  mode: 'OWNER_APPROVAL',
  timezone: 'Asia/Kolkata',
  bufferBeforeMinutes: 0,
  bufferAfterMinutes: 0,
  minimumNoticeMinutes: 60,
  maximumAdvanceDays: 60,
  meetingTypes: [],
  weeklyHours: Array.from({ length: 7 }, (_, weekday) => ({
    weekday,
    windows: [],
    breaks: [],
  })),
  closedDates: [],
});

describe('PostgreSQL portfolio booking policy', () => {
  const setup = () => {
    const tx = {
      $queryRaw: vi.fn().mockResolvedValue([]),
      clinic: { update: vi.fn().mockResolvedValue({}) },
      portfolioProfile: { updateMany: vi.fn().mockResolvedValue({ count: 0 }) },
      portfolioCalendar: {
        findUnique: vi.fn().mockResolvedValue(null),
        upsert: vi.fn().mockResolvedValue({}),
      },
      portfolioMeeting: {
        findFirst: vi.fn().mockResolvedValue(null),
      },
    };
    const client = {
      clinic: {
        findUniqueOrThrow: vi
          .fn()
          .mockResolvedValue({ timezone: 'Asia/Kolkata' }),
      },
      portfolioCalendar: {
        findUnique: vi.fn().mockResolvedValue(null),
      },
      $transaction: vi.fn(
        async (fn: (transaction: typeof tx) => Promise<unknown>) => fn(tx),
      ),
    };
    const service = new PortfolioBookingService({ client } as never);
    return { service, client, tx };
  };

  it('returns safe defaults without creating a calendar on GET', async () => {
    const { service, tx } = setup();
    const policy = await service.get(clinicId);
    expect(policy.businessId).toBe(clinicId);
    expect(policy.mode).toBe('OWNER_APPROVAL');
    expect(tx.portfolioCalendar.upsert).not.toHaveBeenCalled();
  });

  it('rejects a non-owner before writing', async () => {
    const { service, client } = setup();
    await expect(
      service.put(clinicId, 'STAFF', valid()),
    ).rejects.toBeInstanceOf(ForbiddenException);
    expect(client.$transaction).not.toHaveBeenCalled();
  });

  it('rejects invalid timezone', async () => {
    const { service, client } = setup();
    await expect(
      service.put(clinicId, 'OWNER', { ...valid(), timezone: 'Invalid/Zone' }),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(client.$transaction).not.toHaveBeenCalled();
  });

  it('rejects body-supplied business identity', async () => {
    const { service } = setup();
    await expect(
      service.put(clinicId, 'OWNER', { ...valid(), businessId: clinicId }),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('writes one tenant-scoped policy through a transaction', async () => {
    const { service, tx } = setup();
    const policy = await service.put(clinicId, 'OWNER', valid());
    expect(policy.businessId).toBe(clinicId);
    expect(tx.$queryRaw).toHaveBeenCalledTimes(1);
    expect(tx.clinic.update).toHaveBeenCalledWith({ where: { id: clinicId }, data: { timezone: 'Asia/Kolkata' } });
    expect(tx.portfolioProfile.updateMany).toHaveBeenCalledWith({ where: { clinicId }, data: { timezone: 'Asia/Kolkata' } });
    expect(tx.portfolioCalendar.upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { clinicId },
        create: expect.objectContaining({ clinicId }) as unknown,
      }),
    );
  });

  it('blocks policy replacement while confirmed future meetings exist', async () => {
    const { service, tx } = setup();
    tx.portfolioCalendar.findUnique.mockResolvedValueOnce({
      id: clinicId,
    });
    tx.portfolioMeeting.findFirst.mockResolvedValueOnce({
      id: clinicId,
    });
    await expect(
      service.put(clinicId, 'OWNER', valid()),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(tx.portfolioCalendar.upsert).not.toHaveBeenCalled();
  });
});
