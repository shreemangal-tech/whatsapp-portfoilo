// @vitest-environment jsdom

import { cleanup, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import type { ClinicProfile } from '@clinic/contracts';

import * as apiClient from '../lib/api-client';
import { SettingsWorkspace } from './settings-workspace-v2';

vi.mock('./settings/settings-overview', () => ({
  SettingsOverview: () => <h2>Setup overview</h2>,
}));
vi.mock('./settings/settings-clinic-details', () => ({
  SettingsClinicDetails: () => <h2>Clinic details form</h2>,
}));
vi.mock('./settings/settings-clinic-hours', () => ({
  SettingsClinicHours: () => <h2>Clinic hours form</h2>,
}));
vi.mock('./settings/settings-booking', () => ({
  SettingsBooking: () => <h2>Booking form</h2>,
}));
vi.mock('./settings/settings-whatsapp', () => ({
  SettingsWhatsapp: () => <h2>WhatsApp form</h2>,
}));
vi.mock('./settings/settings-staff', () => ({
  SettingsStaff: () => <h2>Staff form</h2>,
}));
vi.mock('./settings/settings-permissions', () => ({
  SettingsPermissions: () => <h2>Permissions form</h2>,
}));

const profile: ClinicProfile = {
  addressLine1: '18 Wellness Avenue',
  addressLine2: null,
  city: 'Pune',
  country: 'IN',
  currency: 'INR',
  defaultBookingHorizonDays: 30,
  defaultLeadTimeMinutes: 60,
  email: 'clinic@example.test',
  id: '11111111-1111-4111-8111-111111111111',
  latitude: null,
  longitude: null,
  name: 'Redesign Clinic',
  openingHours: [],
  phone: '+919000000000',
  postalCode: '411001',
  reminder24HourEnabled: false,
  reminder2HourEnabled: false,
  slug: 'redesign-clinic',
  state: 'Maharashtra',
  status: 'ACTIVE',
  timezone: 'Asia/Kolkata',
  updatedAt: '2026-09-24T04:00:00.000Z',
};

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('SettingsWorkspace', () => {
  it('keeps optional API failures local while the settings shell remains usable', async () => {
    vi.spyOn(apiClient, 'apiRequest').mockImplementation((path) => {
      if (path === '/clinics/current') return Promise.resolve(profile);
      if (path === '/team') return Promise.resolve([]);
      if (path === '/whatsapp/connection') {
        return Promise.reject(new Error('Meta unavailable'));
      }
      if (path === '/whatsapp/templates/capabilities') {
        return Promise.reject(new Error('Template status unavailable'));
      }
      if (path === '/doctors' || path === '/services') {
        return Promise.resolve([]);
      }
      return Promise.reject(new Error(`Unexpected request: ${path}`));
    });

    render(
      <SettingsWorkspace
        clinicId={profile.id}
        clinicRole="OWNER"
        onOpenCatalog={vi.fn()}
        onUnauthorized={vi.fn()}
        permissions={[
          'CLINIC_UPDATE',
          'TEAM_MANAGE',
          'STAFF_PERMISSIONS_MANAGE',
          'WHATSAPP_MANAGE',
        ]}
        token="token"
      />,
    );

    expect(await screen.findByText('Setup overview')).toBeTruthy();
    expect(screen.getByText(/WhatsApp status, Message readiness/)).toBeTruthy();
    expect(screen.getByRole('button', { name: /Clinic details/ })).toBeTruthy();
  });

  it('does not render settings sections outside the current permissions', async () => {
    const request = vi
      .spyOn(apiClient, 'apiRequest')
      .mockImplementation((path) => {
        if (path === '/clinics/current') return Promise.resolve(profile);
        if (path === '/doctors' || path === '/services')
          return Promise.resolve([]);
        return Promise.reject(new Error(`Unexpected request: ${path}`));
      });

    render(
      <SettingsWorkspace
        clinicId={profile.id}
        clinicRole="RECEPTIONIST"
        onOpenCatalog={vi.fn()}
        onUnauthorized={vi.fn()}
        permissions={['CLINIC_UPDATE']}
        token="token"
      />,
    );

    await waitFor(() => {
      expect(screen.getByText('Setup overview')).toBeTruthy();
    });
    expect(screen.queryByRole('button', { name: /WhatsApp/ })).toBeNull();
    expect(screen.queryByRole('button', { name: /Staff access/ })).toBeNull();
    expect(screen.getByRole('option', { name: 'Clinic details' })).toBeTruthy();
    expect(request.mock.calls.map(([path]) => path)).toEqual([
      '/clinics/current',
    ]);
  });
});
