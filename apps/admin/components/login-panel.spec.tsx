// @vitest-environment jsdom

import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import * as apiClient from '../lib/api-client';
import {
  ClinicWorkspace,
  LoginPanel,
  RequiredPasswordChangePanel,
} from './clinic-workspace';

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  window.history.replaceState(null, '', '/');
});

describe('ClinicWorkspace session transition', () => {
  it('keeps hook order stable while refresh changes checking to ready', async () => {
    const request = vi.spyOn(apiClient, 'apiRequest');
    request.mockImplementation((path) => {
      if (path === '/auth/refresh') {
        return Promise.resolve({
          accessToken: 'platform-access-token',
          expiresInSeconds: 900,
          user: {
            email: 'platform@example.test',
            id: '11111111-1111-4111-8111-111111111111',
            loginId: null,
            mustChangePassword: false,
            name: 'Platform Owner',
            platformRole: 'PLATFORM_OWNER',
          },
        });
      }
      if (path === '/tenancy/memberships' || path === '/platform/clinics') {
        return Promise.resolve([]);
      }
      return Promise.reject(new Error(`Unexpected request: ${path}`));
    });

    render(<ClinicWorkspace />);

    expect(await screen.findByText('Platform administration')).toBeTruthy();
    expect(
      screen.getByRole('navigation', { name: 'Main navigation' }),
    ).toBeTruthy();
    // Wait for the async clinic fetch and initial navigation to settle.
    // Otherwise the navigation effect can close More just after clicking it.
    expect(
      await screen.findByText('No clinics yet', {}, { timeout: 5_000 }),
    ).toBeTruthy();
    // Platform owners have only three primary destinations, but can still
    // open More to inspect the actual deployed Admin build on mobile.
    fireEvent.click(screen.getByRole('button', { name: 'App information' }));
    expect(screen.getByText('App information')).toBeTruthy();
    expect(screen.getAllByLabelText(/Running app build:/)).toHaveLength(2);
  });
});

describe('LoginPanel password recovery', () => {
  it('requests a reset without exposing whether the owner exists', async () => {
    const request = vi.spyOn(apiClient, 'apiRequest').mockResolvedValue({
      message: 'If an eligible account exists, a reset link has been sent.',
    });
    render(<LoginPanel onAuthenticated={vi.fn()} />);

    fireEvent.click(screen.getByRole('button', { name: 'Forgot password?' }));
    fireEvent.change(screen.getByLabelText('Owner email address'), {
      target: { value: 'owner@example.test' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Send reset link' }));

    await waitFor(() => {
      expect(request).toHaveBeenCalledWith(
        '/auth/forgot-password',
        expect.anything(),
        {
          body: { email: 'owner@example.test' },
          method: 'POST',
        },
      );
    });
    expect(
      await screen.findByText(
        'If an eligible account exists, a reset link has been sent.',
      ),
    ).toBeTruthy();
  });

  it('reads a reset token from the URL fragment and submits a new password', async () => {
    window.history.replaceState(
      null,
      '',
      '/#reset-password=secure-reset-token',
    );
    const request = vi.spyOn(apiClient, 'apiRequest').mockResolvedValue({
      message: 'Your password has been reset. Sign in with your new password.',
    });
    render(<LoginPanel onAuthenticated={vi.fn()} />);

    expect(await screen.findByText('Create a new password')).toBeTruthy();
    fireEvent.change(screen.getByLabelText('New password'), {
      target: { value: 'new-password-value' },
    });
    fireEvent.change(screen.getByLabelText('Confirm new password'), {
      target: { value: 'new-password-value' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Reset password' }));

    await waitFor(() => {
      expect(request).toHaveBeenCalledWith(
        '/auth/reset-password',
        expect.anything(),
        {
          body: {
            password: 'new-password-value',
            token: 'secure-reset-token',
          },
          method: 'POST',
        },
      );
    });
    expect(window.location.hash).toBe('');
    expect(
      await screen.findByText(
        'Your password has been reset. Sign in with your new password.',
      ),
    ).toBeTruthy();
  });
});

describe('RequiredPasswordChangePanel', () => {
  it('replaces the temporary password before continuing', async () => {
    const request = vi.spyOn(apiClient, 'apiRequest').mockResolvedValue({
      message: 'Password changed successfully.',
    });
    const onChanged = vi.fn();
    render(
      <RequiredPasswordChangePanel
        onChanged={onChanged}
        onLogout={vi.fn()}
        session={{
          accessToken: 'staff-access-token',
          expiresInSeconds: 900,
          user: {
            email: null,
            id: crypto.randomUUID(),
            loginId: 'reception@clinic12',
            mustChangePassword: true,
            name: 'Reception Staff',
            platformRole: null,
          },
        }}
      />,
    );

    fireEvent.change(screen.getByLabelText('New password'), {
      target: { value: 'staff-private-password' },
    });
    fireEvent.change(screen.getByLabelText('Confirm new password'), {
      target: { value: 'staff-private-password' },
    });
    fireEvent.click(
      screen.getByRole('button', { name: 'Save password and continue' }),
    );

    await waitFor(() => {
      expect(request).toHaveBeenCalledWith(
        '/auth/change-password',
        expect.anything(),
        {
          body: { password: 'staff-private-password' },
          method: 'POST',
          token: 'staff-access-token',
        },
      );
      expect(onChanged).toHaveBeenCalledOnce();
    });
  });
});
