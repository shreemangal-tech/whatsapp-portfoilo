import type { Metadata } from 'next';
import type { ReactNode } from 'react';

import { DOCUMENT_LANGUAGE, SkipLink } from './accessibility';
import { MaterialProvider } from '../components/ui/material-provider';
import './globals.css';
import './design-system.css';
import './desktop-architecture.css';
import './appointments-architecture.css';
import './appointments-unified.css';
import './doctors-architecture.css';
import './meta-review.css';
import './meta-review-dialog.css';
import './platform-setup.css';
import './inbox-architecture.css';
import './inbox-v3.css';
import './settings-architecture.css';
import './owner-dashboard.css';
import './services-architecture.css';
import './doctor-forms.css';
import './patient-portal.css';
import './shell-v2.css';
import './portfolio-workspace.css';
import './portfolio-dashboard.css';
import './booking-flow.css';
import './record-deletion.css';

export const metadata: Metadata = {
  description: 'A workspace for business meetings and WhatsApp conversations.',
  title:
    process.env.NEXT_PUBLIC_WORKSPACE_MODE === 'clinic'
      ? 'Clinic Reception'
      : 'WhatsApp Portfolio',
};

export default function RootLayout({
  children,
}: Readonly<{ children: ReactNode }>) {
  return (
    <html lang={DOCUMENT_LANGUAGE}>
      <body>
        <MaterialProvider>
          <SkipLink />
          {children}
        </MaterialProvider>
      </body>
    </html>
  );
}
