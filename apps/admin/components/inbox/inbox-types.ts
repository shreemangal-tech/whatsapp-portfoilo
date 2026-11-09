import type {
  ConversationAssignee,
  ConversationDetail,
  ConversationMessage,
  ConversationSummary,
  ConversationTemplateOption,
} from '@clinic/contracts';

export type ConversationCollection =
  | { status: 'loading' }
  | { status: 'error'; message: string }
  | {
      status: 'ready';
      conversations: ConversationSummary[];
      hasMore: boolean;
    };

export type AssigneeState =
  | { status: 'loading'; assignees: ConversationAssignee[] }
  | { status: 'ready'; assignees: ConversationAssignee[] }
  | { status: 'error'; assignees: ConversationAssignee[]; message: string };

export type ThreadState =
  | { status: 'idle' }
  | { status: 'loading' }
  | { status: 'error'; message: string }
  | {
      status: 'ready';
      detail: ConversationDetail;
      hasEarlierMessages: boolean;
      messages: ConversationMessage[];
      templates: ConversationTemplateOption[];
      templateStatus: 'error' | 'loading' | 'ready';
    };

export type PendingInboxAction =
  'assign' | 'mode' | 'reply' | 'template' | null;

export type LiveState = 'connecting' | 'live' | 'retrying';
