import type { Metadata } from 'next';
import { notFound } from 'next/navigation';

import { DesignSystemPreview } from '../../components/ui/design-system-preview';

export const metadata: Metadata = {
  robots: { follow: false, index: false },
  title: 'Design system preview',
};

export default function DesignSystemPreviewPage() {
  if (process.env.DESIGN_SYSTEM_PREVIEW_ENABLED !== 'true') notFound();
  return <DesignSystemPreview />;
}
