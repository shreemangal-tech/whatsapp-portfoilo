import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';

import { PortfolioDashboard } from './portfolio-dashboard';

const renderDashboard = () =>
  renderToStaticMarkup(
    <PortfolioDashboard
      clinicId="a66c1172-46d1-42ba-a173-10407f9c44e3"
      token="test-session"
      businessName="Acme Consulting"
      timezone="Asia/Kolkata"
      canManageWhatsApp={false}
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

  it('does not render clinic, doctor, patient or meeting-link UI', () => {
    const html = renderDashboard();
    expect(html).not.toMatch(/\b(clinic|doctor|patient)\b/i);
    expect(html).not.toMatch(/https?:\/\/meet\./i);
    expect(html).not.toContain('Join meeting');
  });
});
