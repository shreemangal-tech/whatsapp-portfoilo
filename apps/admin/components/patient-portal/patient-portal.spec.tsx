// @vitest-environment jsdom

import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { PatientPortal } from './patient-portal';

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  window.history.replaceState(null, '', '/');
});

describe('PatientPortal', () => {
  it('removes the fragment, exchanges it once, and renders only the masked appointment', async () => {
    window.history.replaceState(null, '', '/a#p=raw-link-secret');
    const fetchMock = vi.fn().mockResolvedValue({
      json: () => {
        return Promise.resolve({
          appointment: {
            bookingMode: 'TIME_SLOT',
            bookingReference: 'BOOK-123',
            clinic: {
              address: '11 Privacy Avenue',
              latitude: null,
              longitude: null,
              name: 'Safe Clinic',
              phone: '+12065550100',
            },
            doctor: { name: 'Dr. Portal', specialization: null },
            localDate: '2026-09-10',
            patient: {
              displayName: 'Rahul S.',
              maskedWhatsapp: '••••••1234',
            },
            service: { currency: 'USD', feeMinor: 12500, name: 'Visit' },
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
          lastUpdatedAt: '2026-09-06T20:00:00.000Z',
        });
      },
      ok: true,
    });
    vi.stubGlobal('fetch', fetchMock);

    render(<PatientPortal />);

    expect(window.location.hash).toBe('');
    expect(await screen.findByText('Rahul S.')).toBeTruthy();
    expect(screen.getByText('••••••1234', { exact: false })).toBeTruthy();
    await waitFor(() => {
      expect(fetchMock).toHaveBeenCalledTimes(1);
    });
    expect(fetchMock.mock.calls[0]?.[1]).toMatchObject({
      body: JSON.stringify({ portalToken: 'raw-link-secret' }),
      credentials: 'include',
      method: 'POST',
    });
    expect(document.body.textContent).not.toContain('raw-link-secret');
  });

  it('polls token queues every 30 seconds and supports a manual refresh', async () => {
    window.history.replaceState(null, '', '/a#p=raw-link-secret');
    const response = {
      appointment: {
        bookingMode: 'TOKEN_QUEUE',
        bookingReference: 'QUEUE-12',
        clinic: {
          address: null,
          latitude: null,
          longitude: null,
          name: 'Queue Clinic',
          phone: null,
        },
        doctor: { name: 'Dr. Queue', specialization: null },
        localDate: '2026-09-10',
        patient: { displayName: 'R. S.', maskedWhatsapp: '••••••1234' },
        service: null,
        status: 'CONFIRMED',
        timeSlot: null,
        token: {
          currentTokenNumber: 7,
          patientsAhead: 4,
          queueStatus: 'OPEN',
          yourTokenNumber: 12,
        },
        tokenSession: { endLocalTime: '13:00', startLocalTime: '09:00' },
      },
      capabilities: {
        canCancel: true,
        canReschedule: true,
        requiresStepUp: true,
      },
      lastUpdatedAt: '2026-09-06T20:00:00.000Z',
    };
    const fetchMock = vi.fn().mockResolvedValue({
      json: () => Promise.resolve(response),
      ok: true,
    });
    const intervalSpy = vi.spyOn(window, 'setInterval');
    vi.stubGlobal('fetch', fetchMock);

    render(<PatientPortal />);

    expect(await screen.findByText('Refresh queue')).toBeTruthy();
    expect(intervalSpy).toHaveBeenCalledWith(expect.any(Function), 30_000);
    const intervalCallback = intervalSpy.mock.calls.find(
      ([, delay]) => delay === 30_000,
    )?.[0];
    if (typeof intervalCallback !== 'function') {
      throw new Error('Queue polling callback was not registered.');
    }
    Object.defineProperty(document, 'visibilityState', {
      configurable: true,
      value: 'hidden',
    });
    intervalCallback();
    await Promise.resolve();
    expect(fetchMock).toHaveBeenCalledTimes(1);
    Object.defineProperty(document, 'visibilityState', {
      configurable: true,
      value: 'visible',
    });
    intervalCallback();
    await waitFor(() => {
      expect(fetchMock).toHaveBeenCalledTimes(2);
    });
    fireEvent.click(screen.getByRole('button', { name: 'Refresh queue' }));
    await waitFor(() => {
      expect(fetchMock).toHaveBeenCalledTimes(3);
    });
    expect(fetchMock.mock.calls[2]?.[0]).toContain(
      '/api/v1/patient-portal/appointment',
    );
  });

  it('renders untrusted clinic, patient, and service names as text', async () => {
    window.history.replaceState(null, '', '/a#p=raw-link-secret');
    const malicious = '<img src=x onerror=alert(1)>';
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue({
        json: () =>
          Promise.resolve({
            appointment: {
              bookingMode: 'TIME_SLOT',
              bookingReference: 'SAFE-HTML',
              clinic: {
                address: null,
                latitude: null,
                longitude: null,
                name: malicious,
                phone: null,
              },
              doctor: { name: 'Dr. Text', specialization: null },
              localDate: '2026-09-10',
              patient: {
                displayName: '<script>alert(2)</script>',
                maskedWhatsapp: '••••••1234',
              },
              service: {
                currency: 'USD',
                feeMinor: 1000,
                name: '<b>Visit</b>',
              },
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
            lastUpdatedAt: '2026-09-06T20:00:00.000Z',
          }),
        ok: true,
      }),
    );

    render(<PatientPortal />);

    expect(await screen.findByText(malicious)).toBeTruthy();
    expect(screen.getByText('<script>alert(2)</script>')).toBeTruthy();
    expect(screen.getByText('<b>Visit</b>', { exact: false })).toBeTruthy();
    expect(document.querySelector('script')).toBeNull();
    expect(document.querySelector('img')).toBeNull();
    expect(document.querySelector('b')).toBeNull();
  });

  it('keeps the last queue values visible when refresh fails', async () => {
    window.history.replaceState(null, '', '/a#p=raw-link-secret');
    const response = {
      appointment: {
        bookingMode: 'TOKEN_QUEUE',
        bookingReference: 'QUEUE-12',
        clinic: {
          address: null,
          latitude: null,
          longitude: null,
          name: 'Queue Clinic',
          phone: null,
        },
        doctor: { name: 'Dr. Queue', specialization: null },
        localDate: '2026-09-10',
        patient: { displayName: 'R. S.', maskedWhatsapp: '••••••1234' },
        service: null,
        status: 'CONFIRMED',
        timeSlot: null,
        token: {
          currentTokenNumber: 7,
          patientsAhead: 4,
          queueStatus: 'OPEN',
          yourTokenNumber: 12,
        },
        tokenSession: { endLocalTime: '13:00', startLocalTime: '09:00' },
      },
      capabilities: {
        canCancel: true,
        canReschedule: true,
        requiresStepUp: true,
      },
      lastUpdatedAt: '2026-09-06T20:00:00.000Z',
    };
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce({
        json: () => Promise.resolve(response),
        ok: true,
      })
      .mockResolvedValueOnce({ json: () => Promise.resolve({}), ok: false });
    vi.stubGlobal('fetch', fetchMock);

    render(<PatientPortal />);
    expect(await screen.findByText('Refresh queue')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Refresh queue' }));

    expect(
      await screen.findByText(/last known values are still shown/i),
    ).toBeTruthy();
    expect(screen.getByText('12')).toBeTruthy();
    expect(screen.getByText('7')).toBeTruthy();
  });
});
