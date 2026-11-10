import { Injectable } from '@nestjs/common';
import { DatabaseService } from '../database/database.service.js';

const HOUR_MS = 60 * 60 * 1000;

/** Tenant-scoped counts without loading the complete appointment history. */
@Injectable()
export class PortfolioOwnerSummaryService {
  constructor(private readonly database: DatabaseService) {}

  async get(clinicId: string, timezone: string) {
    const formatter = new Intl.DateTimeFormat('en-CA', {
      timeZone: timezone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    });
    const now = new Date();
    const localToday = formatter.format(now);

    // A local day is wholly within this UTC envelope, including UTC-12,
    // UTC+14 and daylight-saving transitions. The indexed time predicate
    // bounds the query before the final timezone-aware date comparison.
    const candidateStart = new Date(now.getTime() - 48 * HOUR_MS);
    const candidateEnd = new Date(now.getTime() + 48 * HOUR_MS);
    const [pendingMeetings, confirmedCandidates, newInquiries] =
      await Promise.all([
        this.database.client.portfolioMeeting.count({
          where: { clinicId, status: 'PENDING', startsAt: { gte: now } },
        }),
        this.database.client.portfolioMeeting.findMany({
          where: {
            clinicId,
            status: 'CONFIRMED',
            startsAt: { gte: candidateStart, lt: candidateEnd },
          },
          select: { startsAt: true },
        }),
        this.database.client.portfolioInquiry.count({
          where: { clinicId, status: 'NEW' },
        }),
      ]);

    return {
      pendingMeetings,
      todayMeetings: confirmedCandidates.filter(
        ({ startsAt }) => formatter.format(startsAt) === localToday,
      ).length,
      newInquiries,
    };
  }
}
