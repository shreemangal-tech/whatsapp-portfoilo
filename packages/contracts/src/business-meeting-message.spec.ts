import { describe, expect, it } from 'vitest';
import { formatBusinessMeetingNotice } from './business-meeting-message.js';

const meeting = {
  startsAt: '2026-12-01T10:00:00.000Z',
  endsAt: '2026-12-01T10:30:00.000Z',
};

describe('Plain-text business meeting confirmation (code-only tests)', () => {
  it('confirms the exact owner-local date and time without a meeting URL', () => {
    const result = formatBusinessMeetingNotice(
      {
        ...meeting,
        status: 'CONFIRMED',
      },
      'Asia/Kolkata',
    );
    expect(result).toContain('3:30 PM GMT+5:30–4:00 PM GMT+5:30');
    expect(result).toContain('Asia/Kolkata');
    expect(result).not.toMatch(
      /https?:\/\/|zoom|meet\.google|teams\.microsoft/i,
    );
  });
  it('does not present a pending request as confirmed', () => {
    const result = formatBusinessMeetingNotice(
      {
        ...meeting,
        status: 'PENDING',
      },
      'UTC',
    );
    expect(result).toContain('not confirmed until');
  });
  it('uses the same date and timezone for cancellation notices', () => {
    const result = formatBusinessMeetingNotice(
      {
        ...meeting,
        status: 'CANCELLED',
      },
      'Asia/Kolkata',
    );
    expect(result).toContain('cancelled');
    expect(result).toContain('Asia/Kolkata');
  });
  it('rejects invalid intervals', () => {
    expect(() =>
      formatBusinessMeetingNotice(
        {
          startsAt: meeting.endsAt,
          endsAt: meeting.startsAt,
          status: 'CONFIRMED',
        },
        'UTC',
      ),
    ).toThrow('Invalid meeting interval.');
  });
});
