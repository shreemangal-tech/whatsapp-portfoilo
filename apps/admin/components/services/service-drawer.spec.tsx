// @vitest-environment jsdom

import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import type { Doctor, Service } from '@clinic/contracts';

import { ServiceDrawer } from './service-drawer';

const doctor: Doctor = {
  bookingHorizonDays: null,
  bookingMode: 'TIME_SLOT',
  bookingReady: true,
  consultationFeeMinor: 75000,
  createdAt: '2026-09-01T00:00:00.000Z',
  currency: 'INR',
  defaultSlotDurationMinutes: 30,
  id: '11111111-1111-4111-8111-111111111111',
  isActive: true,
  leadTimeMinutes: null,
  name: 'Dr. Mira Shah',
  scheduleMode: 'CUSTOM',
  services: [],
  setupIssues: [],
  specialization: null,
  specializationCustom: null,
  specializationId: null,
  updatedAt: '2026-09-01T00:00:00.000Z',
  weeklyScheduleCount: 5,
};

const service: Service = {
  bookingReady: true,
  createdAt: '2026-09-01T00:00:00.000Z',
  currency: 'INR',
  description: 'A focused consultation.',
  doctors: [
    {
      durationOverrideMinutes: null,
      feeOverrideMinor: null,
      id: doctor.id,
      isActive: true,
      name: doctor.name,
      specialization: null,
    },
  ],
  durationMinutes: 30,
  feeMinor: 75000,
  id: '22222222-2222-4222-8222-222222222222',
  isActive: true,
  name: 'General consultation',
  updatedAt: '2026-09-01T00:00:00.000Z',
};

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('ServiceDrawer', () => {
  it('links tabs and panels and supports Arrow/Home/End navigation', () => {
    renderDrawer();
    const details = screen.getByRole('tab', { name: 'Details' });
    const doctors = screen.getByRole('tab', { name: /Doctors/ });
    expect(details.getAttribute('tabindex')).toBe('0');
    expect(doctors.getAttribute('tabindex')).toBe('-1');

    details.focus();
    fireEvent.keyDown(details, { key: 'ArrowRight' });
    expect(doctors.getAttribute('aria-selected')).toBe('true');
    expect(document.activeElement).toBe(doctors);
    expect(screen.getByRole('tabpanel').getAttribute('aria-labelledby')).toBe(
      doctors.id,
    );

    fireEvent.keyDown(doctors, { key: 'Home' });
    expect(document.activeElement).toBe(details);
  });

  it('guards a dirty details form before switching tabs', () => {
    renderDrawer();
    fireEvent.change(screen.getByLabelText('Service name'), {
      target: { value: 'Longer consultation' },
    });
    fireEvent.click(screen.getByRole('tab', { name: /Doctors/ }));
    expect(
      screen.getByRole('dialog', { name: 'Discard unsaved changes?' }),
    ).toBeTruthy();
    expect(
      screen
        .getByRole('tab', { name: 'Details' })
        .getAttribute('aria-selected'),
    ).toBe('true');
  });

  it('keeps read-only viewers from changing service data or eligibility', () => {
    renderDrawer(false);
    expect(screen.getByLabelText('Service name')).toHaveProperty(
      'disabled',
      true,
    );
    expect(screen.queryByRole('button', { name: 'Save changes' })).toBeNull();
    expect(
      screen.queryByRole('button', { name: 'Deactivate service' }),
    ).toBeNull();

    fireEvent.click(screen.getByRole('tab', { name: /Doctors/ }));
    expect(screen.getByRole('checkbox')).toHaveProperty('disabled', true);
  });
});

function renderDrawer(canManage = true) {
  return render(
    <ServiceDrawer
      access={{ clinicId: 'clinic-1', token: 'token' }}
      canManage={canManage}
      doctors={[doctor]}
      onClose={vi.fn()}
      onDirtyChange={vi.fn()}
      onUnauthorized={vi.fn()}
      onUpdated={vi.fn()}
      service={service}
    />,
  );
}
