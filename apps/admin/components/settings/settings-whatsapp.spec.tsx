// @vitest-environment jsdom

import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { createElement } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import type { WhatsappConnection } from '@clinic/contracts';

import { SettingsWhatsapp } from './settings-whatsapp';

const unregisteredConnection: WhatsappConnection = {
  approvedTemplateCount: 0,
  assetsStatus: 'VALIDATED',
  assetsValidatedAt: '2026-09-04T12:00:00.000Z',
  businessAccountName: 'Developer WABA',
  callbackVerifiedAt: null,
  configured: true,
  connectionStatus: 'PENDING',
  credentialsStatus: 'VALIDATED',
  credentialsValidatedAt: '2026-09-04T12:00:00.000Z',
  disconnectedAt: null,
  displayPhoneNumber: '+1 415 555 0123',
  hasRecentWebhook: false,
  hasSuccessfulOutbound: false,
  id: '11111111-1111-4111-8111-111111111111',
  lastErrorAt: null,
  lastErrorCode: null,
  lastSuccessfulOutboundAt: null,
  lastTemplateSyncAt: null,
  lastWebhookAt: null,
  phoneNumberId: '10987654321',
  phoneRegisteredAt: null,
  phoneRegistrationStatus: 'NOT_REGISTERED',
  provider: 'META',
  readinessReasons: ['PHONE_NOT_REGISTERED', 'WEBHOOK_NOT_SUBSCRIBED'],
  ready: false,
  subscriptionStatus: 'NOT_CONFIGURED',
  subscriptionUpdatedAt: null,
  templateCount: 0,
  wabaId: '12345678901',
};

afterEach(cleanup);

describe('SettingsWhatsapp developer tools', () => {
  it('directs an unregistered phone to Embedded Signup without offering subscribe', () => {
    render(
      createElement(SettingsWhatsapp, {
        access: {
          clinicId: '22222222-2222-4222-8222-222222222222',
          token: 'access-token',
        },
        connection: unregisteredConnection,
        onSaved: vi.fn(),
      }),
    );

    fireEvent.click(screen.getByText('Developer connection tools'));

    expect(
      screen.queryByRole('button', { name: 'Connect incoming messages' }),
    ).toBeNull();
    expect(screen.getByText('Meta phone registration required')).toBeTruthy();
    expect(
      screen.getByText(
        /Use Provider Workspace Embedded Signup before connecting incoming messages/,
      ),
    ).toBeTruthy();
  });
});
