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
    code: 'STARTER',
    createdAt: now,
    currency: 'INR',
    description: 'Starter plan',
    doctorLimit: 2,
    features: ['appointments', 'patients', 'services', 'doctor_availability'],
    id: crypto.randomUUID(),
    isActive: true,
    name: 'Starter',
    priceMinor: 49_900,
    receptionistLimit: 1,
    updatedAt: now,
    ...overrides,
  };
}

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('PlatformPlansWorkspace', () => {
  it('repairs an incomplete plan through an explicitly reviewed new version', async () => {
    const existing = plan({
      features: ['appointments', 'patients', 'services'],
    });
    const request = vi
      .spyOn(apiClient, 'apiRequest')
      .mockResolvedValue([existing]);
    render(<PlatformPlansWorkspace token="platform-token" />);
    await screen.findByText(/This plan is missing supporting features/);
    fireEvent.click(screen.getByRole('button', { name: 'Create new version' }));
    expect(screen.getByLabelText<HTMLInputElement>('Plan code').value).toBe('');
    expect(
      screen.getByLabelText<HTMLInputElement>('Doctor availability').checked,
    ).toBe(true);
    expect(
      screen.getByLabelText<HTMLInputElement>(
        'I reviewed the exact modules this plan enables and excludes.',
      ).checked,
    ).toBe(false);
    expect(
      request.mock.calls.every(
        ([, , options]) => options?.method === undefined,
      ),
    ).toBe(true);
  });
  it('loads active and archived plans and reports unsaved form changes', async () => {
    const active = plan();
    const archived = plan({
      code: 'LEGACY',
      id: crypto.randomUUID(),
      isActive: false,
      name: 'Legacy',
    });
    vi.spyOn(apiClient, 'apiRequest').mockResolvedValue([active, archived]);
    const onDirtyChange = vi.fn();

    render(
      <PlatformPlansWorkspace
        onDirtyChange={onDirtyChange}
        token="platform-token"
      />,
    );

    await waitFor(() => {
      expect(screen.getByRole('heading', { name: 'Starter' })).toBeTruthy();
      expect(screen.getByText('LEGACY · Archived')).toBeTruthy();
    });
    expect(screen.getByText('₹499.00')).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: /add plan/i }));
    expect(screen.getByLabelText('Plan currency')).toBeTruthy();
    fireEvent.change(screen.getByLabelText('Plan name'), {
      target: { value: 'Growth' },
    });
    await waitFor(() => {
      expect(onDirtyChange).toHaveBeenLastCalledWith(true);
    });

    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    await waitFor(() => {
      expect(onDirtyChange).toHaveBeenLastCalledWith(false);
    });
  });

  it('creates plans with normalized codes and commercial settings', async () => {
    const created = plan({ code: 'GROWTH', name: 'Growth' });
    const request = vi.spyOn(apiClient, 'apiRequest');
    request.mockImplementation((requestPath, _schema, options) => {
      if (requestPath === '/platform/plans' && options?.method === 'POST') {
        return Promise.resolve(created);
      }
      if (requestPath === '/platform/plans') return Promise.resolve([]);
      return Promise.reject(new Error(`Unexpected request: ${requestPath}`));
    });

    render(<PlatformPlansWorkspace token="platform-token" />);
    await waitFor(() => {
      expect(screen.getByText('No plans yet')).toBeTruthy();
    });

    fireEvent.click(screen.getByRole('button', { name: /add plan/i }));
    fireEvent.change(screen.getByLabelText('Plan name'), {
      target: { value: 'Growth' },
    });
    fireEvent.change(screen.getByLabelText('Plan code'), {
      target: { value: 'growth' },
    });
    fireEvent.change(screen.getByLabelText('Price (minor units)'), {
      target: { value: '99900' },
    });
    fireEvent.change(screen.getByLabelText('Doctor limit'), {
      target: { value: '5' },
    });
    fireEvent.change(screen.getByLabelText('Receptionist limit'), {
      target: { value: '3' },
    });
    fireEvent.click(
      screen.getByLabelText(
        'I reviewed the exact modules this plan enables and excludes.',
      ),
    );
    fireEvent.click(screen.getByRole('button', { name: 'Create plan' }));

    await waitFor(() => {
      const createCall = request.mock.calls.find(
        ([requestPath, , options]) =>
          requestPath === '/platform/plans' && options?.method === 'POST',
      );
      expect(createCall?.[2]?.body).toMatchObject({
        code: 'GROWTH',
        currency: 'INR',
        doctorLimit: 5,
        name: 'Growth',
        priceMinor: 99_900,
        receptionistLimit: 3,
      });
    });
  });

  it('edits an existing plan through the platform plan API', async () => {
    const existing = plan();
    const updated = plan({ ...existing, name: 'Starter Plus' });
    const request = vi.spyOn(apiClient, 'apiRequest');
    request.mockImplementation((requestPath, _schema, options) => {
      if (
        requestPath === `/platform/plans/${existing.id}` &&
        options?.method === 'PATCH'
      ) {
        return Promise.resolve(updated);
      }
      if (requestPath === '/platform/plans') return Promise.resolve([existing]);
      return Promise.reject(new Error(`Unexpected request: ${requestPath}`));
    });

    render(<PlatformPlansWorkspace token="platform-token" />);
    await waitFor(() => {
      expect(screen.getByRole('heading', { name: 'Starter' })).toBeTruthy();
    });

    fireEvent.click(screen.getByRole('button', { name: /edit/i }));
    fireEvent.change(screen.getByLabelText('Plan name'), {
      target: { value: 'Starter Plus' },
    });
    fireEvent.click(
      screen.getByLabelText(
        'I reviewed the exact modules this plan enables and excludes.',
      ),
    );
    fireEvent.click(screen.getByRole('button', { name: 'Save plan' }));

    await waitFor(() => {
      const updateCall = request.mock.calls.find(
        ([requestPath, , options]) =>
          requestPath === `/platform/plans/${existing.id}` &&
          options?.method === 'PATCH',
      );
      expect(updateCall?.[2]?.body).toMatchObject({ name: 'Starter Plus' });
    });
  });

  it('archives an active plan only after confirmation', async () => {
    const active = plan();
    const archived = { ...active, isActive: false };
    const request = vi.spyOn(apiClient, 'apiRequest');
    request.mockImplementation((requestPath, _schema, options) => {
      if (
        requestPath === `/platform/plans/${active.id}/archive` &&
        options?.method === 'POST'
      ) {
        return Promise.resolve(archived);
      }
      if (requestPath === '/platform/plans') return Promise.resolve([active]);
      return Promise.reject(new Error(`Unexpected request: ${requestPath}`));
    });

    render(<PlatformPlansWorkspace token="platform-token" />);
    await waitFor(() => {
      expect(screen.getByRole('heading', { name: 'Starter' })).toBeTruthy();
    });

    fireEvent.click(screen.getByRole('button', { name: 'Archive' }));
    expect(
      screen.getByRole('heading', { name: 'Archive this plan?' }),
    ).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Archive plan' }));

    await waitFor(() => {
      expect(request).toHaveBeenCalledWith(
        `/platform/plans/${active.id}/archive`,
        expect.anything(),
        expect.objectContaining({ method: 'POST', token: 'platform-token' }),
      );
    });
  });

  it('does not offer in-place editing for an archived plan snapshot', async () => {
    vi.spyOn(apiClient, 'apiRequest').mockResolvedValue([
      plan({ isActive: false }),
    ]);

    render(<PlatformPlansWorkspace token="platform-token" />);
    await screen.findByText('Archived plans are immutable snapshots.');
    expect(screen.queryByRole('button', { name: /edit/i })).toBeNull();
  });
});
