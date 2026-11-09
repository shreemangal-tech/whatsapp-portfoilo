// @vitest-environment jsdom

import {
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import type { PatientDetail, PatientSummary } from '@clinic/contracts';

import { PatientsWorkspace } from './patients-workspace';
import * as apiClient from '../lib/api-client';

const mockPatient: PatientSummary = {
  appointmentCount: 3,
  email: 'rajesh@example.com',
  firstSeenAt: '2026-08-01T10:00:00.000Z',
  id: '11111111-1111-4111-8111-111111111111',
  lastAppointmentAt: '2026-08-10T09:00:00.000Z',
  lastDoctor: { id: 'd1', name: 'Dr. Anita Desai' },
  lastSeenAt: '2026-08-10T09:00:00.000Z',
  name: 'Rajesh Sharma',
  nextAppointmentAt: '2026-08-20T10:30:00.000Z',
  status: 'ACTIVE',
  whatsappE164: '+919876543210',
};

const mockPatientDetail: PatientDetail = {
  ...mockPatient,
  conversationId: '22222222-2222-4222-8222-222222222222',
  doctorsSeen: [{ id: 'd1', name: 'Dr. Anita Desai' }],
  previousAppointments: [],
  servicesUsed: [{ id: 's1', name: 'General Consultation' }],
  upcomingAppointments: [],
};

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('Patients accessibility & table semantics', () => {
  it('renders patient table rows with accessible button controls rather than tr tabindex', async () => {
    vi.spyOn(apiClient, 'apiRequest').mockImplementation((path) => {
      if (path === '/patients') return Promise.resolve([mockPatient]);
      return Promise.reject(new Error(`Unexpected path: ${path}`));
    });

    render(
      <PatientsWorkspace
        clinicId="clinic-1"
        clinicTimezone="Asia/Kolkata"
        onOpenConversation={vi.fn()}
        onUnauthorized={vi.fn()}
        token="test-token"
      />,
    );

    const rowButton = await screen.findByRole('button', {
      name: 'Open Rajesh Sharma details',
    });
    expect(rowButton).toBeTruthy();
    expect(rowButton.tagName).toBe('BUTTON');
    expect(rowButton.getAttribute('type')).toBe('button');

    // Table elements remain semantic
    const table = screen.getByRole('table');
    expect(table).toBeTruthy();
    expect(screen.getAllByRole('columnheader').length).toBe(6);
  });

  it('opens Add Patient drawer within an accessible ModalSurface with field validation', async () => {
    vi.spyOn(apiClient, 'apiRequest').mockResolvedValue([mockPatient]);

    render(
      <PatientsWorkspace
        clinicId="clinic-1"
        clinicTimezone="Asia/Kolkata"
        onOpenConversation={vi.fn()}
        onUnauthorized={vi.fn()}
        token="test-token"
      />,
    );

    const addButton = await screen.findByRole('button', {
      name: /add patient/i,
    });
    fireEvent.click(addButton);

    const dialog = screen.getByRole('dialog');
    expect(dialog).toBeTruthy();
    expect(dialog.getAttribute('aria-modal')).toBe('true');
    expect(dialog.getAttribute('aria-labelledby')).toBe('add-patient-title');

    // Submit empty to trigger field-level validation
    const nameInput = screen.getByLabelText('Name');
    fireEvent.change(nameInput, { target: { value: '   ' } });
    const form = dialog.querySelector<HTMLFormElement>('form');
    expect(form).toBeTruthy();
    if (form) fireEvent.submit(form);

    const nameError = await screen.findByText('Enter the patient name.');
    expect(nameError).toBeTruthy();
    expect(nameInput.getAttribute('aria-invalid')).toBe('true');
    expect(nameInput.getAttribute('aria-describedby')).toContain(
      'patient-name-error',
    );
  });

  it('opens Patient Details drawer within an accessible ModalSurface dialog', async () => {
    vi.spyOn(apiClient, 'apiRequest').mockImplementation((path) => {
      if (path === '/patients') return Promise.resolve([mockPatient]);
      if (path === `/patients/${mockPatient.id}`)
        return Promise.resolve(mockPatientDetail);
      return Promise.reject(new Error(`Unexpected path: ${path}`));
    });

    render(
      <PatientsWorkspace
        clinicId="clinic-1"
        clinicTimezone="Asia/Kolkata"
        onOpenConversation={vi.fn()}
        onUnauthorized={vi.fn()}
        token="test-token"
      />,
    );

    const rowButton = await screen.findByRole('button', {
      name: 'Open Rajesh Sharma details',
    });
    fireEvent.click(rowButton);

    const dialog = await screen.findByRole('dialog');
    expect(dialog).toBeTruthy();
    expect(dialog.getAttribute('aria-modal')).toBe('true');
    expect(dialog.getAttribute('aria-labelledby')).toBe(
      'patient-details-title',
    );
  });

  it('provides a phone-card action and opens the linked Inbox conversation', async () => {
    const onOpenConversation = vi.fn();
    vi.spyOn(apiClient, 'apiRequest').mockImplementation((path) => {
      if (path === '/patients') return Promise.resolve([mockPatient]);
      if (path === `/patients/${mockPatient.id}`)
        return Promise.resolve(mockPatientDetail);
      return Promise.reject(new Error(`Unexpected path: ${path}`));
    });

    render(
      <PatientsWorkspace
        clinicId="clinic-1"
        clinicTimezone="Asia/Kolkata"
        onOpenConversation={onOpenConversation}
        onUnauthorized={vi.fn()}
        token="test-token"
      />,
    );

    fireEvent.click(
      await screen.findByRole('button', {
        name: 'Open Rajesh Sharma details from patient card',
      }),
    );
    fireEvent.click(
      await screen.findByRole('button', {
        name: 'Open WhatsApp conversation',
      }),
    );
    expect(onOpenConversation).toHaveBeenCalledWith(
      mockPatientDetail.conversationId,
    );
  });

  it('creates a minimal patient and immediately opens the returned details', async () => {
    const created = {
      ...mockPatient,
      id: '33333333-3333-4333-8333-333333333333',
      name: 'New Patient',
      whatsappE164: '+919811111111',
    };
    const paths: string[] = [];
    vi.spyOn(apiClient, 'apiRequest').mockImplementation(
      (path, _schema, options) => {
        paths.push(path);
        if (path === '/patients' && options?.method === 'POST')
          return Promise.resolve(created);
        if (path === `/patients/${created.id}`)
          return Promise.resolve({ ...mockPatientDetail, ...created });
        if (path === '/patients') return Promise.resolve([mockPatient]);
        return Promise.reject(new Error(`Unexpected path: ${path}`));
      },
    );

    render(
      <PatientsWorkspace
        clinicId="clinic-1"
        clinicTimezone="Asia/Kolkata"
        onOpenConversation={vi.fn()}
        onUnauthorized={vi.fn()}
        token="test-token"
      />,
    );
    fireEvent.click(
      await screen.findByRole('button', { name: /^add patient$/i }),
    );
    const createDialog = screen.getByRole('dialog');
    fireEvent.change(within(createDialog).getByLabelText('Name'), {
      target: { value: 'New Patient' },
    });
    fireEvent.change(
      within(createDialog).getByLabelText(/^Mobile \/ WhatsApp number/),
      {
        target: { value: '+919811111111' },
      },
    );
    fireEvent.click(
      within(createDialog).getByRole('button', { name: /^add patient$/i }),
    );

    const detailDialog = await screen.findByRole('dialog', {
      name: 'New Patient',
    });
    expect(within(detailDialog).getByText(created.whatsappE164)).toBeTruthy();
    expect(paths).toContain(`/patients/${created.id}`);
  });
});
