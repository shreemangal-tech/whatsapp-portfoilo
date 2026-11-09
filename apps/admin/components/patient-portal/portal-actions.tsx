'use client';

import { MaterialButton, MaterialInput } from '../ui/material-controls';
import { useState } from 'react';

import {
  patientPortalAppointmentSchema,
  portalActionIntentSchema,
  portalCsrfSchema,
  portalMutationResultSchema,
  portalRescheduleOptionsSchema,
  portalStepUpSchema,
  portalVerificationChallengeSchema,
  type PatientPortalAppointment,
  type PortalRescheduleOptions,
  type PortalRescheduleTarget,
} from '@clinic/contracts';

type Action = 'cancel' | 'reschedule';
type Flow =
  | { stage: 'idle' }
  | { action: Action; stage: 'sending' }
  | {
      action: Action;
      challengeId: string;
      maskedDestination: string;
      stage: 'verify';
    }
  | { action: 'cancel'; stage: 'confirm' }
  | {
      action: 'reschedule';
      date: string;
      options?: PortalRescheduleOptions;
      stage: 'select';
    }
  | { action: Action; stage: 'saving'; target?: PortalRescheduleTarget }
  | { message: string; stage: 'error' };

export function PortalActions({
  endpoint,
  portal,
  onChanged,
}: Readonly<{
  endpoint: string;
  portal: PatientPortalAppointment;
  onChanged: (value: PatientPortalAppointment) => void;
}>) {
  const [flow, setFlow] = useState<Flow>({ stage: 'idle' });
  const [code, setCode] = useState('');
  const [csrf, setCsrf] = useState<string>();

  async function csrfToken(): Promise<string> {
    if (csrf !== undefined) return csrf;
    const response = await fetch(`${endpoint}/csrf`, {
      cache: 'no-store',
      credentials: 'include',
    });
    if (!response.ok) throw new Error('security');
    const token = portalCsrfSchema.parse(await response.json()).csrfToken;
    setCsrf(token);
    return token;
  }

  async function post(path: string, body: object) {
    const token = await csrfToken();
    return fetch(`${endpoint}/${path}`, {
      body: JSON.stringify(body),
      credentials: 'include',
      headers: {
        'Content-Type': 'application/json',
        'X-Portal-CSRF': token,
      },
      method: 'POST',
    });
  }

  async function begin(action: Action) {
    setFlow({ action, stage: 'sending' });
    try {
      const response = await post('verification/request', {});
      if (!response.ok) throw new Error('verification');
      const challenge = portalVerificationChallengeSchema.parse(
        await response.json(),
      );
      setFlow({
        action,
        challengeId: challenge.challengeId,
        maskedDestination: challenge.maskedDestination,
        stage: 'verify',
      });
    } catch {
      setFlow({
        message: 'Verification is unavailable. Please try again later.',
        stage: 'error',
      });
    }
  }

  async function verify() {
    if (flow.stage !== 'verify') return;
    try {
      const response = await post('verification/verify', {
        challengeId: flow.challengeId,
        code,
      });
      if (!response.ok) throw new Error('code');
      portalStepUpSchema.parse(await response.json());
      setCode('');
      setFlow(
        flow.action === 'cancel'
          ? { action: 'cancel', stage: 'confirm' }
          : {
              action: 'reschedule',
              date: portal.appointment.localDate,
              stage: 'select',
            },
      );
    } catch {
      setFlow({
        message:
          'The code could not be verified. Start again and try carefully.',
        stage: 'error',
      });
    }
  }

  async function loadOptions(date: string) {
    setFlow({ action: 'reschedule', date, stage: 'select' });
    try {
      const response = await fetch(
        `${endpoint}/reschedule/options?localDate=${encodeURIComponent(date)}`,
        { cache: 'no-store', credentials: 'include' },
      );
      if (!response.ok) throw new Error('availability');
      const options = portalRescheduleOptionsSchema.parse(
        await response.json(),
      );
      setFlow({ action: 'reschedule', date, options, stage: 'select' });
    } catch {
      setFlow({
        message:
          'Available appointments could not be loaded. Please try again.',
        stage: 'error',
      });
    }
  }

  async function commit(action: Action, target?: PortalRescheduleTarget) {
    setFlow({
      action,
      stage: 'saving',
      ...(target === undefined ? {} : { target }),
    });
    try {
      const prepared = await post(
        `actions/${action}/prepare`,
        action === 'cancel' ? {} : { target },
      );
      if (!prepared.ok) throw new Error('prepare');
      const intent = portalActionIntentSchema.parse(await prepared.json());
      const token = await csrfToken();
      const committed = await fetch(`${endpoint}/actions/${action}/commit`, {
        body: JSON.stringify({ intentId: intent.intentId }),
        credentials: 'include',
        headers: {
          'Content-Type': 'application/json',
          'Idempotency-Key': crypto.randomUUID(),
          'X-Portal-CSRF': token,
        },
        method: 'POST',
      });
      if (!committed.ok) throw new Error('commit');
      portalMutationResultSchema.parse(await committed.json());
      const refreshed = await fetch(`${endpoint}/appointment`, {
        cache: 'no-store',
        credentials: 'include',
      });
      if (!refreshed.ok) throw new Error('refresh');
      onChanged(patientPortalAppointmentSchema.parse(await refreshed.json()));
      setFlow({ stage: 'idle' });
    } catch {
      setFlow({
        message: 'The appointment was not changed. Refresh and try again.',
        stage: 'error',
      });
    }
  }

  if (flow.stage === 'idle') {
    return (
      <div className="portal-manage-actions">
        {portal.capabilities.canReschedule && (
          <MaterialButton
            onClick={() => void begin('reschedule')}
            type="button"
          >
            Reschedule
          </MaterialButton>
        )}
        {portal.capabilities.canCancel && (
          <MaterialButton onClick={() => void begin('cancel')} type="button">
            Cancel appointment
          </MaterialButton>
        )}
      </div>
    );
  }

  if (flow.stage === 'sending' || flow.stage === 'saving') {
    return (
      <p className="portal-flow-status" aria-live="polite">
        Please wait…
      </p>
    );
  }

  if (flow.stage === 'error') {
    return (
      <div className="portal-flow" role="alert">
        <p>{flow.message}</p>
        <MaterialButton
          onClick={() => {
            setFlow({ stage: 'idle' });
          }}
          type="button"
        >
          Close
        </MaterialButton>
      </div>
    );
  }

  if (flow.stage === 'verify') {
    return (
      <div className="portal-flow">
        <h2>Verify it’s you</h2>
        <p>Enter the 6-digit code sent to {flow.maskedDestination}.</p>
        <label>
          Verification code
          <MaterialInput
            autoComplete="one-time-code"
            inputMode="numeric"
            maxLength={6}
            onChange={(event) => {
              setCode(event.target.value.replace(/\D/g, ''));
            }}
            value={code}
          />
        </label>
        <MaterialButton
          disabled={!/^\d{6}$/.test(code)}
          onClick={() => void verify()}
          type="button"
        >
          Verify
        </MaterialButton>
        <MaterialButton
          onClick={() => {
            setFlow({ stage: 'idle' });
          }}
          type="button"
        >
          Back
        </MaterialButton>
      </div>
    );
  }

  if (flow.stage === 'confirm') {
    return (
      <div className="portal-flow">
        <h2>Cancel this appointment?</h2>
        <p>This will release the appointment and stop its reminders.</p>
        <MaterialButton
          className="portal-danger-button"
          onClick={() => void commit('cancel')}
          type="button"
        >
          Yes, cancel
        </MaterialButton>
        <MaterialButton
          onClick={() => {
            setFlow({ stage: 'idle' });
          }}
          type="button"
        >
          Keep appointment
        </MaterialButton>
      </div>
    );
  }

  const options = flow.options?.options ?? [];
  return (
    <div className="portal-flow">
      <h2>Choose a new appointment</h2>
      <label className="portal-date-field">
        Date
        <MaterialInput
          min={new Date().toISOString().slice(0, 10)}
          onChange={(event) => {
            const date = event.target.value;
            setFlow({ action: 'reschedule', date, stage: 'select' });
          }}
          type="date"
          value={flow.date}
        />
      </label>
      <MaterialButton onClick={() => void loadOptions(flow.date)} type="button">
        Check availability
      </MaterialButton>
      {flow.options !== undefined && options.length === 0 && (
        <p>No appointments are available on this date.</p>
      )}
      <div className="portal-option-list">
        {flow.options?.bookingMode === 'TIME_SLOT' &&
          flow.options.options.map((option) => (
            <MaterialButton
              key={option.startAt}
              onClick={() =>
                void commit('reschedule', {
                  bookingMode: 'TIME_SLOT',
                  startAt: option.startAt,
                })
              }
              type="button"
            >
              {option.startLocalTime}–{option.endLocalTime}
            </MaterialButton>
          ))}
        {flow.options?.bookingMode === 'TOKEN_QUEUE' &&
          flow.options.options.map((option) => (
            <MaterialButton
              key={option.queueSessionId}
              onClick={() =>
                void commit('reschedule', {
                  bookingMode: 'TOKEN_QUEUE',
                  queueSessionId: option.queueSessionId,
                })
              }
              type="button"
            >
              Session {option.startLocalTime}–{option.endLocalTime}
            </MaterialButton>
          ))}
      </div>
      <MaterialButton
        onClick={() => {
          setFlow({ stage: 'idle' });
        }}
        type="button"
      >
        Back
      </MaterialButton>
    </div>
  );
}
