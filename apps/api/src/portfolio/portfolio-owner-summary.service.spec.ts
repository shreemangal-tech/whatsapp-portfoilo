import { describe, expect, it, vi } from 'vitest';
import { PortfolioOwnerSummaryService } from './portfolio-owner-summary.service.js';

const businessId = '3c6f756e-0b90-47c1-9b7d-1d9dcf93ad41';

describe('Portfolio owner summary (code-only tests)', () => {
  it('counts using the authenticated business and a bounded confirmed range', async () => {
    const client = {
      portfolioMeeting: {
        count: vi.fn().mockResolvedValue(2),
        findMany: vi.fn().mockResolvedValue([]),
      },
      portfolioInquiry: { count: vi.fn().mockResolvedValue(3) },
    };
    const service = new PortfolioOwnerSummaryService({ client } as never);
    const result = await service.get(businessId, 'Asia/Kolkata');

    expect(result).toEqual({
      pendingMeetings: 2,
      todayMeetings: 0,
      newInquiries: 3,
    });
    expect(client.portfolioMeeting.count).toHaveBeenCalledWith({
      where: {
        clinicId: businessId,
        status: 'PENDING',
        startsAt: { gte: expect.any(Date) as unknown },
      },
    });
    expect(client.portfolioMeeting.findMany).toHaveBeenCalledWith({
      where: {
        clinicId: businessId,
        status: 'CONFIRMED',
        startsAt: {
          gte: expect.any(Date) as unknown,
          lt: expect.any(Date) as unknown,
        },
      },
      select: { startsAt: true },
    });
    expect(client.portfolioInquiry.count).toHaveBeenCalledWith({
      where: { clinicId: businessId, status: 'NEW' },
    });
  });

  it('excludes confirmed meetings outside the business local day', async () => {
    const today = new Date();
    const client = {
      portfolioMeeting: {
        count: vi.fn().mockResolvedValue(0),
        findMany: vi
          .fn()
          .mockResolvedValue([
            { startsAt: today },
            { startsAt: new Date(today.getTime() + 36 * 60 * 60 * 1000) },
          ]),
      },
      portfolioInquiry: { count: vi.fn().mockResolvedValue(0) },
    };
    const result = await new PortfolioOwnerSummaryService({
      client,
    } as never).get(businessId, 'UTC');
    expect(result.todayMeetings).toBe(1);
  });
});
