// @vitest-environment jsdom

import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';

import type { PatientPortalAppointment } from '@clinic/contracts';

import { PortalActions } from './portal-actions';

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

it('requires WhatsApp step-up before it prepares and commits cancellation', async () => {
  const portal: PatientPortalAppointment = {
    appointment: {
      bookingMode: 'TIME_SLOT',
      bookingReference: 'APT-PORTAL',
      clinic: {
        address: null,
        latitude: null,
        longitude: null,
        name: 'Clinic',
        phone: null,
      },
      doctor: { name: 'Doctor', specialization: null },
      localDate: '2026-09-10',
      patient: { displayName: 'Patient', maskedWhatsapp: '••••••1234' },
      service: null,
      status: 'CONFIRMED',
      timeSlot: { endLocalTime: '10:30', startLocalTime: '10:00' },
      token: null,
      tokenSession: null,
    },
    capabilities: {
      canCancel: true,
      canReschedule: true,
      requiresStepUp: true,
    },
    lastUpdatedAt: '2026-09-07T00:00:00.000Z',
  };
  const jsonResponse = (body: unknown) =>
    Promise.resolve({ json: () => Promise.resolve(body), ok: true });
  const fetchMock = vi
    .fn()
    .mockImplementationOnce(() =>
      jsonResponse({
        csrfToken: 'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA',
        expiresAt: '2026-09-07T00:30:00.000Z',
      }),
    )
    .mockImplementationOnce(() =>
      jsonResponse({
        challengeId: '11111111-1111-4111-8111-111111111111',
        expiresAt: '2026-09-07T00:05:00.000Z',
        maskedDestination: '••••••1234',
      }),
    )
    .mockImplementationOnce(() =>
      jsonResponse({
        stepUpExpiresAt: '2026-09-07T00:10:00.000Z',
        verified: true,
      }),
    )
    .mockImplementationOnce(() =>
      jsonResponse({
        action: 'CANCEL',
        expiresAt: '2026-09-07T00:05:00.000Z',
        intentId: '22222222-2222-4222-8222-222222222222',
      }),
    )
    .mockImplementationOnce(() =>
      jsonResponse({ action: 'CANCEL', status: 'CANCELLED' }),
    )
    .mockImplementationOnce(() =>
      jsonResponse({
        ...portal,
        appointment: { ...portal.appointment, status: 'CANCELLED' },
        capabilities: {
          canCancel: false,
          canReschedule: false,
          requiresStepUp: false,
        },
      }),
    );
  vi.stubGlobal('fetch', fetchMock);
  const onChanged = vi.fn();

  render(
    <PortalActions
      endpoint="https://api.test/patient-portal"
      portal={portal}
      onChanged={onChanged}
    />,
  );
  fireEvent.click(screen.getByRole('button', { name: 'Cancel appointment' }));
  expect(await screen.findByText('Verify it’s you')).toBeTruthy();
  expect(fetchMock).toHaveBeenCalledTimes(2);

  fireEvent.change(screen.getByLabelText('Verification code'), {
    target: { value: '012345' },
  });
  fireEvent.click(screen.getByRole('button', { name: 'Verify' }));
  expect(await screen.findByText('Cancel this appointment?')).toBeTruthy();
  expect(fetchMock).toHaveBeenCalledTimes(3);

  fireEvent.click(screen.getByRole('button', { name: 'Yes, cancel' }));
  await waitFor(() => {
    expect(onChanged).toHaveBeenCalledTimes(1);
  });
  expect(fetchMock).toHaveBeenCalledTimes(6);
  expect(String(fetchMock.mock.calls[3]?.[0])).toContain(
    '/actions/cancel/prepare',
  );
  expect(String(fetchMock.mock.calls[4]?.[0])).toContain(
    '/actions/cancel/commit',
  );
  const commitOptions = fetchMock.mock.calls[4]?.[1] as RequestInit | undefined;
  const commitHeaders = commitOptions?.headers as
    Record<string, string> | undefined;
  expect(commitHeaders?.['Idempotency-Key']).toMatch(
    /^[0-9a-f]{8}-[0-9a-f-]{27}$/i,
  );
});
