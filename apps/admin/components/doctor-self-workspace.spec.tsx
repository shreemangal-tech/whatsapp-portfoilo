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
import { DoctorSelfWorkspace } from './doctor-self-workspace';

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const availabilityPlan = ['doctor_availability'] as const;
const fullDoctorPlan = [
  'appointments',
  'token_queue',
  'doctor_availability',
] as const;

describe('DoctorSelfWorkspace', () => {
  it('shows only Doctor areas purchased by the clinic plan', async () => {
    const doctorId = crypto.randomUUID();
    vi.spyOn(apiClient, 'apiRequest').mockImplementation((path) => {
      if (path === '/doctor/me') {
        return Promise.resolve({
          bookingHorizonDays: null,
          bookingMode: 'TIME_SLOT',
          bookingReady: true,
          consultationFeeMinor: 5_000,
          createdAt: new Date().toISOString(),
          currency: 'USD',
          defaultSlotDurationMinutes: 30,
          id: doctorId,
          isActive: true,
          leadTimeMinutes: null,
          name: 'Dr. Availability Only',
          scheduleMode: 'CUSTOM',
          services: [],
          setupIssues: [],
          specialization: null,
          specializationCustom: null,
          specializationId: null,
          updatedAt: new Date().toISOString(),
          weeklyScheduleCount: 1,
        });
      }
      if (path === '/doctor/me/schedule') {
        return Promise.resolve({
          breaks: [],
          clinicOpeningHours: [],
          doctorId,
          exceptions: [],
          scheduleMode: 'CUSTOM',
          timezone: 'UTC',
          weeklySchedules: [],
        });
      }
      return Promise.resolve([]);
    });

    render(
      <DoctorSelfWorkspace
        clinicId={crypto.randomUUID()}
        clinicTimezone="UTC"
        onUnauthorized={vi.fn()}
        planFeatures={availabilityPlan}
        token="doctor-token"
      />,
    );

    await screen.findByRole('heading', {
      name: 'Welcome, Dr. Availability Only',
    });
    expect(
      screen.getByRole('button', { name: 'My Availability' }),
    ).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'My Day' })).toBeNull();
    expect(
      screen.queryByRole('button', { name: 'My Appointments' }),
    ).toBeNull();
    expect(screen.queryByRole('button', { name: 'My Queue' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'My Patients' })).toBeNull();
    expect(
      vi
        .mocked(apiClient.apiRequest)
        .mock.calls.some(([path]) => path === '/doctor/me/appointments'),
    ).toBe(false);
  });

  it('renders only the server-scoped Doctor profile and appointments', async () => {
    const doctorId = crypto.randomUUID();
    const appointmentId = crypto.randomUUID();
    vi.spyOn(apiClient, 'apiRequest').mockImplementation((path) => {
      if (path === '/doctor/me') {
        return Promise.resolve({
          bookingHorizonDays: null,
          bookingMode: 'TIME_SLOT',
          bookingReady: true,
          consultationFeeMinor: 5_000,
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
          specialization: 'Cardiology',
          specializationCustom: null,
          specializationId: null,
          updatedAt: new Date().toISOString(),
          weeklyScheduleCount: 1,
        });
      }
      if (path === '/doctor/me/schedule') {
        return Promise.resolve({
          breaks: [],
          clinicOpeningHours: [],
          doctorId,
          exceptions: [],
          scheduleMode: 'CUSTOM',
          timezone: 'UTC',
          weeklySchedules: [],
        });
      }
      return Promise.resolve([
        {
          bookingMode: 'TIME_SLOT',
          bookingReference: 'BOOK-1',
          cancellationReason: null,
          cancelledAt: null,
          createdAt: new Date().toISOString(),
          createdByUserId: null,
          currency: 'USD',
          doctor: { id: doctorId, name: 'Dr. Maya Shah' },
          endAt: '2026-09-14T10:30:00.000Z',
          events: [],
          feeMinor: 5_000,
          id: appointmentId,
          patient: {
            id: crypto.randomUUID(),
            name: 'Assigned Patient',
            whatsappE164: '+15555550123',
          },
          service: null,
          source: 'ADMIN',
          startAt: '2026-09-14T10:00:00.000Z',
          status: 'CONFIRMED',
          timezone: 'UTC',
          tokenQueue: null,
          updatedAt: new Date().toISOString(),
        },
      ]);
    });

    render(
      <DoctorSelfWorkspace
        clinicId={crypto.randomUUID()}
        clinicTimezone="UTC"
        onUnauthorized={vi.fn()}
        planFeatures={fullDoctorPlan}
        token="doctor-token"
      />,
    );

    await waitFor(() => {
      expect(
        screen.getByRole('heading', { name: 'Welcome, Dr. Maya Shah' }),
      ).toBeTruthy();
    });
    expect(screen.getByRole('button', { name: 'My Day' })).toBeTruthy();
    expect(
      screen.getByRole('button', { name: 'My Appointments' }),
    ).toBeTruthy();
    expect(screen.getByRole('button', { name: 'My Queue' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'My Patients' })).toBeTruthy();
    expect(
      screen.getByRole('button', { name: 'My Availability' }),
    ).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: 'My Appointments' }));
    await waitFor(() => {
      expect(screen.getAllByText('Assigned Patient').length).toBeGreaterThan(0);
    });
    const completeButton = screen.getAllByRole('button', {
      name: 'Complete',
    })[0];
    if (completeButton === undefined)
      throw new Error('Complete action missing.');
    fireEvent.click(completeButton);
    await waitFor(() => {
      const transitionCall = vi
        .mocked(apiClient.apiRequest)
        .mock.calls.find(([path]) =>
          path.endsWith(`/appointments/${appointmentId}/transition`),
        );
      expect(transitionCall?.[2]).toMatchObject({
        body: { status: 'COMPLETED' },
        method: 'POST',
      });
    });
    await waitFor(() => {
      expect(
        vi
          .mocked(apiClient.apiRequest)
          .mock.calls.filter(([path]) => path === '/doctor/me/appointments'),
      ).toHaveLength(2);
      expect(screen.getAllByText('Assigned Patient').length).toBeGreaterThan(0);
    });
    fireEvent.click(screen.getByRole('button', { name: 'My Patients' }));
    expect(screen.getAllByText('+15555550123').length).toBeGreaterThan(0);
    fireEvent.click(screen.getByRole('button', { name: 'My Availability' }));
    await waitFor(() => {
      expect(
        vi
          .mocked(apiClient.apiRequest)
          .mock.calls.filter(([path]) => path === '/doctor/me/schedule'),
      ).toHaveLength(2);
    });
    expect(
      vi
        .mocked(apiClient.apiRequest)
        .mock.calls.some(([path]) => path.startsWith('/doctors/')),
    ).toBe(false);
    const appointmentCall = vi
      .mocked(apiClient.apiRequest)
      .mock.calls.find(([path]) => path === '/doctor/me/appointments');
    expect(appointmentCall).toBeDefined();
    expect(Object.hasOwn(appointmentCall?.[2] ?? {}, 'doctorId')).toBe(false);
  });

  it('uses Doctor-scoped queue routes without sending a Doctor ID', async () => {
    const doctorId = crypto.randomUUID();
    vi.spyOn(apiClient, 'apiRequest').mockImplementation((path) => {
      if (path === '/doctor/me') {
        return Promise.resolve({
          bookingHorizonDays: null,
          bookingMode: 'TOKEN_QUEUE',
          bookingReady: true,
          consultationFeeMinor: 5_000,
          createdAt: new Date().toISOString(),
          currency: 'USD',
          defaultSlotDurationMinutes: 30,
          id: doctorId,
          isActive: true,
          leadTimeMinutes: null,
          name: 'Dr. Queue Owner',
          scheduleMode: 'CUSTOM',
          services: [],
          setupIssues: [],
          specialization: null,
          specializationCustom: null,
          specializationId: null,
          updatedAt: new Date().toISOString(),
          weeklyScheduleCount: 1,
        });
      }
      return Promise.resolve([]);
    });

    render(
      <DoctorSelfWorkspace
        clinicId={crypto.randomUUID()}
        clinicTimezone="UTC"
        onUnauthorized={vi.fn()}
        planFeatures={fullDoctorPlan}
        token="doctor-token"
      />,
    );
    await screen.findByRole('heading', {
      name: 'Welcome, Dr. Queue Owner',
    });
    fireEvent.click(screen.getByRole('button', { name: 'My Queue' }));

    await waitFor(() => {
      const queueCall = vi
        .mocked(apiClient.apiRequest)
        .mock.calls.find(([path]) => path.startsWith('/doctor/me/queue?'));
      expect(queueCall).toBeDefined();
      expect(String(queueCall?.[0])).toContain('localDate=');
      expect(String(queueCall?.[0])).not.toContain('doctorId=');
    });
  });

  it('fails closed when plan features are omitted', async () => {
    const request = vi.spyOn(apiClient, 'apiRequest');
    render(
      <DoctorSelfWorkspace
        clinicId={crypto.randomUUID()}
        clinicTimezone="UTC"
        onUnauthorized={vi.fn()}
        token="doctor-token"
      />,
    );

    await screen.findByText(
      'Your clinic plan does not include the Doctor workspace.',
    );
    expect(request).not.toHaveBeenCalled();
  });
});
