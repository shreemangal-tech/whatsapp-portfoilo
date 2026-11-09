import { describe, expect, it } from 'vitest';

import type { ProviderMessageOption } from '@clinic/contracts';

import {
  connectionSetupState,
  messageSetupState,
} from './provider-message-setup-state';

function option(
  status: ProviderMessageOption['status'],
): ProviderMessageOption {
  return {
    configuredTemplateId:
      status === 'NOT_SETUP' || status === 'OTHER_OPTION_ACTIVE'
        ? null
        : '22222222-2222-4222-8222-222222222222',
    description: 'Simple follow-up message.',
    id: '11111111-1111-4111-8111-111111111111',
    languageCode: 'en_US',
    languageLabel: 'English',
    preview: 'Hello. Please reply to continue this conversation.',
    purpose: 'PATIENT_CONTACT',
    status,
    title: 'Simple staff follow-up',
  };
}

describe('provider patient message setup states', () => {
  it('blocks message setup until WhatsApp is connected', () => {
    expect(messageSetupState([option('NOT_SETUP')], false)).toMatchObject({
      description: 'Available after WhatsApp is connected.',
      label: 'Locked',
      tone: 'locked',
    });
  });

  it('explains the next action before a message is configured', () => {
    expect(messageSetupState([option('NOT_SETUP')], true)).toMatchObject({
      description: 'Choose one message and send it to Meta for approval.',
      label: 'Not set up',
      tone: 'neutral',
    });
  });

  it('makes pending Meta approval passive instead of asking for another action', () => {
    expect(messageSetupState([option('WAITING_FOR_META')], true)).toMatchObject(
      {
        description:
          'Sent to Meta. No action is needed while approval is pending.',
        label: 'Waiting for Meta',
        tone: 'waiting',
      },
    );
  });

  it('marks an approved active message as ready', () => {
    expect(messageSetupState([option('READY')], true)).toMatchObject({
      description: 'Approved by Meta and ready to use.',
      label: 'Ready',
      tone: 'ready',
    });
  });

  it('gives a clear recovery instruction when a template needs attention', () => {
    expect(messageSetupState([option('NEEDS_ATTENTION')], true)).toMatchObject({
      description:
        'This message is not ready. Review it in Meta, then check the status again.',
      label: 'Needs attention',
      tone: 'attention',
    });
  });

  it('uses simple connection language for each connection state', () => {
    expect(connectionSetupState('CONNECTED')).toMatchObject({
      description: 'WhatsApp is ready. You can now set up messages.',
      label: 'Connected',
      ready: true,
      tone: 'ready',
    });
    expect(connectionSetupState('PENDING')).toMatchObject({
      description:
        'WhatsApp setup is not finished yet. Finish the connection before setting up messages.',
      label: 'Setup in progress',
      ready: false,
      tone: 'waiting',
    });
    expect(connectionSetupState('ERROR')).toMatchObject({
      description:
        'WhatsApp is not ready. Fix the connection before setting up messages.',
      label: 'Needs attention',
      ready: false,
      tone: 'attention',
    });
    expect(connectionSetupState(null)).toMatchObject({
      description:
        'WhatsApp is not connected. Connect it before setting up messages.',
      label: 'Not connected',
      ready: false,
      tone: 'locked',
    });
  });
});
