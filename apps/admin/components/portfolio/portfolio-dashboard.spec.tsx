import { renderToStaticMarkup } from 'react-dom/server';
import { CalendarCheck2 } from 'lucide-react';
import { describe, expect, it, vi } from 'vitest';

import {
  ActivityMixBar,
  InteractiveMetricCard,
  ReadinessRing,
  SkeletonList,
} from './portfolio-dashboard-ui';
import {
  meetingConfirmationFeedback,
  meetingRequestsEmptyMessage,
  pendingRequestsCaption,
  pendingRequestsTableLabel,
  PortfolioDashboard,
} from './portfolio-dashboard';

const renderDashboard = (canManageDay = false) =>
  renderToStaticMarkup(
    <PortfolioDashboard
      clinicId="a66c1172-46d1-42ba-a173-10407f9c44e3"
      token="test-session"
      businessName="Acme Consulting"
      timezone="Asia/Kolkata"
      canManageWhatsApp={false}
      canManageDay={canManageDay}
      onUnauthorized={vi.fn()}
      onOpenCalendar={vi.fn()}
      onOpenInbox={vi.fn()}
      onOpenSettings={vi.fn()}
    />,
  );

describe('Portfolio business dashboard (code-only tests)', () => {
  it('renders the business dashboard and its main sections', () => {
    const html = renderDashboard();
    expect(html).toContain('Welcome to Acme Consulting');
    expect(html).toContain('Upcoming meetings');
    expect(html).toContain('Meeting requests');
    expect(html).toContain('Recent inquiries');
    expect(html).toContain('Business readiness');
    expect(html).toContain('Asia/Kolkata');
  });

  it('places urgent customer work and readiness before optional private planning', () => {
    const html = renderDashboard(true);
    const work = html.indexOf('Your business today');
    const requests = html.indexOf('Meeting requests');
    const readiness = html.indexOf('Business readiness');
    const planner = html.indexOf('My day');
    expect(work).toBeGreaterThan(-1);
    expect(requests).toBeGreaterThan(work);
    expect(readiness).toBeGreaterThan(requests);
    expect(planner).toBeGreaterThan(readiness);
  });

  it('describes metric destinations for keyboard and screen-reader users', () => {
    const html = renderDashboard();
    expect(html).toContain('Open calendar');
    expect(html).toContain('Review meeting requests');
    expect(html).toContain('Jump to recent inquiries');
    expect(html).toContain('Manage published answers');
    expect(html).not.toContain('Open section');
  });

  it('describes the real booking mode rather than implying approval is always enabled', () => {
    expect(meetingRequestsEmptyMessage('REQUEST_ONLY')).toContain(
      'Meeting bookings are turned off',
    );
    expect(meetingRequestsEmptyMessage('INSTANT')).toContain(
      'confirm automatically',
    );
    expect(meetingRequestsEmptyMessage('OWNER_APPROVAL')).toContain(
      'No meeting requests need approval',
    );
    expect(meetingRequestsEmptyMessage(null)).toContain(
      'Booking mode is not available yet',
    );
  });

  it('describes pending requests without inventing an approval workflow', () => {
    expect(pendingRequestsCaption('OWNER_APPROVAL')).toBe('Need your approval');
    expect(pendingRequestsCaption('INSTANT')).toBe(
      'Review unexpected pending requests',
    );
    expect(pendingRequestsCaption('REQUEST_ONLY')).toBe(
      'Review any existing requests',
    );
    expect(pendingRequestsCaption(null)).toBe('Booking mode unavailable');
  });

  it('labels pending meetings without falsely claiming approval in other booking modes', () => {
    expect(pendingRequestsTableLabel('OWNER_APPROVAL')).toBe(
      'Meeting requests awaiting owner approval',
    );
    expect(pendingRequestsTableLabel('INSTANT')).toBe(
      'Pending meetings requiring review',
    );
    expect(pendingRequestsTableLabel('REQUEST_ONLY')).toBe(
      'Existing pending meeting requests',
    );
    expect(pendingRequestsTableLabel(null)).toBe('Pending meeting requests');
  });

  it('never equates confirmed booking with confirmed WhatsApp delivery', () => {
    expect(meetingConfirmationFeedback('SENT')).toContain('notification sent');
    expect(meetingConfirmationFeedback('QUEUED')).toContain(
      'delivery is not confirmed',
    );
    expect(meetingConfirmationFeedback('PENDING')).toContain(
      'delivery is not confirmed',
    );
    expect(meetingConfirmationFeedback('FAILED')).toContain(
      'not delivered automatically',
    );
    expect(meetingConfirmationFeedback('MANUAL_REQUIRED')).toContain(
      'Follow up',
    );
    expect(meetingConfirmationFeedback('UNCHANGED')).toContain(
      'not been verified',
    );
    expect(meetingConfirmationFeedback(undefined)).toContain(
      'not been verified',
    );
  });

  it('does not render clinic, doctor, patient or meeting-link UI', () => {
    const html = renderDashboard();
    expect(html).not.toMatch(/\b(clinic|doctor|patient)\b/i);
    expect(html).not.toMatch(/https?:\/\/meet\./i);
    expect(html).not.toContain('Join meeting');
  });

  it('renders interactive readiness gauge, telemetry breakdown, metric meter, and skeleton cards cleanly', () => {
    const gauge = renderToStaticMarkup(
      <ReadinessRing readyCount={2} totalCount={3} />,
    );
    expect(gauge).toContain('67%');
    expect(gauge).toContain('2 of 3 readiness checks completed');

    const telemetry = renderToStaticMarkup(
      <ActivityMixBar
        todayMeetings={2}
        pendingMeetings={1}
        newInquiries={3}
        publishedAnswers={5}
      />,
    );
    expect(telemetry).toContain('Live workload distribution');
    expect(telemetry).toContain('6 active items');
    expect(telemetry).toContain('5 answers active');
    const oneTelemetry = renderToStaticMarkup(
      <ActivityMixBar
        todayMeetings={1}
        pendingMeetings={0}
        newInquiries={0}
        publishedAnswers={1}
      />,
    );
    expect(oneTelemetry).toContain('1 active item · 1 answer active');

    const metric = renderToStaticMarkup(
      <InteractiveMetricCard
        index={0}
        title="Meetings today"
        actionLabel="Open calendar"
        value={4}
        caption="Confirmed for today"
        icon={CalendarCheck2}
        tone="green"
        barRatio={0.8}
        onClick={vi.fn()}
      />,
    );
    expect(metric).toContain('--metric-fill:80%');
    expect(metric).toContain('Open calendar');

    const skeleton = renderToStaticMarkup(
      <SkeletonList label="requests" rows={2} />,
    );
    expect(skeleton).toContain('Loading requests…');
  });
});
