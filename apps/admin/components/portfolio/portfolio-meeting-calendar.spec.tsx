// @vitest-environment jsdom

import { renderToStaticMarkup } from 'react-dom/server';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  PortfolioMeetingCalendar,
  type PortfolioMeeting,
} from './portfolio-meeting-calendar';

afterEach(cleanup);

describe('PortfolioMeetingCalendar', () => {
  const sampleConfirmedMeeting: PortfolioMeeting = {
    id: 'a1111111-1111-4111-8111-111111111111',
    customerName: 'Karan Singhania',
    meetingTypeId: 'a66c1172-46d1-42ba-a173-10407f9c44e3',
    startsAt: '2026-11-20T10:00:00.000Z',
    endsAt: '2026-11-20T10:45:00.000Z',
    status: 'CONFIRMED',
    notices: [
      {
        kind: 'DAY_BEFORE',
        status: 'PENDING',
        lastError: null,
        scheduledFor: '2026-11-19T10:00:00.000Z',
      },
    ],
  };

  const samplePendingMeeting: PortfolioMeeting = {
    id: 'a2222222-2222-4222-8222-222222222222',
    customerName: 'Ananya Roy',
    meetingTypeId: 'a66c1172-46d1-42ba-a173-10407f9c44e3',
    startsAt: '2026-11-21T14:00:00.000Z',
    endsAt: '2026-11-21T14:45:00.000Z',
    status: 'PENDING',
  };

  it('renders empty state when there are no meetings', () => {
    const html = renderToStaticMarkup(
      <PortfolioMeetingCalendar
        meetings={[]}
        timezone="Asia/Kolkata"
        onDecision={vi.fn()}
      />,
    );
    expect(html).toContain('No meetings yet');
    expect(html).toContain(
      'Meeting requests and confirmed bookings will appear here.',
    );
  });

  it('renders confirmed meeting with Cancel and Reschedule, but not Approve or Reject', () => {
    const html = renderToStaticMarkup(
      <PortfolioMeetingCalendar
        meetings={[sampleConfirmedMeeting]}
        timezone="Asia/Kolkata"
        onDecision={vi.fn()}
        onReschedule={vi.fn()}
      />,
    );
    expect(html).toContain('Karan Singhania');
    expect(html).toContain('Cancel');
    expect(html).toContain('Reschedule');
    expect(html).not.toContain('Approve');
    expect(html).not.toContain('Reject');
    expect(html).toContain('24-hour reminder');
    expect(html).toContain('Scheduled');
    expect(html).toContain('Copy customer message');
  });

  it('renders pending meeting with Approve and Reject, but not Cancel or Reschedule', () => {
    const html = renderToStaticMarkup(
      <PortfolioMeetingCalendar
        meetings={[samplePendingMeeting]}
        timezone="Asia/Kolkata"
        onDecision={vi.fn()}
        onReschedule={vi.fn()}
      />,
    );
    expect(html).toContain('Ananya Roy');
    expect(html).toContain('Approve');
    expect(html).toContain('Reject');
    expect(html).not.toContain('Cancel');
    expect(html).not.toContain('Reschedule');
  });

  it('never promises delivery when confirming a cancellation', () => {
    render(
      <PortfolioMeetingCalendar
        meetings={[sampleConfirmedMeeting]}
        timezone="Asia/Kolkata"
        onDecision={vi.fn()}
      />,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Cancel', exact: true }));
    const dialog = screen.getByRole('dialog');
    expect(dialog.textContent).toContain(
      'The app will try to notify the customer',
    );
    expect(dialog.textContent).toContain('manual follow-up may be needed');
    expect(dialog.textContent).not.toContain('will be sent to the customer');
  });

  it('does not leak clinic or doctor vocabulary', () => {
    const html = renderToStaticMarkup(
      <PortfolioMeetingCalendar
        meetings={[sampleConfirmedMeeting, samplePendingMeeting]}
        timezone="Asia/Kolkata"
        onDecision={vi.fn()}
        onReschedule={vi.fn()}
      />,
    );
    expect(html).not.toMatch(/\b(doctor|clinic|patient)\b/i);
  });
});
