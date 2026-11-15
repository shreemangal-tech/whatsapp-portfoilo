// @vitest-environment jsdom

import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import type { PlatformClinic } from '@clinic/contracts';

import * as apiClient from '../lib/api-client';
import { PlatformWorkspace } from './platform-workspace';

vi.mock('./provider-message-setup', () => ({
  ProviderMessageSetup: () => <div>Provider message setup</div>,
}));
vi.mock('./whatsapp-embedded-signup', () => ({
  WhatsAppEmbeddedSignup: () => <div>WhatsApp signup</div>,
}));

function clinic(status: PlatformClinic['status'] = 'ACTIVE'): PlatformClinic {
  return {
    currency: 'INR',
    id: '11111111-1111-4111-8111-111111111111',
    invitationLastAttemptAt: '2026-09-18T06:00:00.000Z',
    invitationStatus: 'SENT',
    name: 'North Star Clinic',
    ownerEmail: 'owner@north-star.example',
    ownerCount: 1,
    ownerStatus: 'ACTIVE',
    slug: 'north-star-clinic',
    status,
    timezone: 'Asia/Kolkata',
    whatsappStatus: 'CONNECTED',
  };
}

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('Portfolio provider dashboard (code-only tests)', () => {
  it('shows only business workspaces and hides legacy clinic controls', async () => {
    const portfolioBusiness: PlatformClinic = {
      ...clinic(),
      id: '22222222-2222-4222-8222-222222222222',
      name: 'श्री मंगल',
      slug: 'business-abc123',
      portfolioWorkspace: true,
    };
    vi.spyOn(apiClient, 'apiRequest')
      .mockResolvedValueOnce([clinic(), portfolioBusiness])
      .mockResolvedValueOnce([]);
    render(
      <PlatformWorkspace
        portfolio
        token="platform-token"
        onOpenClinic={vi.fn()}
      />,
    );
    expect(
      await screen.findByRole('heading', { name: 'Businesses' }),
    ).toBeTruthy();
    const directory = within(
      await screen.findByRole('region', { name: 'Businesses' }),
    );
    expect(await directory.findByText('श्री मंगल')).toBeTruthy();
    expect(
      directory.getByRole('heading', { name: 'Your businesses' }),
    ).toBeTruthy();
    expect(directory.queryByText('North Star Clinic')).toBeNull();
    expect(screen.queryByText('Doctors')).toBeNull();
    expect(screen.queryByText('Patients')).toBeNull();
    expect(screen.getByRole('button', { name: 'Add business' })).toBeTruthy();
  });
});

