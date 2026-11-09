// @vitest-environment jsdom

import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react';
import { createElement } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { EmbeddedSignupSession, PlatformClinic } from '@clinic/contracts';

import * as apiClient from '../lib/api-client';
import { EmbeddedSignupClientError } from '../lib/meta-embedded-signup';
import * as embeddedSignup from '../lib/meta-embedded-signup';
import { WhatsAppEmbeddedSignup } from './whatsapp-embedded-signup';

const clinic: PlatformClinic = {
  currency: 'USD',
  id: '11111111-1111-4111-8111-111111111111',
  invitationLastAttemptAt: null,
  invitationStatus: null,
  name: 'Test Clinic',
  ownerEmail: null,
  ownerCount: 1,
  ownerStatus: null,
  slug: 'test-clinic',
  status: 'ACTIVE',
  timezone: 'America/Los_Angeles',
  whatsappStatus: null,
};
const session: EmbeddedSignupSession = {
  appId: 'meta-app-id',
  configId: 'embedded-config-id',
  expiresAt: new Date(Date.now() + 60_000).toISOString(),
  graphApiVersion: 'v26.0',
  state: 's'.repeat(43),
};
const signupResult = {
  code: 'short-lived-code',
  phoneNumberId: '106540352242922',
  wabaId: '524126980791429',
};
const sdk: embeddedSignup.MetaSdk = { init: vi.fn(), login: vi.fn() };
const prepared: embeddedSignup.PreparedEmbeddedSignup = { sdk, session };

