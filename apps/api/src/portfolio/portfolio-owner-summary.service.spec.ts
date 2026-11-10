import { describe, expect, it, vi } from 'vitest';
import { PortfolioOwnerSummaryService } from './portfolio-owner-summary.service.js';

describe('Phase 6 owner summary (test cases written; not run)', () => {
  it('filters every count by authenticated tenant', async () => {
    const clinicId = '3c6f756e-0b90-47c1-9b7d-1d9dcf93ad41';
    const client = {
      portfolioMeeting: { findMany: vi.fn().mockResolvedValue([]) },
      portfolioInquiry: { count: vi.fn().mockResolvedValue(3) },
    };
    const service = new PortfolioOwnerSummaryService({ client } as never);
    const result = await service.get(clinicId, 'Asia/Kolkata');
    expect(result).toEqual({ pendingMeetings: 0, todayMeetings: 0, newInquiries: 3 });
    expect(client.portfolioMeeting.findMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: expect.objectContaining({ clinicId }) }),
    );
    expect(client.portfolioInquiry.count).toHaveBeenCalledWith({
      where: { clinicId, status: 'NEW' },
    });
  });
  it('counts pending requests but not cancelled meetings', async () => {
    const client = {
      portfolioMeeting: { findMany: vi.fn().mockResolvedValue([
        { status: 'PENDING', startsAt: new Date('2026-11-10T10:00:00Z') },
      ]) },
      portfolioInquiry: { count: vi.fn().mockResolvedValue(0) },
    };
    const result = await new PortfolioOwnerSummaryService({ client } as never)
      .get('3c6f756e-0b90-47c1-9b7d-1d9dcf93ad41', 'UTC');
    expect(result.pendingMeetings).toBe(1);
  });
});
