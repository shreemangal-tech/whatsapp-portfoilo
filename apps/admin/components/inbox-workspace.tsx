'use client';

import { InboxWorkspace as InboxWorkspaceV2 } from './inbox-workspace-v2';

interface InboxWorkspaceProps {
  canWrite?: boolean;
  clinicId: string;
  clinicTimezone: string;
  initialConversationId?: string;
  initialNeedsReply?: boolean;
  portfolio?: boolean;
  onOpenSettings?: () => void;
  onUnauthorized: () => void;
  token: string;
}

export function InboxWorkspace(props: InboxWorkspaceProps) {
  return <InboxWorkspaceV2 key={props.clinicId} {...props} />;
}