beforeEach(() => {
  vi.spyOn(apiClient, 'apiRequest').mockResolvedValue(session);
  vi.spyOn(embeddedSignup, 'prepareEmbeddedSignup').mockResolvedValue(prepared);
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('WhatsAppEmbeddedSignup', () => {
  it('prepares before rendering an actionable Connect WhatsApp button', async () => {
    const { rerender } = render(
      createElement(WhatsAppEmbeddedSignup, {
        clinic,
        onStatusRefresh: vi.fn(),
        token: 'access-token',
      }),
    );
    expect(
      screen.getByRole('button', { name: 'Preparing WhatsApp setup…' }),
    ).toHaveProperty('disabled', true);
    expect(
      await screen.findByRole('button', { name: 'Connect WhatsApp' }),
    ).toHaveProperty('disabled', false);
    rerender(
      createElement(WhatsAppEmbeddedSignup, {
        clinic: { ...clinic, whatsappStatus: 'CONNECTED' },
        onStatusRefresh: vi.fn(),
        token: 'access-token',
      }),
    );
    expect(
      screen.queryByRole('button', { name: 'Connect WhatsApp' }),
    ).toBeNull();
    expect(
      screen.getByText('WhatsApp is connected for this clinic.'),
    ).toBeTruthy();
  });

  it('lets a migration-marked legacy connection restart Embedded Signup', async () => {
    render(
      createElement(WhatsAppEmbeddedSignup, {
        clinic: { ...clinic, whatsappStatus: 'ERROR' },
        onStatusRefresh: vi.fn(),
        token: 'access-token',
      }),
    );
    expect(
      await screen.findByRole('button', { name: 'Reconnect WhatsApp' }),
    ).toHaveProperty('disabled', false);
  });

  it('clicks through the correct clinic session and completion then refreshes status', async () => {
    const refresh = vi.fn();
    const request = vi
      .mocked(apiClient.apiRequest)
      .mockImplementation((path) => {
        if (path.endsWith('/signup-session')) return Promise.resolve(session);
        return Promise.resolve({
          connectionStatus: 'CONNECTED',
          ready: true,
        });
      });
    vi.spyOn(embeddedSignup, 'runEmbeddedSignup').mockResolvedValue(
      signupResult,
    );
    render(
      createElement(WhatsAppEmbeddedSignup, {
        clinic,
        onStatusRefresh: refresh,
        token: 'access-token',
      }),
    );
    fireEvent.click(
      await screen.findByRole('button', { name: 'Connect WhatsApp' }),
    );
    expect(embeddedSignup.runEmbeddedSignup).toHaveBeenCalledOnce();
    await waitFor(() => {
      expect(refresh).toHaveBeenCalledOnce();
    });
    expect(request.mock.calls[0]?.[0]).toBe(
      `/platform/clinics/${clinic.id}/whatsapp/signup-session`,
    );
    expect(request.mock.calls[1]?.[0]).toBe(
      `/platform/clinics/${clinic.id}/whatsapp/complete-signup`,
    );
    expect(request.mock.calls[1]?.[2]).toMatchObject({
      body: { ...signupResult, state: session.state },
      method: 'POST',
    });
    expect(screen.getByText('WhatsApp connected.')).toBeTruthy();
  });

  it('shows SDK failure and cancellation safely', async () => {
    vi.mocked(embeddedSignup.prepareEmbeddedSignup)
      .mockRejectedValueOnce(
        new EmbeddedSignupClientError('META_SDK_LOAD_FAILED'),
      )
      .mockResolvedValue(prepared);
    const run = vi
      .spyOn(embeddedSignup, 'runEmbeddedSignup')
      .mockRejectedValueOnce(new EmbeddedSignupClientError('SIGNUP_CANCELLED'));
    render(
      createElement(WhatsAppEmbeddedSignup, {
        clinic,
        onStatusRefresh: vi.fn(),
        token: 'access-token',
      }),
    );
    expect(
      await screen.findByText(
        'WhatsApp setup could not load. Check your connection and try again.',
      ),
    ).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    fireEvent.click(
      await screen.findByRole('button', { name: 'Connect WhatsApp' }),
    );
    expect(
      await screen.findByText(
        'WhatsApp setup was cancelled. You can try again when ready.',
      ),
    ).toBeTruthy();
    expect(run).toHaveBeenCalledOnce();
  });

  it('allows retry after an API failure without rendering secrets', async () => {
    const request = vi
      .mocked(apiClient.apiRequest)
      .mockRejectedValueOnce(new Error('Temporary setup failure'))
      .mockResolvedValueOnce(session)
      .mockResolvedValueOnce({ connectionStatus: 'PENDING', ready: false });
    vi.spyOn(embeddedSignup, 'runEmbeddedSignup').mockResolvedValue(
      signupResult,
    );
    const consoleLog = vi.spyOn(console, 'log');
    render(
      createElement(WhatsAppEmbeddedSignup, {
        clinic,
        onStatusRefresh: vi.fn(),
        token: 'access-token',
      }),
    );
    expect(await screen.findByText('Temporary setup failure')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    fireEvent.click(
      await screen.findByRole('button', { name: 'Connect WhatsApp' }),
    );
    expect(
      await screen.findByText(/WhatsApp setup is still pending/),
    ).toBeTruthy();
    expect(request.mock.calls[0]?.[0]).toContain('/signup-session');
    expect(request.mock.calls[2]?.[0]).toContain('/complete-signup');
    expect(document.body.textContent).not.toContain('short-lived-code');
    expect(document.body.textContent).not.toContain('access-token');
    expect(consoleLog).not.toHaveBeenCalled();
  });

  it('does not complete a stale attempt after the selected clinic changes', async () => {
    let resolveSignup: ((result: typeof signupResult) => void) | undefined;
    vi.spyOn(embeddedSignup, 'runEmbeddedSignup').mockImplementation(
      () =>
        new Promise((resolve) => {
          resolveSignup = resolve;
        }),
    );
    const { rerender } = render(
      createElement(WhatsAppEmbeddedSignup, {
        clinic,
        onStatusRefresh: vi.fn(),
        token: 'access-token',
      }),
    );
    fireEvent.click(
      await screen.findByRole('button', { name: 'Connect WhatsApp' }),
    );
    await waitFor(() => {
      expect(resolveSignup).toBeTypeOf('function');
    });
    rerender(
      createElement(WhatsAppEmbeddedSignup, {
        clinic: {
          ...clinic,
          id: '22222222-2222-4222-8222-222222222222',
        },
        onStatusRefresh: vi.fn(),
        token: 'access-token',
      }),
    );
    resolveSignup?.(signupResult);
    await Promise.resolve();
    expect(
      vi
        .mocked(apiClient.apiRequest)
        .mock.calls.filter(([path]) => path.endsWith('/complete-signup')),
    ).toHaveLength(0);
  });
});
