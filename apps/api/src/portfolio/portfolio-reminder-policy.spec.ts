import { describe, expect, it } from 'vitest';
import {
  isPortfolioNoticeCurrent,
  planPortfolioReminders,
} from './portfolio-reminder-policy.js';

const now = new Date('2026-11-10T10:00:00Z');
const meeting = {
  status: 'CONFIRMED',
  startsAt: new Date('2026-11-12T10:00:00Z'),
  updatedAt: now,
};
describe('Phase 7 deterministic reminder planning (not executed)', () => {
  it('schedules two reminders for future confirmed meetings', () => {
    expect(
      planPortfolioReminders(meeting, now).map((item) => item.kind),
    ).toEqual(['DAY_BEFORE', 'HOUR_BEFORE']);
  });
  it('never schedules pending or cancelled meetings', () => {
    expect(
      planPortfolioReminders({ ...meeting, status: 'PENDING' }, now),
    ).toEqual([]);
    expect(
      planPortfolioReminders({ ...meeting, status: 'CANCELLED' }, now),
    ).toEqual([]);
  });
  it('does not create reminders for past meetings', () => {
    expect(planPortfolioReminders({ ...meeting, startsAt: now }, now)).toEqual(
      [],
    );
  });
  it('expires a reminder that missed its delivery window and invalidates cancelled bookings', () => {
    const scheduled = new Date(meeting.startsAt.getTime() - 3_600_000);
    expect(
      isPortfolioNoticeCurrent('HOUR_BEFORE', meeting, scheduled, scheduled),
    ).toBe(true);
    const late = new Date(scheduled.getTime() + 16 * 60_000);
    expect(
      isPortfolioNoticeCurrent('HOUR_BEFORE', meeting, late, scheduled),
    ).toBe(false);
    expect(
      isPortfolioNoticeCurrent(
        'HOUR_BEFORE',
        { ...meeting, status: 'CANCELLED' },
        scheduled,
        scheduled,
      ),
    ).toBe(false);
  });
  it('does not create reminders already due', () => {
    const near = {
      ...meeting,
      startsAt: new Date(now.getTime() + 30 * 60_000),
    };
    expect(planPortfolioReminders(near, now)).toEqual([]);
  });
});
