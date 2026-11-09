// @vitest-environment jsdom

import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import type { Doctor, Service } from '@clinic/contracts';

import { DoctorDrawer } from './doctor-drawer';

vi.mock('./doctor-overview-panel', () => ({
  DoctorOverviewPanel: ({
    onDirtyChange,
  }: {
    onDirtyChange: (dirty: boolean) => void;
  }) => (
    <button
      type="button"
      onClick={() => {
        onDirtyChange(true);
      }}
    >
      Make overview dirty
    </button>
  ),
}));
vi.mock('./doctor-schedule-panel', () => ({
  DoctorSchedulePanel: () => <p>Working-hours panel</p>,
}));
vi.mock('./doctor-services-panel', () => ({
  DoctorServicesPanel: () => <p>Services panel</p>,
}));
vi.mock('./doctor-leave-panel', () => ({
  DoctorLeavePanel: () => <p>Date-exceptions panel</p>,
}));
vi.mock('./doctor-advanced-panel', () => ({
  DoctorAdvancedPanel: () => <p>Advanced panel</p>,
}));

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
  specialization: 'General Medicine',
  specializationCustom: null,
  specializationId: null,
  updatedAt: '2026-09-01T00:00:00.000Z',
  weeklyScheduleCount: 5,
};

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe('DoctorDrawer tabs and dirty-state safety', () => {
  it('does not mount schedule readers when profile access lacks schedule permission', () => {
    render(
      <DoctorDrawer
        access={{ clinicId: 'clinic-1', token: 'token' }}
        canManage
        canReadSchedule={false}
        canManageSchedule={false}
        clinicTimezone="Asia/Kolkata"
        doctor={doctor}
        initialTab="working-hours"
        onClose={vi.fn()}
        onDirtyChange={vi.fn()}
        onOpenServices={vi.fn()}
        onSaved={vi.fn()}
        onUnauthorized={vi.fn()}
        services={[]}
      />,
    );
    expect(
      screen.getByText(/permissions do not include reading doctor schedules/),
    ).toBeTruthy();
    expect(screen.queryByText('Working-hours panel')).toBeNull();
    fireEvent.click(screen.getByRole('tab', { name: 'Date exceptions' }));
    expect(screen.queryByText('Date-exceptions panel')).toBeNull();
  });
  it('provides five labelled tabs with roving keyboard focus and linked panels', () => {
    renderDrawer();
    const overview = screen.getByRole('tab', { name: 'Overview' });
    const hours = screen.getByRole('tab', { name: 'Working hours' });
    expect(screen.getAllByRole('tab')).toHaveLength(5);
    expect(overview.getAttribute('tabindex')).toBe('0');
    expect(hours.getAttribute('tabindex')).toBe('-1');
    expect(overview.getAttribute('aria-controls')).toBe(
      'doctor-panel-11111111-1111-4111-8111-111111111111-overview',
    );

    overview.focus();
    fireEvent.keyDown(overview, { key: 'ArrowRight' });
    expect(hours.getAttribute('aria-selected')).toBe('true');
    expect(document.activeElement).toBe(hours);
    expect(screen.getByRole('tabpanel').getAttribute('aria-labelledby')).toBe(
      hours.id,
    );

    fireEvent.keyDown(hours, { key: 'End' });
    expect(document.activeElement).toBe(
      screen.getByRole('tab', { name: 'Advanced' }),
    );
  });

  it('uses an accessible confirmation before discarding dirty changes', () => {
    const onClose = vi.fn();
    renderDrawer(onClose);
    fireEvent.click(
      screen.getByRole('button', { name: 'Make overview dirty' }),
    );
    fireEvent.click(screen.getByRole('button', { name: 'Close doctor' }));

    const dialog = screen.getByRole('dialog', {
      name: 'Discard unsaved changes?',
    });
    expect(dialog).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Discard changes' }));
    expect(onClose).toHaveBeenCalledOnce();
  });
});

function renderDrawer(onClose = vi.fn()) {
  return render(
    <DoctorDrawer
      access={{ clinicId: 'clinic-1', token: 'token' }}
      canManage
      clinicTimezone="Asia/Kolkata"
      doctor={doctor}
      initialTab="overview"
      onClose={onClose}
      onDirtyChange={vi.fn()}
      onOpenServices={vi.fn()}
      onSaved={vi.fn()}
      onUnauthorized={vi.fn()}
      services={[] as Service[]}
    />,
  );
}
