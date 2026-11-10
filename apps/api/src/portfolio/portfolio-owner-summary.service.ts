import { Injectable } from '@nestjs/common';
import { DatabaseService } from '../database/database.service.js';

/** Phase 6 owner dashboard counts, always scoped to the authenticated business. */
@Injectable()
export class PortfolioOwnerSummaryService {
  constructor(private readonly database: DatabaseService) {}

  async get(clinicId: string, timezone: string) {
    // Build local-day UTC boundaries, including timezone offset transitions.
    const formatter = new Intl.DateTimeFormat('en-CA', {
      timeZone: timezone, year: 'numeric', month: '2-digit', day: '2-digit',
    });
    const localToday = formatter.format(new Date());
    const meetings = await this.database.client.portfolioMeeting.findMany({
      where: { clinicId, status: { in: ['PENDING', 'CONFIRMED'] } },
      select: { status: true, startsAt: true },
    });
    const [newInquiries] = await Promise.all([
      this.database.client.portfolioInquiry.count({ where: { clinicId, status: 'NEW' } }),
    ]);
    return {
      pendingMeetings: meetings.filter((meeting) => meeting.status === 'PENDING').length,
      todayMeetings: meetings.filter((meeting) =>
        meeting.status === 'CONFIRMED' && formatter.format(meeting.startsAt) === localToday
      ).length,
      newInquiries,
    };
  }
}
