import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  NotFoundException,
} from '@nestjs/common';
import { describe, expect, it, vi } from 'vitest';
import { PortfolioMeetingsService } from './portfolio-meetings.service.js';

const clinicId = 'a66c1172-46d1-42ba-a173-10407f9c44e3';
const meetingId = 'd8d68d8d-2a48-4f92-a36e-a71628a26061';
const meeting = {
  id: meetingId,
  clinicId,
  meetingTypeId: '9c67d993-332d-465d-85ae-9494e96bc983',
  customerName: 'Client',
  customerPhone: '+919999999999',
  startsAt: new Date('2026-12-01T10:00:00Z'),
  endsAt: new Date('2026-12-01T10:30:00Z'),
  reservedStartsAt: new Date('2026-12-01T10:00:00Z'),
  reservedEndsAt: new Date('2026-12-01T10:30:00Z'),
  status: 'PENDING',
};
const setup = () => {
  const tx = {
    $queryRaw: vi.fn().mockResolvedValue([]),
    portfolioMeeting: {
      findUnique: vi.fn().mockResolvedValue(null),
      findMany: vi.fn().mockResolvedValue([]),
      findFirst: vi.fn().mockResolvedValue(meeting),
      create: vi.fn().mockResolvedValue(meeting),
      update: vi
        .fn()
        .mockImplementation((input: { data: { status: string } }) => ({
          ...meeting,
          status: input.data.status,
        })),
    },
    portfolioCalendar: { findUnique: vi.fn().mockResolvedValue(null) },
    portfolioMeetingNotice: {
      create: vi.fn().mockResolvedValue({}),
      updateMany: vi.fn().mockResolvedValue({ count: 0 }),
      findMany: vi.fn().mockResolvedValue([]),
      update: vi.fn().mockResolvedValue({}),
    },
    message: { updateMany: vi.fn().mockResolvedValue({ count: 0 }) },
  };
  const client = {
    portfolioMeeting: { findMany: vi.fn().mockResolvedValue([]) },
    portfolioCalendar: { findUnique: vi.fn().mockResolvedValue(null) },
    $transaction: vi.fn(
      async (fn: (transaction: typeof tx) => Promise<unknown>) => fn(tx),
    ),
  };
  return {
    service: new PortfolioMeetingsService({ client } as never),
    tx,
    client,
  };
};
describe('Single-owner portfolio meetings (code-only tests)', () => {
  it('lists meetings scoped to authenticated business', async () => {
    const { service, client } = setup();
    await service.list(clinicId);
    expect(client.portfolioMeeting.findMany).toHaveBeenCalledWith({
      where: { clinicId },
      orderBy: { startsAt: 'asc' },
      include: {
        notices: {
          select: {
            kind: true,
            status: true,
            lastError: true,
            scheduledFor: true,
          },
          orderBy: { scheduledFor: 'asc' },
        },
      },
      take: 100,
    });
  });
  it('limits upcoming confirmed meetings to the current business', async () => {
    const { service, client } = setup();
    await service.list(clinicId, {
      status: 'CONFIRMED',
      upcoming: 'true',
      limit: '5',
    });
    expect(client.portfolioMeeting.findMany).toHaveBeenCalledWith({
      where: {
        clinicId,
        status: 'CONFIRMED',
        startsAt: { gte: expect.any(Date) as unknown },
      },
      orderBy: { startsAt: 'asc' },
      include: {
        notices: {
          select: {
            kind: true,
            status: true,
            lastError: true,
            scheduledFor: true,
          },
          orderBy: { scheduledFor: 'asc' },
        },
      },
      take: 5,
    });
  });
  it('returns the newest historical meetings first without hiding the future schedule', async () => {
    const { service, client } = setup();
    await service.list(clinicId, { upcoming: 'false' });
    expect(client.portfolioMeeting.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { clinicId, startsAt: { lt: expect.any(Date) as unknown } },
        orderBy: { startsAt: 'desc' },
      }),
    );
  });

  it('rejects rescheduling another tenant’s meeting before writing a replacement', async () => {
    const { service, tx } = setup();
    tx.portfolioMeeting.findFirst.mockResolvedValueOnce(null);
    await expect(
      service.reschedule(clinicId, 'OWNER', meetingId, {
        startsAt: '2099-12-01T10:30:00.000Z',
        idempotencyKey: 'reschedule-1',
      }),
    ).rejects.toBeInstanceOf(NotFoundException);
    expect(tx.portfolioMeeting.update).not.toHaveBeenCalled();
    expect(tx.portfolioMeeting.create).not.toHaveBeenCalled();
  });

  it('rejects malformed dashboard meeting filters before querying data', async () => {
    const { service, client } = setup();
    await expect(
      service.list(clinicId, { status: 'DOCTOR', limit: 5 }),
    ).rejects.toBeInstanceOf(BadRequestException);
    await expect(
      service.list(clinicId, { status: 'PENDING', limit: 101 }),
    ).rejects.toBeInstanceOf(BadRequestException);
    await expect(
      service.list(clinicId, { status: 'PENDING', clinicId: meetingId }),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(client.portfolioMeeting.findMany).not.toHaveBeenCalled();
  });
  it('rejects non-owner decisions before database access', async () => {
    const { service, client } = setup();
    await expect(
      service.decide(clinicId, 'STAFF', meetingId, { status: 'CONFIRMED' }),
    ).rejects.toBeInstanceOf(ForbiddenException);
    expect(client.$transaction).not.toHaveBeenCalled();
  });
  it('rejects a meeting from another tenant without updating', async () => {
    const { service, tx } = setup();
    tx.portfolioMeeting.findFirst.mockResolvedValueOnce(null);
    await expect(
      service.decide(clinicId, 'OWNER', meetingId, { status: 'CANCELLED' }),
    ).rejects.toBeInstanceOf(NotFoundException);
    expect(tx.portfolioMeeting.findFirst).toHaveBeenCalledWith({
      where: { id: meetingId, clinicId },
    });
    expect(tx.portfolioMeeting.update).not.toHaveBeenCalled();
  });
  it('cancels an existing pending meeting', async () => {
    const { service, tx } = setup();
    await service.decide(clinicId, 'OWNER', meetingId, { status: 'CANCELLED' });
    expect(tx.portfolioMeeting.update).toHaveBeenCalledWith({
      where: { id: meetingId },
      data: { status: 'CANCELLED' },
    });
    expect(tx.portfolioMeetingNotice.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        clinicId,
        meetingId,
        kind: 'CANCELLED',
      }) as unknown,
    });
  });
  it('reports an unchanged decision so customer messages are not duplicated', async () => {
    const { service, tx } = setup();
    tx.portfolioMeeting.findFirst.mockResolvedValueOnce({
      ...meeting,
      status: 'CONFIRMED',
    });
    const result = await service.decideWithTransition(
      clinicId,
      'OWNER',
      meetingId,
      {
        status: 'CONFIRMED',
      },
    );
    expect(result.changed).toBe(false);
    expect(tx.portfolioMeeting.update).not.toHaveBeenCalled();
  });

  it('rejects competing pending meetings and records notices on approval', async () => {
    const { service, tx } = setup();
    const future = new Date(Date.now() + 86_400_000);
    future.setUTCHours(10, 0, 0, 0);
    const end = new Date(future.getTime() + 30 * 60_000);
    const pending = {
      ...meeting,
      startsAt: future,
      endsAt: end,
      reservedStartsAt: future,
      reservedEndsAt: end,
    };
    const competing = {
      ...pending,
      id: 'd8d68d8d-2a48-4f92-a36e-a71628a26062',
    };
    tx.portfolioMeeting.findFirst
      .mockResolvedValueOnce(pending)
      .mockResolvedValueOnce(null);
    tx.portfolioCalendar.findUnique.mockResolvedValueOnce({
      policyJson: {
        businessId: clinicId,
        mode: 'OWNER_APPROVAL',
        timezone: 'UTC',
        bufferBeforeMinutes: 0,
        bufferAfterMinutes: 0,
        minimumNoticeMinutes: 0,
        maximumAdvanceDays: 60,
        meetingTypes: [
          {
            id: meeting.meetingTypeId,
            name: 'Consultation',
            durationMinutes: 30,
            active: true,
          },
        ],
        weeklyHours: Array.from({ length: 7 }, (_, weekday) => ({
          weekday,
          windows: [{ startMinute: 540, endMinute: 1020 }],
          breaks: [],
        })),
        closedDates: [],
        updatedAt: new Date().toISOString(),
      },
    });
    tx.portfolioMeeting.findMany.mockResolvedValueOnce([{ id: competing.id }]);
    tx.portfolioMeeting.update
      .mockResolvedValueOnce({ ...pending, status: 'CONFIRMED' })
      .mockResolvedValueOnce({ ...competing, status: 'REJECTED' });
    await service.decide(clinicId, 'OWNER', meetingId, {
      status: 'CONFIRMED',
    });
    expect(tx.portfolioMeeting.update).toHaveBeenCalledWith({
      where: { id: competing.id },
      data: { status: 'REJECTED' },
    });
    expect(tx.portfolioMeetingNotice.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        clinicId,
        meetingId: competing.id,
        kind: 'REJECTED',
      }) as unknown,
    });
  });

  it('does not approve an already rejected meeting', async () => {
    const { service, tx } = setup();
    tx.portfolioMeeting.findFirst.mockResolvedValueOnce({
      ...meeting,
      status: 'REJECTED',
    });
    await expect(
      service.decide(clinicId, 'OWNER', meetingId, { status: 'CONFIRMED' }),
    ).rejects.toBeInstanceOf(ConflictException);
    expect(tx.portfolioMeeting.update).not.toHaveBeenCalled();
  });
  it('rejects invalid request data without starting transaction', async () => {
    const { service, client } = setup();
    await expect(
      service.request(clinicId, { customerName: 'Client', clinicId }),
    ).rejects.toThrow();
    expect(client.$transaction).not.toHaveBeenCalled();
  });
  it('does not create a meeting in inquiry-only mode', async () => {
    const { service, tx } = setup();
    tx.portfolioCalendar.findUnique.mockResolvedValueOnce({
      policyJson: {
        businessId: clinicId,
        mode: 'REQUEST_ONLY',
        timezone: 'Asia/Kolkata',
        bufferBeforeMinutes: 0,
        bufferAfterMinutes: 0,
        minimumNoticeMinutes: 0,
        maximumAdvanceDays: 60,
        meetingTypes: [],
        weeklyHours: Array.from({ length: 7 }, (_, weekday) => ({
          weekday,
          windows: [],
          breaks: [],
        })),
        closedDates: [],
        updatedAt: new Date().toISOString(),
      },
    });
    await expect(
      service.request(clinicId, {
        meetingTypeId: meeting.meetingTypeId,
        customerName: 'Client',
        customerPhone: '+919999999999',
        startsAt: '2026-12-01T10:00:00Z',
        idempotencyKey: 'booking-001',
      }),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(tx.portfolioMeeting.create).not.toHaveBeenCalled();
  });

  it('hides pending and confirmed reservations when reading slots', async () => {
    const { service, client } = setup();
    const date = '2026-12-02';
    client.portfolioCalendar.findUnique.mockResolvedValueOnce({
      policyJson: {
        businessId: clinicId,
        mode: 'OWNER_APPROVAL',
        timezone: 'UTC',
        bufferBeforeMinutes: 0,
        bufferAfterMinutes: 0,
        minimumNoticeMinutes: 0,
        maximumAdvanceDays: 60,
        meetingTypes: [
          {
            id: meeting.meetingTypeId,
            name: 'Consultation',
            durationMinutes: 30,
            active: true,
          },
        ],
        weeklyHours: Array.from({ length: 7 }, (_, weekday) => ({
          weekday,
          windows: [{ startMinute: 540, endMinute: 1020 }],
          breaks: [],
        })),
        closedDates: [],
        updatedAt: new Date().toISOString(),
      },
    });
    client.portfolioMeeting.findMany.mockResolvedValueOnce([
      {
        reservedStartsAt: new Date(date + 'T13:00:00Z'),
        reservedEndsAt: new Date(date + 'T13:30:00Z'),
      },
    ]);
    const slots = await service.slots(
      clinicId,
      { meetingTypeId: meeting.meetingTypeId, date },
      undefined,
      new Date(date + 'T08:00:00Z'),
    );
    expect(slots).not.toContain(date + 'T13:00:00.000Z');
    expect(slots).toContain(date + 'T15:00:00.000Z');
    expect(client.portfolioMeeting.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          clinicId,
          status: { in: ['CONFIRMED', 'PENDING'] },
        }) as unknown,
      }),
    );
  });

  it('returns no available slots until a calendar is configured', async () => {
    const { service, client } = setup();
    const result = await service.slots(clinicId, {
      meetingTypeId: meeting.meetingTypeId,
      date: '2026-12-01',
    });
    expect(result).toEqual([]);
    expect(client.portfolioCalendar.findUnique).toHaveBeenCalledWith({
      where: { clinicId },
    });
  });

  it('rejects malformed slot queries before database access', async () => {
    const { service, client } = setup();
    await expect(
      service.slots(clinicId, {
        meetingTypeId: 'not-a-uuid',
        date: '2026-12-01',
      }),
    ).rejects.toThrow();
    expect(client.portfolioCalendar.findUnique).not.toHaveBeenCalled();
  });

  it('rejects slot queries with caller-provided tenant identity', async () => {
    const { service, client } = setup();
    await expect(
      service.slots(clinicId, {
        meetingTypeId: meeting.meetingTypeId,
        date: '2026-12-01',
        clinicId: 'different',
      }),
    ).rejects.toThrow();
    expect(client.portfolioCalendar.findUnique).not.toHaveBeenCalled();
  });
});
