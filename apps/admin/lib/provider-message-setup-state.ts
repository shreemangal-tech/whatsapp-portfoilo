import type { ProviderMessageOption } from '@clinic/contracts';

export type MessageSetupTone =
  'attention' | 'locked' | 'neutral' | 'ready' | 'waiting';

export interface MessageSetupState {
  active: ProviderMessageOption | null;
  anotherMessageIsActive: boolean;
  description: string;
  label: string;
  selectable: ProviderMessageOption[];
  tone: MessageSetupTone;
}

export interface ConnectionSetupState {
  description: string;
  label: string;
  ready: boolean;
  tone: MessageSetupTone;
}

export function connectionSetupState(
  status: string | null,
): ConnectionSetupState {
  if (status === 'CONNECTED') {
    return {
      description: 'WhatsApp is ready. You can now set up messages.',
      label: 'Connected',
      ready: true,
      tone: 'ready',
    };
  }
  if (status === 'PENDING') {
    return {
      description:
        'WhatsApp setup is not finished yet. Finish the connection before setting up messages.',
      label: 'Setup in progress',
      ready: false,
      tone: 'waiting',
    };
  }
  if (status === 'ERROR') {
    return {
      description:
        'WhatsApp is not ready. Fix the connection before setting up messages.',
      label: 'Needs attention',
      ready: false,
      tone: 'attention',
    };
  }
  if (status === 'DISABLED') {
    return {
      description:
        'WhatsApp is turned off for this clinic. Reconnect it before setting up messages.',
      label: 'Disabled',
      ready: false,
      tone: 'attention',
    };
  }
  return {
    description:
      'WhatsApp is not connected. Connect it before setting up messages.',
    label: 'Not connected',
    ready: false,
    tone: 'locked',
  };
}

export function messageSetupState(
  options: readonly ProviderMessageOption[],
  connectionReady: boolean,
): MessageSetupState {
  const active =
    options.find(({ status }) =>
      ['READY', 'WAITING_FOR_META', 'NEEDS_ATTENTION'].includes(status),
    ) ?? null;
  const anotherMessageIsActive = options.some(
    ({ status }) => status === 'OTHER_OPTION_ACTIVE',
  );
  const selectable = options.filter(({ status }) => status === 'NOT_SETUP');

  if (!connectionReady) {
    return {
      active,
      anotherMessageIsActive,
      description: 'Available after WhatsApp is connected.',
      label: 'Locked',
      selectable,
      tone: 'locked',
    };
  }
  if (active?.status === 'READY') {
    return {
      active,
      anotherMessageIsActive,
      description: 'Approved by Meta and ready to use.',
      label: 'Ready',
      selectable,
      tone: 'ready',
    };
  }
  if (active?.status === 'WAITING_FOR_META') {
    return {
      active,
      anotherMessageIsActive,
      description:
        'Sent to Meta. No action is needed while approval is pending.',
      label: 'Waiting for Meta',
      selectable,
      tone: 'waiting',
    };
  }
  if (active?.status === 'NEEDS_ATTENTION') {
    return {
      active,
      anotherMessageIsActive,
      description:
        'This message is not ready. Review it in Meta, then check the status again.',
      label: 'Needs attention',
      selectable,
      tone: 'attention',
    };
  }
  if (anotherMessageIsActive) {
    return {
      active,
      anotherMessageIsActive,
      description: 'A message is already set up for this purpose.',
      label: 'Configured',
      selectable,
      tone: 'neutral',
    };
  }
  if (selectable.length === 0) {
    return {
      active,
      anotherMessageIsActive,
      description: 'No message option is available for this clinic.',
      label: 'Unavailable',
      selectable,
      tone: 'attention',
    };
  }
  return {
    active,
    anotherMessageIsActive,
    description: 'Choose one message and send it to Meta for approval.',
    label: 'Not set up',
    selectable,
    tone: 'neutral',
  };
}
