// @vitest-environment jsdom

import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import * as apiClient from '../../lib/api-client';
import { SettingsPermissions } from './settings-permissions';

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('SettingsPermissions', () => {
  it('loads and saves clinic-wide grants without changing a Doctor role', async () => {
    const membershipId = crypto.randomUUID();
    const request = vi
      .spyOn(apiClient, 'apiRequest')
      .mockResolvedValueOnce({
        defaultPermissions: [],
        effectivePermissions: ['APPOINTMENT_READ'],
        membershipId,
        overrides: [{ allowed: true, permission: 'APPOINTMENT_READ' }],
        role: 'DOCTOR',
      })
      .mockResolvedValueOnce({
        defaultPermissions: [],
        effectivePermissions: ['APPOINTMENT_READ', 'PATIENT_READ'],
        membershipId,
        overrides: [
          { allowed: true, permission: 'APPOINTMENT_READ' },
          { allowed: true, permission: 'PATIENT_READ' },
        ],
        role: 'DOCTOR',
      });

    render(
      <SettingsPermissions
        access={{ clinicId: crypto.randomUUID(), token: 'owner-token' }}
        team={[
          {
            createdAt: new Date().toISOString(),
            doctorProfile: {
              id: crypto.randomUUID(),
              isActive: true,
              name: 'Dr. Permission',
            },
            email: null,
            id: membershipId,
            loginId: 'doctor@clinic12',
            mustChangePassword: false,
            name: 'Dr. Permission',
            role: 'DOCTOR',
            status: 'ACTIVE',
            userId: crypto.randomUUID(),
          },
        ]}
      />,
    );

    await screen.findByText('Doctor own-scope stays protected');
    const patientLabel = screen.getByText('View patients').closest('label');
    const patientCheckbox = patientLabel?.querySelector('input');
    if (!(patientCheckbox instanceof HTMLInputElement)) {
      throw new Error('Expected the patient permission checkbox.');
    }
    fireEvent.click(patientCheckbox);
    fireEvent.click(screen.getByRole('button', { name: 'Save permissions' }));

    await waitFor(() => {
      expect(request).toHaveBeenLastCalledWith(
        `/team/${membershipId}/permissions`,
        expect.anything(),
        expect.objectContaining({
          body: { permissions: ['APPOINTMENT_READ', 'PATIENT_READ'] },
          method: 'PUT',
        }),
      );
    });
    expect(screen.getByText('Dr. Permission · Doctor')).toBeTruthy();
  });
});
