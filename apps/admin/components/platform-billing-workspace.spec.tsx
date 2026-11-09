// @vitest-environment jsdom

import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import type {
  ClinicSubscription,
  OfflinePayment,
  PlatformClinic,
  PlatformPlan,
} from '@clinic/contracts';

import * as apiClient from '../lib/api-client';
import { PlatformBillingWorkspace } from './platform-billing-workspace';

const clinicId = '11111111-1111-4111-8111-111111111111';
const planId = '22222222-2222-4222-8222-222222222222';
const subscriptionId = '33333333-3333-4333-8333-333333333333';
const paymentId = '44444444-4444-4444-8444-444444444444';
const userId = '55555555-5555-4555-8555-555555555555';

function clinic(overrides: Partial<PlatformClinic> = {}): PlatformClinic {
  return {
    currency: 'INR',
    id: clinicId,
    invitationLastAttemptAt: null,
    invitationStatus: null,
    name: 'Sunrise Clinic',
    ownerEmail: null,
    ownerCount: 1,
    ownerStatus: null,
    slug: 'sunrise-clinic',
    status: 'ACTIVE',
    timezone: 'Asia/Kolkata',
    whatsappStatus: 'CONNECTED',
    ...overrides,
  };
}

function plan(overrides: Partial<PlatformPlan> = {}): PlatformPlan {
  return {
    billingPeriod: 'MONTHLY',
    code: 'STARTER',
    createdAt: '2026-09-01T00:00:00.000Z',
    currency: 'INR',
    description: 'Starter plan',
    doctorLimit: 3,
    features: ['appointments', 'patients', 'services'],
    id: planId,
    isActive: true,
    name: 'Starter',
    priceMinor: 49_900,
    receptionistLimit: 2,
    updatedAt: '2026-09-01T00:00:00.000Z',
    ...overrides,
  };
}

function subscription(
  overrides: Partial<ClinicSubscription> = {},
): ClinicSubscription {
  return {
    activeDoctorCount: 2,
    activeReceptionistCount: 1,
    agreedPriceMinor: 49_900,
    clinic: { id: clinicId, name: 'Sunrise Clinic', slug: 'sunrise-clinic' },
    createdAt: '2026-09-01T00:00:00.000Z',
    currency: 'INR',
    doctorLimitOverride: null,
    doctorOverLimit: false,
    effectiveDoctorLimit: 3,
    effectiveReceptionistLimit: 2,
    endsAt: '2026-10-01T23:59:59.999Z',
    id: subscriptionId,
    plan: { code: 'STARTER', id: planId, isActive: true, name: 'Starter' },
    receptionistLimitOverride: null,
    receptionistOverLimit: false,
    startsAt: '2026-09-01T00:00:00.000Z',
    status: 'ACTIVE',
    updatedAt: '2026-09-01T00:00:00.000Z',
    ...overrides,
  };
}

function payment(overrides: Partial<OfflinePayment> = {}): OfflinePayment {
  return {
    amountMinor: 49_900,
    clinic: { id: clinicId, name: 'Sunrise Clinic', slug: 'sunrise-clinic' },
    createdAt: '2026-09-02T10:00:00.000Z',
    currency: 'INR',
    id: paymentId,
    method: 'UPI',
    notes: null,
    paidAt: '2026-09-02T09:30:00.000Z',
    periodFrom: '2026-09-01',
    periodTo: '2026-10-01',
    recordedBy: { id: userId, name: 'Platform Owner' },
    reference: 'UTR-123',
    subscription: {
      endsAt: '2026-10-01T23:59:59.999Z',
      id: subscriptionId,
      plan: { code: 'STARTER', id: planId, name: 'Starter' },
      startsAt: '2026-09-01T00:00:00.000Z',
      status: 'ACTIVE',
    },
    ...overrides,
  };
}