describe('PlatformWorkspace clinic lifecycle', () => {
  it('shows failed owner delivery and retries through the protected platform API', async () => {
    let current = clinic();
    current = {
      ...current,
      invitationStatus: 'FAILED',
      ownerStatus: 'PENDING_VERIFICATION',
    };
    const request = vi.spyOn(apiClient, 'apiRequest');
    request.mockImplementation((requestPath, _schema, options) => {
      if (requestPath === '/platform/clinics') {
        return Promise.resolve([current]);
      }
      if (
        requestPath ===
          `/platform/clinics/${current.id}/owner-invitation/resend` &&
        options?.method === 'POST'
      ) {
        return Promise.resolve({
          attemptedAt: '2026-09-18T07:00:00.000Z',
          clinicId: current.id,
          ownerEmail: current.ownerEmail,
          status: 'SENT',
        });
      }
      return Promise.reject(new Error(`Unexpected request: ${requestPath}`));
    });

    render(<PlatformWorkspace onOpenClinic={vi.fn()} token="platform-token" />);
    await waitFor(() => {
      expect(screen.getByText('Invitation failed')).toBeTruthy();
    });
    fireEvent.click(screen.getByRole('button', { name: 'Retry invitation' }));

    await waitFor(() => {
      expect(request).toHaveBeenCalledWith(
        `/platform/clinics/${current.id}/owner-invitation/resend`,
        expect.anything(),
        expect.objectContaining({ method: 'POST', token: 'platform-token' }),
      );
      expect(
        screen.getByText('Invitation sent to owner@north-star.example.'),
      ).toBeTruthy();
      expect(screen.getByText('Invitation sent')).toBeTruthy();
    });
  });

  it('lets a platform owner correct a pending email and sends a fresh invitation', async () => {
    let current: PlatformClinic = {
      ...clinic(),
      invitationStatus: 'FAILED',
      ownerStatus: 'PENDING_VERIFICATION',
    };
    const correctedEmail = 'corrected@north-star.example';
    const request = vi.spyOn(apiClient, 'apiRequest');
    request.mockImplementation((requestPath, _schema, options) => {
      if (requestPath === '/platform/clinics') {
        return Promise.resolve([current]);
      }
      if (
        requestPath === `/platform/clinics/${current.id}/owner-invitation` &&
        options?.method === 'PATCH'
      ) {
        const body = options.body as { email?: string };
        current = {
          ...current,
          invitationLastAttemptAt: '2026-09-18T08:00:00.000Z',
          invitationStatus: 'SENT',
          ownerEmail: body.email ?? current.ownerEmail,
        };
        return Promise.resolve({
          attemptedAt: current.invitationLastAttemptAt,
          clinicId: current.id,
          ownerEmail: current.ownerEmail,
          status: current.invitationStatus,
        });
      }
      return Promise.reject(new Error(`Unexpected request: ${requestPath}`));
    });

    render(<PlatformWorkspace onOpenClinic={vi.fn()} token="platform-token" />);
    await waitFor(() => {
      expect(screen.getByRole('button', { name: 'Edit email' })).toBeTruthy();
    });
    fireEvent.click(screen.getByRole('button', { name: 'Edit email' }));
    fireEvent.change(await screen.findByLabelText('Owner email'), {
      target: { value: correctedEmail },
    });
    fireEvent.click(
      screen.getByRole('button', { name: 'Save and send invitation' }),
    );

    await waitFor(() => {
      expect(request).toHaveBeenCalledWith(
        `/platform/clinics/${current.id}/owner-invitation`,
        expect.anything(),
        expect.objectContaining({
          body: { email: correctedEmail },
          method: 'PATCH',
          token: 'platform-token',
        }),
      );
      expect(
        screen.getByText(
          `Owner email updated and invitation sent to ${correctedEmail}.`,
        ),
      ).toBeTruthy();
      expect(screen.getByText(correctedEmail)).toBeTruthy();
    });
  });

  it('suspends and reactivates a clinic through the platform API', async () => {
    let current = clinic();
    const request = vi.spyOn(apiClient, 'apiRequest');
    request.mockImplementation((requestPath, _schema, options) => {
      if (requestPath === '/platform/clinics')
        return Promise.resolve([current]);
      if (
        requestPath === `/platform/clinics/${current.id}/status` &&
        options?.method === 'PATCH'
      ) {
        const body = options.body as {
          status?: PlatformClinic['status'];
        };
        current = {
          ...current,
          status: body.status ?? current.status,
        };
        return Promise.resolve(current);
      }
      return Promise.reject(new Error(`Unexpected request: ${requestPath}`));
    });
    render(<PlatformWorkspace onOpenClinic={vi.fn()} token="platform-token" />);
    await waitFor(() => {
      expect(
        screen.getByRole('button', { name: 'Suspend clinic' }),
      ).toBeTruthy();
    });
    fireEvent.click(screen.getByRole('button', { name: 'Suspend clinic' }));
    fireEvent.click(
      within(
        screen.getByRole('dialog', { name: 'Suspend this clinic?' }),
      ).getByRole('button', { name: 'Suspend clinic' }),
    );

    await waitFor(() => {
      expect(request).toHaveBeenCalledWith(
        `/platform/clinics/${current.id}/status`,
        expect.anything(),
        expect.objectContaining({
          body: { status: 'SUSPENDED' },
          method: 'PATCH',
          token: 'platform-token',
        }),
      );
      expect(screen.getByText('North Star Clinic suspended.')).toBeTruthy();
      expect(
        screen.getByRole('button', { name: 'Reactivate clinic' }),
      ).toBeTruthy();
    });
    expect(
      screen.getByRole('button', { name: /open workspace/i }),
    ).toHaveProperty('disabled', true);

    fireEvent.click(screen.getByRole('button', { name: 'Reactivate clinic' }));
    fireEvent.click(
      within(
        screen.getByRole('dialog', { name: 'Reactivate this clinic?' }),
      ).getByRole('button', { name: 'Reactivate clinic' }),
    );
    await waitFor(() => {
      expect(screen.getByText('North Star Clinic reactivated.')).toBeTruthy();
      expect(
        screen.getByRole('button', { name: 'Suspend clinic' }),
      ).toBeTruthy();
    });
  });

  it('marks a clinic inactive only after confirmation', async () => {
    let current = clinic();
    const request = vi.spyOn(apiClient, 'apiRequest');
    request.mockImplementation((requestPath, _schema, options) => {
      if (requestPath === '/platform/clinics')
        return Promise.resolve([current]);
      if (requestPath.endsWith('/status') && options?.method === 'PATCH') {
        current = { ...current, status: 'INACTIVE' };
        return Promise.resolve(current);
      }
      return Promise.reject(new Error(`Unexpected request: ${requestPath}`));
    });
    render(<PlatformWorkspace onOpenClinic={vi.fn()} token="platform-token" />);
    await waitFor(() => {
      expect(
        screen.getByRole('button', { name: 'Mark inactive' }),
      ).toBeTruthy();
    });
    fireEvent.click(screen.getByRole('button', { name: 'Mark inactive' }));
    expect(
      screen.getByRole('dialog', { name: 'Mark this clinic inactive?' }),
    ).toBeTruthy();
    expect(request).not.toHaveBeenCalledWith(
      expect.stringContaining('/status'),
      expect.anything(),
      expect.anything(),
    );
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    fireEvent.click(screen.getByRole('button', { name: 'Mark inactive' }));
    fireEvent.click(
      within(
        screen.getByRole('dialog', { name: 'Mark this clinic inactive?' }),
      ).getByRole('button', { name: 'Mark clinic inactive' }),
    );
    await waitFor(() => {
      expect(
        screen.getByText('North Star Clinic marked inactive.'),
      ).toBeTruthy();
      expect(screen.getAllByText('Inactive').length).toBeGreaterThan(0);
    });
  });
});
