/** Customer-facing meeting status copy. No meeting URL or external provider is used. */
export interface BusinessMeetingNotice {
  status: 'PENDING' | 'CONFIRMED' | 'REJECTED' | 'CANCELLED';
  startsAt: Date | string;
  endsAt: Date | string;
}

export function formatBusinessMeetingNotice(
  meeting: BusinessMeetingNotice,
  timezone: string,
): string {
  const startsAt = new Date(meeting.startsAt);
  const endsAt = new Date(meeting.endsAt);
  if (
    !Number.isFinite(startsAt.getTime()) ||
    !Number.isFinite(endsAt.getTime()) ||
    startsAt >= endsAt
  ) {
    throw new Error('Invalid meeting interval.');
  }
  const date = new Intl.DateTimeFormat('en', {
    timeZone: timezone,
    weekday: 'long',
    day: 'numeric',
    month: 'long',
    year: 'numeric',
  }).format(startsAt);
  const clock = new Intl.DateTimeFormat('en', {
    timeZone: timezone,
    hour: 'numeric',
    minute: '2-digit',
    timeZoneName: 'shortOffset',
  });
  const time = `${clock.format(startsAt)}–${clock.format(endsAt)} (${timezone})`;
  const when = `${date}, ${time}`;
  switch (meeting.status) {
    case 'CONFIRMED':
      return `Your meeting is confirmed for ${when}.`;
    case 'PENDING':
      return `Your meeting request for ${when} has been received. It is not confirmed until the business owner approves it.`;
    case 'REJECTED':
      return `Your meeting request for ${when} was not approved. Please contact the business to choose another time.`;
    case 'CANCELLED':
      return `Your meeting scheduled for ${when} has been cancelled.`;
  }
}
