import type { Metadata } from 'next';
import type { ReactNode } from 'react';

export const metadata: Metadata = {
  robots: { follow: false, index: false, nocache: true },
  title: 'Your appointment | Clinic Reception',
};

export default function PatientPortalLayout({
  children,
}: Readonly<{ children: ReactNode }>) {
  return children;
}
