'use client';

import { useState } from 'react';
import { CalendarDays, Inbox, Settings, LayoutDashboard } from 'lucide-react';

export type PortfolioOwnerTab = 'Today' | 'Inbox' | 'Calendar' | 'Settings';
export type PortfolioOwnerSummary = {
  businessName: string;
  pendingMeetings: number;
  todayMeetings: number;
  newInquiries: number;
};
export type PortfolioOwnerWorkspaceProps = {
  summary: PortfolioOwnerSummary;
  renderToday: () => React.ReactNode;
  renderInbox: () => React.ReactNode;
  renderCalendar: () => React.ReactNode;
  renderSettings: () => React.ReactNode;
};

/** Phase 6 reusable four-tab single-owner shell. Existing authentication is unchanged. */
export function PortfolioOwnerWorkspace({
  summary, renderToday, renderInbox, renderCalendar, renderSettings,
}: PortfolioOwnerWorkspaceProps) {
  const [tab, setTab] = useState<PortfolioOwnerTab>('Today');
  const tabs = [
    { name: 'Today' as const, icon: LayoutDashboard },
    { name: 'Inbox' as const, icon: Inbox },
    { name: 'Calendar' as const, icon: CalendarDays },
    { name: 'Settings' as const, icon: Settings },
  ];
  return (
    <main className="mx-auto w-full max-w-6xl space-y-5 px-4 py-6 sm:px-6">
      <header className="space-y-1">
        <h1 className="text-2xl font-semibold">{summary.businessName}</h1>
        <p className="text-sm text-slate-600">Your business workspace</p>
      </header>
      <section aria-label="Business overview" className="grid grid-cols-1 gap-3 sm:grid-cols-3">
        {[
          { label: 'Today’s meetings', value: summary.todayMeetings },
          { label: 'Pending approvals', value: summary.pendingMeetings },
          { label: 'New inquiries', value: summary.newInquiries },
        ].map(({ label, value }) => (
          <div key={label} className="rounded-xl border border-slate-200 bg-white p-4">
            <p className="text-sm text-slate-600">{label}</p>
            <p className="mt-1 text-2xl font-semibold">{value}</p>
          </div>
        ))}
      </section>
      <nav aria-label="Owner workspace" className="grid grid-cols-4 gap-1 rounded-xl bg-slate-100 p-1">
        {tabs.map(({ name, icon: Icon }) => (
          <button key={name} type="button" onClick={() => setTab(name)}
            aria-current={tab === name ? 'page' : undefined}
            className={`flex min-h-12 flex-col items-center justify-center gap-1 rounded-lg px-2 text-xs font-medium sm:flex-row sm:text-sm ${tab === name ? 'bg-white text-slate-950 shadow-sm' : 'text-slate-600 hover:text-slate-950'}`}>
            <Icon aria-hidden="true" className="h-4 w-4" />
            {name}
          </button>
        ))}
      </nav>
      <section aria-label={`${tab} content`} className="min-h-60">
        {tab === 'Today' ? renderToday() : tab === 'Inbox' ? renderInbox() :
          tab === 'Calendar' ? renderCalendar() : renderSettings()}
      </section>
    </main>
  );
}
