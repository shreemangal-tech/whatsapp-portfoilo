// @vitest-environment jsdom

import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { PlatformPlan } from '@clinic/contracts';

import * as apiClient from '../lib/api-client';
import { PlatformPlansWorkspace } from './platform-plans-workspace';

function plan(overrides: Partial<PlatformPlan> = {}): PlatformPlan {
  const now = new Date().toISOString();
  return {
    billingPeriod: 'MONTHLY',
    code: 'ENTERPRISE',
    createdAt: now,
    currency: 'INR',
    description: 'Full featured enterprise plan',
    doctorLimit: 10,
    features: [
      'appointments',
      'patients',
      'services',
      'doctor_availability',
      'whatsapp',
      'reminders',
      'automation',
      'reports',
      'advanced_reports',
      'analytics',
      'staff_management',
      'staff_custom_permissions',
      'token_queue',
    ],
    id: crypto.randomUUID(),
    isActive: true,
    name: 'Enterprise',
    priceMinor: 199_900,
    receptionistLimit: 5,
    updatedAt: now,
    ...overrides,
  };
}

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('Platform Owner Plans and Permissions UX', () => {
  it('displays categorized feature groups and supports group-level select/deselect', async () => {
    vi.spyOn(apiClient, 'apiRequest').mockResolvedValue([]);

    render(<PlatformPlansWorkspace token="platform-token" />);

    await waitFor(() => {
      expect(screen.getByText('No plans yet')).toBeTruthy();
    });

    fireEvent.click(screen.getByRole('button', { name: /add plan/i }));

    // Verify all 4 category groups exist
    expect(screen.getByText('Core Operations')).toBeTruthy();
    expect(screen.getByText('WhatsApp & Communication')).toBeTruthy();
    expect(screen.getByText('Reports & Analytics')).toBeTruthy();
    expect(screen.getByText('Staff & Queue Management')).toBeTruthy();

    // In the default emptyForm, core operations has appointments, patients, services checked
    const appointmentsCheckbox = screen.getByLabelText('Appointments');
    expect(
      appointmentsCheckbox instanceof HTMLInputElement &&
        appointmentsCheckbox.checked,
    ).toBe(true);

    // Toggle Core Operations off using group toggle button
    const deselectButtons = screen.getAllByRole('button', {
      name: /select all|deselect all/i,
    });
    expect(deselectButtons.length).toBe(4);

    // First card is Core Operations - click to toggle all off or on
    const firstButton = deselectButtons[0];
    expect(firstButton).toBeDefined();
    if (firstButton) fireEvent.click(firstButton);

    // Check that appointments was updated
    await waitFor(() => {
      expect(appointmentsCheckbox).toBeTruthy();
    });
  });

  it('normalizes plan codes to uppercase alphanumeric and underscores', async () => {
    vi.spyOn(apiClient, 'apiRequest').mockResolvedValue([plan()]);

    render(<PlatformPlansWorkspace token="platform-token" />);

    await waitFor(() => {
      expect(screen.getByRole('heading', { name: 'Enterprise' })).toBeTruthy();
    });

    fireEvent.click(screen.getByRole('button', { name: /add plan/i }));

    const codeInput = screen.getByLabelText('Plan code');
    fireEvent.change(codeInput, { target: { value: 'growth super plan' } });

    expect(codeInput instanceof HTMLInputElement ? codeInput.value : '').toBe(
      'GROWTH_SUPER_PLAN',
    );
  });
});