function mockLoad({
  payments = [payment()],
  subscriptions = [subscription()],
}: {
  payments?: OfflinePayment[];
  subscriptions?: ClinicSubscription[];
} = {}) {
  const request = vi.spyOn(apiClient, 'apiRequest');
  request.mockImplementation((path) => {
    if (path === '/platform/clinics') return Promise.resolve([clinic()]);
    if (path === '/platform/plans') return Promise.resolve([plan()]);
    if (path === '/platform/subscriptions')
      return Promise.resolve(subscriptions);
    if (path.startsWith('/platform/payments?')) {
      return Promise.resolve({
        items: payments,
        nextCursor: null,
        truncated: false,
      });
    }
    return Promise.reject(new Error(`Unexpected request: ${path}`));
  });
  return request;
}

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('PlatformBillingWorkspace', () => {
  it('shows subscription health, staff usage and payment history', async () => {
    mockLoad();

    render(<PlatformBillingWorkspace token="platform-token" />);

    expect(
      await screen.findByRole(
        'heading',
        { name: 'Sunrise Clinic' },
        { timeout: 5_000 },
      ),
    ).toBeTruthy();
    expect(
      screen
        .getAllByText('Active')
        .some((element) =>
          element.classList.contains('clinic-connection-status'),
        ),
    ).toBe(true);
    expect(screen.getByText('2 / 3')).toBeTruthy();
    expect(screen.getByText('1 / 2')).toBeTruthy();
    expect(screen.getAllByText('₹499.00').length).toBeGreaterThan(0);
    expect(screen.getByText(/UTR-123/)).toBeTruthy();
  });

  it('creates a clinic subscription with plan defaults', async () => {
    const request = mockLoad({ subscriptions: [], payments: [] });
    request.mockImplementation((path, _schema, options) => {
      if (path === '/platform/clinics') return Promise.resolve([clinic()]);
      if (path === '/platform/plans') return Promise.resolve([plan()]);
      if (path === '/platform/subscriptions') return Promise.resolve([]);
      if (path.startsWith('/platform/payments?')) {
        return Promise.resolve({
          items: [],
          nextCursor: null,
          truncated: false,
        });
      }
      if (
        path === `/platform/clinics/${clinicId}/subscription` &&
        options?.method === 'POST'
      ) {
        return Promise.resolve(subscription());
      }
      return Promise.reject(new Error(`Unexpected request: ${path}`));
    });

    render(<PlatformBillingWorkspace token="platform-token" />);

    const createButton = await screen.findByRole('button', {
      name: 'Create subscription',
    });
    expect((createButton as HTMLButtonElement).disabled).toBe(false);
    fireEvent.click(createButton);

    await waitFor(() => {
      const createCall = request.mock.calls.find(
        ([path, , options]) =>
          path === `/platform/clinics/${clinicId}/subscription` &&
          options?.method === 'POST',
      );
      expect(createCall?.[2]?.body).toMatchObject({
        agreedPriceMinor: 49_900,
        currency: 'INR',
        doctorLimitOverride: null,
        planId,
        receptionistLimitOverride: null,
        status: 'ACTIVE',
      });
    });
  });

  it('updates lifecycle status explicitly and reports dirty state', async () => {
    const request = mockLoad();
    const onDirtyChange = vi.fn();
    request.mockImplementation((path, _schema, options) => {
      if (path === '/platform/clinics') return Promise.resolve([clinic()]);
      if (path === '/platform/plans') return Promise.resolve([plan()]);
      if (path === '/platform/subscriptions') {
        return Promise.resolve([subscription()]);
      }
      if (path.startsWith('/platform/payments?')) {
        return Promise.resolve({
          items: [payment()],
          nextCursor: null,
          truncated: false,
        });
      }
      if (
        path === `/platform/clinics/${clinicId}/subscription` &&
        options?.method === 'PATCH'
      ) {
        return Promise.resolve(subscription({ status: 'PAYMENT_DUE' }));
      }
      return Promise.reject(new Error(`Unexpected request: ${path}`));
    });

    render(
      <PlatformBillingWorkspace
        onDirtyChange={onDirtyChange}
        token="platform-token"
      />,
    );

    const status = await screen.findByLabelText('Status');
    fireEvent.change(status, { target: { value: 'PAYMENT_DUE' } });
    await waitFor(() => {
      expect(onDirtyChange).toHaveBeenLastCalledWith(true);
    });
    fireEvent.click(screen.getByRole('button', { name: 'Save subscription' }));

    await waitFor(() => {
      const updateCall = request.mock.calls.find(
        ([path, , options]) =>
          path === `/platform/clinics/${clinicId}/subscription` &&
          options?.method === 'PATCH',
      );
      expect(updateCall?.[2]?.body).toMatchObject({ status: 'PAYMENT_DUE' });
    });
  });

  it('records an immutable payment linked to the current subscription', async () => {
    const request = mockLoad({ payments: [] });
    request.mockImplementation((path, _schema, options) => {
      if (path === '/platform/clinics') return Promise.resolve([clinic()]);
      if (path === '/platform/plans') return Promise.resolve([plan()]);
      if (path === '/platform/subscriptions') {
        return Promise.resolve([subscription()]);
      }
      if (path.startsWith('/platform/payments?')) {
        return Promise.resolve({
          items: [],
          nextCursor: null,
          truncated: false,
        });
      }
      if (
        path === `/platform/clinics/${clinicId}/payments` &&
        options?.method === 'POST'
      ) {
        return Promise.resolve(payment({ reference: 'UTR-999' }));
      }
      return Promise.reject(new Error(`Unexpected request: ${path}`));
    });

    render(<PlatformBillingWorkspace token="platform-token" />);

    await screen.findByRole('heading', { name: 'Sunrise Clinic' });
    fireEvent.click(screen.getByRole('button', { name: 'Record payment' }));
    fireEvent.change(screen.getByLabelText('Reference'), {
      target: { value: 'UTR-999' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Record payment' }));

    await waitFor(() => {
      const paymentCall = request.mock.calls.find(
        ([path, , options]) =>
          path === `/platform/clinics/${clinicId}/payments` &&
          options?.method === 'POST',
      );
      expect(paymentCall?.[2]?.body).toMatchObject({
        amountMinor: 49_900,
        currency: 'INR',
        method: 'UPI',
        reference: 'UTR-999',
        subscriptionId,
      });
    });
    expect(
      await screen.findByText(
        /Subscription dates and status were not changed automatically/,
      ),
    ).toBeTruthy();
  });
});
