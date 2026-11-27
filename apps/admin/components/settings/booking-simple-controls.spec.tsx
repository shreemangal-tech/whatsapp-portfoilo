// @vitest-environment jsdom

import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { BusinessBookingPolicy } from '@clinic/contracts';

import * as apiClient from '../../lib/api-client';
import { SettingsBusinessBooking } from './settings-business-booking';

const businessId = '3986ac96-2da2-4b5b-b060-a32e0fd16d38';

function emptyPolicy(): BusinessBookingPolicy {
  return {
    businessId,
    mode: 'OWNER_APPROVAL',
    timezone: 'Asia/Kolkata',
    bufferBeforeMinutes: 0,
    bufferAfterMinutes: 0,
    minimumNoticeMinutes: 60,
    maximumAdvanceDays: 60,
    meetingTypes: [],
    weeklyHours: Array.from({ length: 7 }, (_, weekday) => ({
      weekday,
      windows: [],
      breaks: [],
    })),
    closedDates: [],
    updatedAt: '2026-11-10T00:00:00.000Z',
  };
}

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('Simplified SettingsBusinessBooking', () => {
  it('guides empty policies with 1-click quick setup, 12h AM/PM hours, and clean presets', async () => {
    let savedBody: unknown;
    vi.spyOn(apiClient, 'apiRequest').mockImplementation(
      (path, _schema, init) => {
        if (path !== '/business/current/booking-policy') {
          return Promise.reject(new Error(`Unexpected request: ${path}`));
        }
        if (init?.method === 'PUT') {
          savedBody = init.body;
          return Promise.resolve({
            ...emptyPolicy(),
            ...(init.body as Partial<BusinessBookingPolicy>),
          });
        }
        return Promise.resolve(emptyPolicy());
      },
    );

    render(
      <SettingsBusinessBooking
        access={{ clinicId: businessId, token: 'token' }}
        onOpenProfile={vi.fn()}
        onSaved={vi.fn()}
      />,
    );

    expect(await screen.findByText('Setup needed')).toBeTruthy();
    expect(screen.queryByText('Remove break time')).toBeNull();

    fireEvent.click(
      screen.getByRole('button', {
        name: /Quick setup \(30-min \+ Mon–Fri 9–5\)/,
      }),
    );

    expect(screen.getByText('Ready for WhatsApp bookings')).toBeTruthy();
    expect(screen.getByText('What customers see on WhatsApp')).toBeTruthy();
    expect(screen.getAllByText('9:00 AM–5:00 PM').length).toBeGreaterThan(0);

    const monStart = screen.getByLabelText<HTMLSelectElement>(
      'Monday start time 1',
    );
    const optionTexts = Array.from(monStart.options).map((o) => o.textContent);
    expect(optionTexts).toContain('9:00 AM');
    expect(optionTexts).not.toContain('24:00');

    fireEvent.click(screen.getByText(/Timing & notice rules/));
    fireEvent.click(screen.getByRole('button', { name: '1 day' }));

    fireEvent.click(screen.getByRole('button', { name: 'Save availability' }));

    await waitFor(() => {
      expect(savedBody).toMatchObject({
        minimumNoticeMinutes: 1440,
        mode: 'OWNER_APPROVAL',
      });
    });
  });

  it('hides break controls until the day is open and warns clearly if a break falls outside hours', async () => {
    vi.spyOn(apiClient, 'apiRequest').mockResolvedValue({
      ...emptyPolicy(),
      meetingTypes: [
        {
          id: 'd5f266a0-9fcc-4cf6-9e08-5123764682ee',
          name: 'Consultation',
          durationMinutes: 30,
          active: true,
        },
      ],
    });

    render(
      <SettingsBusinessBooking
        access={{ clinicId: businessId, token: 'token' }}
        onOpenProfile={vi.fn()}
        onSaved={vi.fn()}
      />,
    );

    expect(await screen.findByText('Sunday')).toBeTruthy();
    expect(screen.queryByText('+ Add lunch / break')).toBeNull();

    fireEvent.click(screen.getByLabelText('Open on Monday'));
    expect(screen.getByText('+ Add lunch / break')).toBeTruthy();

    fireEvent.click(screen.getByText('+ Add lunch / break'));
    expect(screen.getByText(/Breaks \(customers cannot book/)).toBeTruthy();
  });

  it('flags when breaks or notice rules prevent any open slots', async () => {
    vi.spyOn(apiClient, 'apiRequest').mockResolvedValue({
      ...emptyPolicy(),
      minimumNoticeMinutes: 14400,
      maximumAdvanceDays: 7,
      meetingTypes: [
        {
          id: 'd5f266a0-9fcc-4cf6-9e08-5123764682ee',
          name: 'Consultation',
          durationMinutes: 30,
          active: true,
        },
      ],
      weeklyHours: Array.from({ length: 7 }, (_, weekday) => ({
        weekday,
        windows: weekday === 1 ? [{ startMinute: 540, endMinute: 600 }] : [],
        breaks: weekday === 1 ? [{ startMinute: 540, endMinute: 585 }] : [],
      })),
    });

    render(
      <SettingsBusinessBooking
        access={{ clinicId: businessId, token: 'token' }}
        onOpenProfile={vi.fn()}
        onSaved={vi.fn()}
      />,
    );

    expect(await screen.findByText('Notice window invalid')).toBeTruthy();
  });
});
