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
      portfolioAssistant: {
        updateMany: vi.fn().mockResolvedValue({ count: 1 }),
      },
      portfolioCalendar: {
        findUnique: vi.fn().mockResolvedValue(null),
        upsert: vi.fn().mockResolvedValue({}),
      },
      portfolioMeeting: {
        findMany: vi.fn().mockResolvedValue([]),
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
    const audit = { record: vi.fn().mockResolvedValue(undefined) };
    const service = new PortfolioBookingService({ client } as never, audit);
    return { service, client, tx, audit };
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
      service.put(clinicId, 'STAFF', valid(), 'actor-id'),
    ).rejects.toBeInstanceOf(ForbiddenException);
    expect(client.$transaction).not.toHaveBeenCalled();
  });

  it('rejects invalid timezone', async () => {
    const { service, client } = setup();
    await expect(
      service.put(
        clinicId,
        'OWNER',
        { ...valid(), timezone: 'Invalid/Zone' },
        'actor-id',
      ),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(client.$transaction).not.toHaveBeenCalled();
  });

  it('rejects body-supplied business identity', async () => {
    const { service } = setup();
    await expect(
      service.put(
        clinicId,
        'OWNER',
        { ...valid(), businessId: clinicId },
        'actor-id',
      ),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('writes one tenant-scoped policy through a transaction', async () => {
    const { service, tx, audit } = setup();
    const policy = await service.put(clinicId, 'OWNER', valid(), 'actor-id');
    expect(policy.businessId).toBe(clinicId);
    expect(tx.$queryRaw).toHaveBeenCalledTimes(1);
    expect(tx.clinic.update).toHaveBeenCalledWith({
      where: { id: clinicId },
      data: { timezone: 'Asia/Kolkata' },
    });
    expect(tx.portfolioProfile.updateMany).toHaveBeenCalledWith({
      where: { clinicId },
      data: { timezone: 'Asia/Kolkata' },
    });
    expect(tx.portfolioCalendar.upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { clinicId },
        create: expect.objectContaining({ clinicId }) as unknown,
      }),
    );
    expect(audit.record).toHaveBeenCalledWith(
      tx,
      expect.objectContaining({
        action: 'BUSINESS_BOOKING_POLICY_UPDATED',
        actorUserId: 'actor-id',
        clinicId,
      }),
    );
  });

  const typeId = 'b58f140d-bbb4-4b3d-936d-6eaefcd2ed01';
  const reserved = () => {
    const startsAt = new Date(Date.now() + 3 * 86_400_000);
    startsAt.setUTCHours(10, 0, 0, 0);
    return {
      id: 'future-meeting',
      meetingTypeId: typeId,
      startsAt,
      endsAt: new Date(startsAt.getTime() + 30 * 60_000),
    };
  };
  const fullHours = () => ({
    ...valid(),
    meetingTypes: [
      { id: typeId, name: 'Consultation', durationMinutes: 30, active: true },
    ],
    weeklyHours: Array.from({ length: 7 }, (_, weekday) => ({
      weekday,
      windows: [{ startMinute: 0, endMinute: 1440 }],
      breaks: [],
    })),
  });

  it('permits non-conflicting policy edits with future confirmed meetings', async () => {
    const { service, tx } = setup();
    tx.portfolioCalendar.findUnique.mockResolvedValueOnce({
      policyJson: {
        ...fullHours(),
        businessId: clinicId,
        updatedAt: new Date().toISOString(),
      },
    });
    tx.portfolioMeeting.findMany.mockResolvedValueOnce([reserved()]);
    const updated = { ...fullHours(), minimumNoticeMinutes: 120 };
    await expect(
      service.put(clinicId, 'OWNER', updated, 'actor-id'),
    ).resolves.toMatchObject({
      minimumNoticeMinutes: 120,
    });
    expect(tx.portfolioCalendar.upsert).toHaveBeenCalledOnce();
  });

  it('rejects a change that invalidates a future confirmed reservation', async () => {
    const { service, tx } = setup();
    tx.portfolioCalendar.findUnique.mockResolvedValueOnce({
      policyJson: {
        ...fullHours(),
        businessId: clinicId,
        updatedAt: new Date().toISOString(),
      },
    });
    tx.portfolioMeeting.findMany.mockResolvedValueOnce([reserved()]);
    await expect(
      service.put(
        clinicId,
        'OWNER',
        {
          ...fullHours(),
          meetingTypes: [],
        },
        'actor-id',
      ),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(tx.portfolioCalendar.upsert).not.toHaveBeenCalled();
  });

  it('rejects larger buffers while future reservations are committed', async () => {
    const { service, tx } = setup();
    tx.portfolioCalendar.findUnique.mockResolvedValueOnce({
      policyJson: {
        ...fullHours(),
        businessId: clinicId,
        updatedAt: new Date().toISOString(),
      },
    });
    tx.portfolioMeeting.findMany.mockResolvedValueOnce([reserved()]);
    await expect(
      service.put(
        clinicId,
        'OWNER',
        {
          ...fullHours(),
          bufferBeforeMinutes: 15,
        },
        'actor-id',
      ),
    ).rejects.toBeInstanceOf(BadRequestException);
  });
});
