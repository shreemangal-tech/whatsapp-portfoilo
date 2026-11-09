'use client';

import { MaterialPanel } from '../ui/material-controls';
import { MaterialButton } from '../ui/material-controls';
import { useEffect, useState } from 'react';
import { CircleAlert, LoaderCircle, RefreshCw } from 'lucide-react';

import {
  tokenQueueActionResultSchema,
  tokenQueueEntrySchema,
  tokenQueueSessionSchema,
  tokenQueueSnapshotSchema,
  type Doctor,
  type TokenQueueSession,
  type TokenQueueSnapshot,
} from '@clinic/contracts';

import {
  ApiRequestError,
  apiRequest,
  errorMessage,
} from '../../lib/api-client';
import { formatClinicTime } from '../../lib/clinic-format';

type QueueState =
  | { status: 'loading' }
  | { status: 'empty' }
  | { status: 'error'; message: string }
  | {
      status: 'ready';
      selectedSessionId: string;
      sessions: TokenQueueSession[];
      snapshot: TokenQueueSnapshot;
    };

export function TokenQueuePanel({
  canWrite = true,
  clinicId,
  clinicTimezone,
  date,
  doctor,
  onChanged,
  onUnauthorized,
  resourcePath,
  token,
}: {
  canWrite?: boolean;
  clinicId: string;
  clinicTimezone: string;
  date: string;
  doctor: Doctor;
  onChanged?: () => void;
  onUnauthorized: () => void;
  resourcePath?: string;
  token: string;
}) {
  const [state, setState] = useState<QueueState>({ status: 'loading' });
  const [selectedSessionId, setSelectedSessionId] = useState('');
  const [reload, setReload] = useState(0);
  const [pendingAction, setPendingAction] = useState('');
  const [actionError, setActionError] = useState('');

  useEffect(() => {
    const controller = new AbortController();
    const query = new URLSearchParams(
      resourcePath === undefined
        ? { doctorId: doctor.id, localDate: date }
        : { localDate: date },
    );
    const sessionsPath = resourcePath ?? '/token-queue/sessions';
    setState({ status: 'loading' });
    void apiRequest(
      `${sessionsPath}?${query.toString()}`,
      tokenQueueSessionSchema.array(),
      { clinicId, signal: controller.signal, token },
    )
      .then(async (sessions) => {
        if (sessions.length === 0) {
          setState({ status: 'empty' });
          return;
        }
        const nextSessionId =
          sessions.find(({ id }) => id === selectedSessionId)?.id ??
          sessions.find(({ status }) => status === 'OPEN')?.id ??
          sessions[0]?.id;
        if (nextSessionId === undefined) {
          setState({ status: 'empty' });
          return;
        }
        const snapshot = await apiRequest(
          `${sessionsPath}/${nextSessionId}`,
          tokenQueueSnapshotSchema,
          { clinicId, signal: controller.signal, token },
        );
        setSelectedSessionId(nextSessionId);
        setState({
          selectedSessionId: nextSessionId,
          sessions,
          snapshot,
          status: 'ready',
        });
      })
      .catch((reason: unknown) => {
        if (controller.signal.aborted) return;
        if (reason instanceof ApiRequestError && reason.status === 401) {
          onUnauthorized();
          return;
        }
        setState({ message: errorMessage(reason), status: 'error' });
      });
    return () => {
      controller.abort();
    };
  }, [
    clinicId,
    date,
    doctor.id,
    onUnauthorized,
    reload,
    resourcePath,
    selectedSessionId,
    token,
  ]);

  function runAction(
    action: 'call-first' | 'close' | 'complete-next' | 'no-show-next',
  ): void {
    if (!canWrite || state.status !== 'ready') return;
    setActionError('');
    const currentId = state.snapshot.current?.id;
    if (
      (action === 'complete-next' || action === 'no-show-next') &&
      currentId === undefined
    ) {
      return;
    }
    setPendingAction(action);
    const sessionsPath = resourcePath ?? '/token-queue/sessions';
    const path = `${sessionsPath}/${state.selectedSessionId}/${action}`;
    const options = {
      ...(currentId === undefined
        ? {}
        : { body: { expectedCurrentEntryId: currentId } }),
      clinicId,
      method: 'POST' as const,
      token,
    };
    const request =
      action === 'close'
        ? apiRequest(path, tokenQueueSessionSchema, options)
        : action === 'call-first'
          ? apiRequest(path, tokenQueueEntrySchema.nullable(), options)
          : apiRequest(path, tokenQueueActionResultSchema, options);
    void request
      .then(() => {
        setReload((value) => value + 1);
        onChanged?.();
      })
      .catch((reason: unknown) => {
        if (reason instanceof ApiRequestError && reason.status === 401) {
          onUnauthorized();
          return;
        }
        // A stale expectedCurrentEntryId is an operational race, not a page
        // failure. Keep the controls visible and refresh the authoritative
        // snapshot so staff can safely continue from the actual current token.
        setActionError(errorMessage(reason));
        setReload((value) => value + 1);
      })
      .finally(() => {
        setPendingAction('');
      });
  }

  return (
    <MaterialPanel aria-label="Token queue" className="token-queue-panel">
      <header>
        <div>
          <p className="section-kicker">Token queue</p>
          <h2>{doctor.name}</h2>
          <p>{date} · Serve patients in token order.</p>
        </div>
        <MaterialButton
          variant="outlined"
          color="secondary"
          aria-label="Refresh token queue"
          className="refresh-button"
          type="button"
          onClick={() => {
            setReload((value) => value + 1);
          }}
        >
          <RefreshCw size={16} /> Refresh
        </MaterialButton>
      </header>

      {state.status === 'loading' ? (
        <div className="availability-hint">
          <LoaderCircle className="spin" size={17} /> Loading queue…
        </div>
      ) : state.status === 'error' ? (
        <div className="inline-error">
          <CircleAlert size={17} /> {state.message}
          <MaterialButton
            type="button"
            onClick={() => {
              setReload((value) => value + 1);
            }}
          >
            Try again
          </MaterialButton>
        </div>
      ) : state.status === 'empty' ? (
        <div className="availability-empty">
          <strong>No queue is scheduled for this date.</strong>
          <span>
            Check the doctor&apos;s working hours or choose another date.
          </span>
        </div>
      ) : (
        <>
          {actionError !== '' && (
            <div className="inline-error token-queue-action-error" role="alert">
              <CircleAlert size={17} />
              <span>{actionError} The queue has been refreshed.</span>
            </div>
          )}
          <div aria-label="Queue sessions" className="token-session-tabs">
            {state.sessions.map((session) => (
              <MaterialButton
                aria-pressed={state.selectedSessionId === session.id}
                className={
                  state.selectedSessionId === session.id ? 'selected' : ''
                }
                key={session.id}
                type="button"
                onClick={() => {
                  setSelectedSessionId(session.id);
                }}
              >
                <strong>
                  {formatClinicTime(session.startsAt, clinicTimezone)}–
                  {formatClinicTime(session.endsAt, clinicTimezone)}
                </strong>
                <span>
                  {session.status === 'OPEN' ? 'Open queue' : 'Ended'}
                </span>
              </MaterialButton>
            ))}
          </div>

          <div className="token-queue-current">
            <div>
              <span>Now serving</span>
              <strong>
                {state.snapshot.current === null
                  ? 'No token called'
                  : `Token #${String(state.snapshot.current.tokenNumber)}`}
              </strong>
              {state.snapshot.current !== null && (
                <small>
                  {state.snapshot.current.patient.name ??
                    state.snapshot.current.patient.whatsappE164}
                </small>
              )}
            </div>
            <div>
              <span>Waiting</span>
              <strong>{state.snapshot.waitingCount}</strong>
              <small>
                {state.snapshot.nextWaitingTokenNumber === null
                  ? 'Queue is clear'
                  : `Next token #${String(state.snapshot.nextWaitingTokenNumber)}`}
              </small>
            </div>
          </div>

          {canWrite && (
            <div className="token-queue-actions">
              {state.snapshot.current === null ? (
                <MaterialButton
                  variant="contained"
                  color="primary"
                  className="primary-action-button"
                  disabled={
                    pendingAction !== '' ||
                    state.snapshot.nextWaitingTokenNumber === null ||
                    state.snapshot.session.status === 'CLOSED'
                  }
                  type="button"
                  onClick={() => {
                    runAction('call-first');
                  }}
                >
                  {pendingAction === 'call-first'
                    ? 'Calling…'
                    : state.snapshot.nextWaitingTokenNumber === null
                      ? 'No patient waiting'
                      : `Call Token #${String(state.snapshot.nextWaitingTokenNumber)}`}
                </MaterialButton>
              ) : (
                <>
                  <MaterialButton
                    variant="contained"
                    color="primary"
                    className="primary-action-button"
                    disabled={pendingAction !== ''}
                    type="button"
                    onClick={() => {
                      runAction('complete-next');
                    }}
                  >
                    {pendingAction === 'complete-next'
                      ? 'Updating…'
                      : 'Complete & next'}
                  </MaterialButton>
                  <MaterialButton
                    variant="outlined"
                    color="secondary"
                    className="secondary-button"
                    disabled={pendingAction !== ''}
                    type="button"
                    onClick={() => {
                      runAction('no-show-next');
                    }}
                  >
                    {pendingAction === 'no-show-next'
                      ? 'Updating…'
                      : 'No-show & next'}
                  </MaterialButton>
                </>
              )}
              <MaterialButton
                variant="outlined"
                color="secondary"
                className="secondary-button"
                disabled={
                  pendingAction !== '' ||
                  state.snapshot.session.status === 'CLOSED' ||
                  state.snapshot.current !== null ||
                  state.snapshot.waitingCount > 0
                }
                title={
                  state.snapshot.current !== null ||
                  state.snapshot.waitingCount > 0
                    ? 'Finish all active tokens before ending this queue.'
                    : undefined
                }
                type="button"
                onClick={() => {
                  runAction('close');
                }}
              >
                {pendingAction === 'close' ? 'Ending…' : 'End queue'}
              </MaterialButton>
            </div>
          )}
          <ol className="token-queue-list">
            {state.snapshot.entries.length === 0 ? (
              <li className="muted-copy">No tokens have been booked.</li>
            ) : (
              state.snapshot.entries.map((entry) => (
                <li key={entry.id}>
                  <strong>#{String(entry.tokenNumber)}</strong>
                  <span>
                    {entry.patient.name ?? entry.patient.whatsappE164}
                  </span>
                  <small>{entry.service?.name ?? 'General appointment'}</small>
                  <span
                    className={`status-badge status-${entry.status.toLowerCase()}`}
                  >
                    {entry.status.toLowerCase().replace('_', ' ')}
                  </span>
                </li>
              ))
            )}
          </ol>
        </>
      )}
    </MaterialPanel>
  );
}
