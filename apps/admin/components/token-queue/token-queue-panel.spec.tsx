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
  Doctor,
  TokenQueueSession,
  TokenQueueSnapshot,
} from '@clinic/contracts';

import { ApiRequestError } from '../../lib/api-client';
import * as apiClient from '../../lib/api-client';
import { TokenQueuePanel } from './token-queue-panel';

const firstId = '11111111-1111-4111-8111-111111111111';
const secondId = '22222222-2222-4222-8222-222222222222';
const currentId = '33333333-3333-4333-8333-333333333333';

const doctor: Doctor = {
  bookingHorizonDays: null,
  bookingMode: 'TOKEN_QUEUE',
  bookingReady: true,
  consultationFeeMinor: 50000,
  createdAt: '2026-09-01T00:00:00.000Z',
  currency: 'INR',
  defaultSlotDurationMinutes: 15,
  id: '44444444-4444-4444-8444-444444444444',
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
  weeklyScheduleCount: 1,
};

function session(id: string, hour: number): TokenQueueSession {
  return {
    closedAt: null,
    doctorId: doctor.id,
    endsAt: `2026-09-25T${String(hour + 1).padStart(2, '0')}:00:00.000Z`,
    id,
    localDate: '2026-09-25',
    nextTokenNumber: 3,
    startsAt: `2026-09-25T${String(hour).padStart(2, '0')}:00:00.000Z`,
    status: 'OPEN',
    timezone: 'Asia/Kolkata',
  };
}

function snapshot(
  queueSession: TokenQueueSession,
  tokenNumber: number,
): TokenQueueSnapshot {
  const current = {
    appointmentId: '55555555-5555-4555-8555-555555555555',
    calledAt: '2026-09-25T04:35:00.000Z',
    completedAt: null,
    id: currentId,
    patient: { name: 'Asha Mehta', whatsappE164: '+919876543210' },
    queueSessionId: queueSession.id,
    service: { name: 'Consultation' },
    status: 'CURRENT' as const,
    tokenNumber,
  };
  return {
    current,
    entries: [current],
    nextWaitingTokenNumber: null,
    session: queueSession,
    waitingCount: 0,
  };
}

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('TokenQueuePanel', () => {
  it('shows the empty state when no sessions exist', async () => {
    vi.spyOn(apiClient, 'apiRequest').mockResolvedValue([]);
    renderPanel();
    expect(
      await screen.findByText('No queue is scheduled for this date.'),
    ).toBeTruthy();
  });

  it('switches sessions and renders the authoritative current token', async () => {
    const firstSession = session(firstId, 4);
    const secondSession = session(secondId, 7);
    const sessions = [firstSession, secondSession];
    const paths: string[] = [];
    vi.spyOn(apiClient, 'apiRequest').mockImplementation((path) => {
      paths.push(path);
      if (path.startsWith('/token-queue/sessions?'))
        return Promise.resolve(sessions);
      if (path === `/token-queue/sessions/${firstId}`)
        return Promise.resolve(snapshot(firstSession, 1));
      if (path === `/token-queue/sessions/${secondId}`)
        return Promise.resolve(snapshot(secondSession, 2));
      return Promise.reject(new Error(`Unexpected path: ${path}`));
    });
    renderPanel();
    expect(await screen.findByText('Token #1')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: /12:30 pm–1:30 pm/i }));
    expect(await screen.findByText('Token #2')).toBeTruthy();
    expect(paths).toContain(`/token-queue/sessions/${secondId}`);
  });

  it('keeps the queue usable and refreshes after a stale transition', async () => {
    const queueSession = session(firstId, 4);
    let snapshotReads = 0;
    vi.spyOn(apiClient, 'apiRequest').mockImplementation((path) => {
      if (path.startsWith('/token-queue/sessions?'))
        return Promise.resolve([queueSession]);
      if (path === `/token-queue/sessions/${firstId}`) {
        snapshotReads += 1;
        return Promise.resolve(snapshot(queueSession, 1));
      }
      if (path.endsWith('/complete-next')) {
        return Promise.reject(
          new ApiRequestError(
            'Another staff member advanced this queue.',
            409,
            'TOKEN_QUEUE_STALE_CURRENT',
          ),
        );
      }
      return Promise.reject(new Error(`Unexpected path: ${path}`));
    });
    renderPanel();
    fireEvent.click(
      await screen.findByRole('button', { name: 'Complete & next' }),
    );
    expect((await screen.findByRole('alert')).textContent).toContain(
      'The queue has been refreshed.',
    );
    await waitFor(() => {
      expect(snapshotReads).toBeGreaterThan(1);
    });
    expect(screen.getByText('Token #1')).toBeTruthy();
  });
});

function renderPanel() {
  return render(
    <TokenQueuePanel
      clinicId="clinic-1"
      clinicTimezone="Asia/Kolkata"
      date="2026-09-25"
      doctor={doctor}
      onUnauthorized={vi.fn()}
      token="token"
    />,
  );
}
