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

import * as apiClient from '../../lib/api-client';
import { SettingsStaff } from './settings-staff';

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('SettingsStaff password reset', () => {
  it('sets an Owner-issued temporary password for the selected member', async () => {
    const request = vi.spyOn(apiClient, 'apiRequest').mockResolvedValue({
      message:
        'Temporary password set. The staff member must change it at next sign-in.',
    });
    const onSaved = vi.fn();
    const membershipId = crypto.randomUUID();
    render(
      <SettingsStaff
        access={{ clinicId: crypto.randomUUID(), token: 'owner-token' }}
        clinicSlug="clinic12"
        doctors={[]}
        onSaved={onSaved}
        team={[
          {
            createdAt: new Date().toISOString(),
            doctorProfile: null,
            email: null,
            id: membershipId,
            loginId: 'reception@clinic12',
            mustChangePassword: false,
            name: 'Reception Staff',
            role: 'RECEPTIONIST',
            status: 'ACTIVE',
            userId: crypto.randomUUID(),
          },
        ]}
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: 'Reset password' }));
    const dialog = screen.getByRole('dialog');
    const temporaryPassword = dialog.querySelector('code')?.textContent;
    if (temporaryPassword === undefined) {
      throw new Error('Expected the generated temporary password.');
    }
    fireEvent.click(
      within(dialog).getByRole('button', { name: 'Reset password' }),
    );

    await waitFor(() => {
      expect(request).toHaveBeenCalledWith(
        `/team/${membershipId}/reset-password`,
        expect.anything(),
        expect.objectContaining({
          body: { temporaryPassword },
          method: 'POST',
        }),
      );
      expect(onSaved).toHaveBeenCalledOnce();
    });
  });

  it('creates a Doctor login against the selected unlinked profile', async () => {
    const doctorId = crypto.randomUUID();
    const userId = crypto.randomUUID();
    const request = vi.spyOn(apiClient, 'apiRequest').mockResolvedValue({
      createdAt: new Date().toISOString(),
      doctorProfile: { id: doctorId, isActive: true, name: 'Dr. Maya Shah' },
      email: null,
      id: crypto.randomUUID(),
      initialPasswordApplied: true,
      loginId: 'maya.shah@clinic12',
      mustChangePassword: true,
      name: 'Dr. Maya Shah',
      role: 'DOCTOR',
      status: 'ACTIVE',
      userId,
    });
    render(
      <SettingsStaff
        access={{ clinicId: crypto.randomUUID(), token: 'owner-token' }}
        clinicSlug="clinic12"
        doctors={[
          {
            bookingHorizonDays: null,
            bookingMode: 'TIME_SLOT',
            bookingReady: false,
            consultationFeeMinor: 0,
            createdAt: new Date().toISOString(),
            currency: 'USD',
            defaultSlotDurationMinutes: 30,
            id: doctorId,
            isActive: true,
            leadTimeMinutes: null,
            name: 'Dr. Maya Shah',
            scheduleMode: 'INHERIT_CLINIC',
            services: [],
            setupIssues: [],
            specialization: null,
            specializationCustom: null,
            specializationId: null,
            updatedAt: new Date().toISOString(),
            weeklyScheduleCount: 0,
          },
        ]}
        onSaved={vi.fn()}
        team={[]}
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: 'Add staff' }));
    const dialog = screen.getByRole('dialog');
    const accessSelect = within(dialog).getAllByRole('combobox').at(0);
    if (!(accessSelect instanceof HTMLSelectElement)) {
      throw new Error('Expected the access selector.');
    }
    fireEvent.change(accessSelect, {
      target: { value: 'DOCTOR' },
    });
    const doctorSelect = within(dialog).getAllByRole('combobox').at(1);
    if (!(doctorSelect instanceof HTMLSelectElement)) {
      throw new Error('Expected the Doctor profile selector.');
    }
    expect(doctorSelect.value).toBe(doctorId);
    const loginIdInput = within(dialog).getByRole('textbox');
    if (!(loginIdInput instanceof HTMLInputElement)) {
      throw new Error('Expected the Doctor login ID input.');
    }
    expect(loginIdInput.value).toBe('maya.shah@clinic12');
    const password = dialog.querySelector('code')?.textContent;
    if (password === undefined) throw new Error('Expected temporary password.');
    fireEvent.click(
      within(dialog).getByRole('button', { name: 'Add staff member' }),
    );

    await waitFor(() => {
      expect(request).toHaveBeenCalledWith(
        '/team',
        expect.anything(),
        expect.objectContaining({
          body: {
            doctorId,
            initialPassword: password,
            loginId: 'maya.shah@clinic12',
            role: 'DOCTOR',
          },
          method: 'POST',
        }),
      );
    });
  });
});
