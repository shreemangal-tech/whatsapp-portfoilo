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
import { AppointmentsPage } from './appointments-page-v2';
import { ServicesWorkspace } from './services-workspace';
import { DoctorsWorkspace } from './doctors-workspace';
import { InboxWorkspace } from './inbox-workspace-v2';
import type { ConversationDetail } from '@clinic/contracts';

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});
describe('workspace permission boundaries', () => {
  it('does not mark unread conversations or expose writes to read-only inbox staff', async () => {
    const conversation: ConversationDetail = {
      id: 'conversation',
      clinicId: 'clinic',
      botState: 'IDLE',
      assignedUser: null,
      handoffRequestedAt: null,
      takenOverAt: null,
      takenOverBy: null,
      lastInboundAt: new Date().toISOString(),
      lastOutboundAt: null,
      lastMessageAt: null,
      lastMessage: null,
      mode: 'HUMAN',
      status: 'OPEN',
      unreadCount: 2,
      patient: {
        id: 'patient',
        name: 'Read only patient',
        whatsappE164: '+919000000000',
      },
      upcomingAppointment: null,
    };
    const request = vi
      .spyOn(apiClient, 'apiRequest')
      .mockImplementation((path) => {
        if (path === '/conversations/conversation')
          return Promise.resolve(conversation);
        if (path.startsWith('/conversations?'))
          return Promise.resolve([conversation]);
        return Promise.resolve([]);
      });
    vi.spyOn(apiClient, 'apiFetch').mockResolvedValue(
      new Response(null, { status: 200 }),
    );
    render(
      <InboxWorkspace
        canWrite={false}
        clinicId="clinic"
        clinicTimezone="Asia/Kolkata"
        initialConversationId="conversation"
        token="test"
        onUnauthorized={vi.fn()}
      />,
    );
    await screen.findByText('You have read-only access to this conversation.');
    expect(screen.queryByRole('button', { name: 'Send' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Return to bot' })).toBeNull();
    expect(screen.queryByRole('combobox')).toBeNull();
    expect(
      request.mock.calls.some(([, , options]) => options?.method === 'POST'),
    ).toBe(false);
  });
  it('loads appointments without requesting an excluded doctor catalog or offering booking', async () => {
    const request = vi.spyOn(apiClient, 'apiRequest').mockResolvedValue([]);
    render(
      <AppointmentsPage
        clinicId="clinic"
        clinicTimezone="Asia/Kolkata"
        token="test"
        onUnauthorized={vi.fn()}
        permissions={['APPOINTMENT_READ']}
        planFeatures={['appointments']}
      />,
    );
    await screen.findByText(/Doctor filters are unavailable/);
    expect(
      request.mock.calls.every(([path]) => path.startsWith('/appointments?')),
    ).toBe(true);
    const button = screen.getByRole('button', { name: 'Book appointment' });
    expect(button.hasAttribute('disabled')).toBe(true);
    fireEvent.click(button);
    expect(screen.queryByRole('dialog')).toBeNull();
  });
  it.each(['services', 'doctors'] as const)(
    'opens %s without a forbidden secondary catalog request',
    async (area) => {
      const request = vi.spyOn(apiClient, 'apiRequest').mockResolvedValue([]);
      const access = { clinicId: 'clinic', token: 'test' };
      render(
        area === 'services' ? (
          <ServicesWorkspace
            access={access}
            canManage={false}
            canReadDoctors={false}
            clinicCurrency="INR"
            onUnauthorized={vi.fn()}
          />
        ) : (
          <DoctorsWorkspace
            access={access}
            canManage={false}
            canReadServices={false}
            clinicTimezone="Asia/Kolkata"
            onUnauthorized={vi.fn()}
          />
        ),
      );
      await waitFor(() => {
        expect(request).toHaveBeenCalledTimes(1);
      });
      expect(request.mock.calls[0]?.[0]).toBe(`/${area}`);
      await waitFor(() => {
        expect(screen.queryByText(/could not be loaded/)).toBeNull();
      });
    },
  );

  it('hides gated service and schedule inputs while creating a doctor', async () => {
    const request = vi.spyOn(apiClient, 'apiRequest').mockResolvedValue([]);
    render(
      <DoctorsWorkspace
        access={{ clinicId: 'clinic', token: 'test' }}
        canManage
        canManageSchedule={false}
        canManageServices={false}
        canReadServices={false}
        clinicTimezone="Asia/Kolkata"
        onUnauthorized={vi.fn()}
      />,
    );

    const addButtons = await screen.findAllByRole('button', {
      name: 'Add doctor',
    });
    const addButton = addButtons[0];
    if (addButton === undefined) throw new Error('Add doctor button missing.');
    fireEvent.click(addButton);
    await screen.findByRole('heading', { name: 'Add doctor' });
    expect(screen.getByText('Doctor details')).toBeTruthy();
    expect(screen.queryByRole('heading', { name: 'Services' })).toBeNull();
    expect(screen.queryByText('Working hours')).toBeNull();
    expect(
      request.mock.calls.some(([path]) => path === '/clinics/current'),
    ).toBe(false);
  });
});
