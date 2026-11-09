'use client';

import {
  MaterialButton,
  MaterialCard,
  MaterialInput,
  MaterialSelect,
} from '../ui/material-controls';
import type { SyntheticEvent } from 'react';
import { useEffect, useState } from 'react';

import {
  doctorScheduleSchema,
  scheduleExceptionSchema,
  type Doctor,
  type DoctorSchedule,
  type ScheduleException,
} from '@clinic/contracts';

import {
  ApiRequestError,
  apiRequest,
  apiRequestVoid,
  errorMessage,
} from '../../lib/api-client';
import { dateInTimezone } from '../../lib/appointment-view';
import { handleDoctorRequestError } from './doctor-helpers';
import type { DoctorAccess } from './doctor-types';
import {
  ConfirmDialog,
  InlineError,
  InlineLoading,
  SectionHeading,
} from './doctor-ui';

export function DoctorLeavePanel({
  access,
  canManage,
  clinicTimezone,
  doctor,
  onDirtyChange,
  onUnauthorized,
  resourcePath,
}: {
  access: DoctorAccess;
  canManage: boolean;
  clinicTimezone: string;
  doctor: Doctor;
  onDirtyChange: (dirty: boolean) => void;
  onUnauthorized: () => void;
  resourcePath?: string;
}) {
  const doctorPath = resourcePath ?? `/doctors/${doctor.id}`;
  const [state, setState] = useState<
    | { status: 'loading' }
    | { status: 'error'; message: string }
    | { status: 'ready'; schedule: DoctorSchedule }
  >({ status: 'loading' });
  const [form, setForm] = useState({
    endLocalTime: '',
    localDate: '',
    reason: '',
    startLocalTime: '',
    type: 'CLOSED' as 'CLOSED' | 'CUSTOM_HOURS',
  });
  const [pending, setPending] = useState(false);
  const [error, setError] = useState('');
  const [removeTarget, setRemoveTarget] = useState<ScheduleException | null>(
    null,
  );
  const formDirty =
    form.localDate !== '' ||
    form.reason !== '' ||
    form.startLocalTime !== '' ||
    form.endLocalTime !== '' ||
    form.type !== 'CLOSED';

  useEffect(() => {
    onDirtyChange(formDirty);
    return () => {
      onDirtyChange(false);
    };
  }, [formDirty, onDirtyChange]);

  useEffect(() => {
    const controller = new AbortController();
    setState({ status: 'loading' });
    void apiRequest(`${doctorPath}/schedule`, doctorScheduleSchema, {
      ...access,
      signal: controller.signal,
    })
      .then((schedule) => {
        setState({ schedule, status: 'ready' });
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
  }, [access.clinicId, access.token, doctorPath, onUnauthorized]);

  if (state.status === 'loading') {
    return <InlineLoading text="Loading leave and exceptions…" />;
  }
  if (state.status === 'error') {
    return <InlineError message={state.message} />;
  }

  const schedule = state.schedule;
  const today = dateInTimezone(new Date(), clinicTimezone);
  const upcoming = schedule.exceptions
    .filter(({ localDate }) => localDate >= today)
    .toSorted((left, right) => left.localDate.localeCompare(right.localDate));
  const past = schedule.exceptions
    .filter(({ localDate }) => localDate < today)
    .toSorted((left, right) => right.localDate.localeCompare(left.localDate));

  function addException(event: SyntheticEvent<HTMLFormElement>): void {
    event.preventDefault();
    if (
      form.type === 'CUSTOM_HOURS' &&
      (form.startLocalTime === '' ||
        form.endLocalTime === '' ||
        form.startLocalTime >= form.endLocalTime)
    ) {
      setError('Custom hours require a start time before the end time.');
      return;
    }
    setPending(true);
    setError('');
    void apiRequest(`${doctorPath}/exceptions`, scheduleExceptionSchema, {
      ...access,
      body:
        form.type === 'CLOSED'
          ? {
              localDate: form.localDate,
              reason: form.reason.trim() || null,
              type: 'CLOSED',
            }
          : {
              customEndLocalTime: form.endLocalTime,
              customStartLocalTime: form.startLocalTime,
              localDate: form.localDate,
              reason: form.reason.trim() || null,
              type: 'CUSTOM_HOURS',
            },
      method: 'POST',
    })
      .then((created) => {
        setState({
          schedule: {
            ...schedule,
            exceptions: [...schedule.exceptions, created],
          },
          status: 'ready',
        });
        setForm({
          endLocalTime: '',
          localDate: '',
          reason: '',
          startLocalTime: '',
          type: 'CLOSED',
        });
      })
      .catch((reason: unknown) => {
        handleDoctorRequestError(reason, onUnauthorized, setError);
      })
      .finally(() => {
        setPending(false);
      });
  }

  function removeException(): void {
    if (removeTarget === null) return;
    const targetId = removeTarget.id;
    setPending(true);
    setError('');
    void apiRequestVoid(`${doctorPath}/exceptions/${targetId}`, {
      ...access,
      method: 'DELETE',
    })
      .then(() => {
        setState({
          schedule: {
            ...schedule,
            exceptions: schedule.exceptions.filter(({ id }) => id !== targetId),
          },
          status: 'ready',
        });
        setRemoveTarget(null);
      })
      .catch((reason: unknown) => {
        handleDoctorRequestError(reason, onUnauthorized, setError);
      })
      .finally(() => {
        setPending(false);
      });
  }

  return (
    <section className="doctor-tab-section-v2">
      <SectionHeading
        title="Date exceptions / leave"
        text="Closed all day makes the doctor unavailable. Custom hours replace that date's normal hours."
      />

      <ExceptionGroup
        canManage={canManage}
        empty="No upcoming leave or date exceptions."
        exceptions={upcoming}
        title="Upcoming"
        onRemove={setRemoveTarget}
      />

      {past.length > 0 && (
        <details className="past-exceptions-v2">
          <summary>Past exceptions ({past.length})</summary>
          <ExceptionGroup
            canManage={false}
            empty=""
            exceptions={past}
            title=""
            onRemove={() => undefined}
          />
        </details>
      )}

      {canManage && (
        <form className="add-exception-form-v2" onSubmit={addException}>
          <h3>Add date exception</h3>
          <div className="form-grid">
            <label>
              <span>Date</span>
              <MaterialInput
                min={today}
                required
                type="date"
                value={form.localDate}
                onChange={(event) => {
                  setForm({ ...form, localDate: event.target.value });
                }}
              />
            </label>
            <label>
              <span>Exception type</span>
              <MaterialSelect
                value={form.type}
                onChange={(event) => {
                  setForm({
                    ...form,
                    endLocalTime: '',
                    startLocalTime: '',
                    type: event.target.value as 'CLOSED' | 'CUSTOM_HOURS',
                  });
                }}
              >
                <option value="CLOSED">Closed all day</option>
                <option value="CUSTOM_HOURS">Custom hours</option>
              </MaterialSelect>
            </label>
            {form.type === 'CUSTOM_HOURS' && (
              <>
                <label>
                  <span>Start time</span>
                  <MaterialInput
                    required
                    type="time"
                    value={form.startLocalTime}
                    onChange={(event) => {
                      setForm({ ...form, startLocalTime: event.target.value });
                    }}
                  />
                </label>
                <label>
                  <span>End time</span>
                  <MaterialInput
                    required
                    type="time"
                    value={form.endLocalTime}
                    onChange={(event) => {
                      setForm({ ...form, endLocalTime: event.target.value });
                    }}
                  />
                </label>
              </>
            )}
            <label className="doctor-full-field-v2">
              <span>Reason (optional)</span>
              <MaterialInput
                maxLength={500}
                placeholder="Personal leave, public holiday, special clinic hours…"
                value={form.reason}
                onChange={(event) => {
                  setForm({ ...form, reason: event.target.value });
                }}
              />
            </label>
          </div>
          <MaterialButton
            variant="contained"
            color="primary"
            className="primary-action-button"
            disabled={pending}
            type="submit"
          >
            {pending ? 'Adding…' : 'Add exception'}
          </MaterialButton>
        </form>
      )}

      {error !== '' && <InlineError message={error} />}

      {removeTarget !== null && (
        <ConfirmDialog
          confirmLabel="Remove exception"
          description="Removing this exception restores the recurring weekly schedule for this date, which may make appointment times bookable again."
          pending={pending}
          title={`Remove exception for ${formatLocalDate(removeTarget.localDate)}?`}
          onCancel={() => {
            setRemoveTarget(null);
          }}
          onConfirm={removeException}
        />
      )}
    </section>
  );
}

function ExceptionGroup({
  canManage,
  empty,
  exceptions,
  onRemove,
  title,
}: {
  canManage: boolean;
  empty: string;
  exceptions: ScheduleException[];
  onRemove: (exception: ScheduleException) => void;
  title: string;
}) {
  return (
    <section className="exception-group-v2">
      {title !== '' && <h3>{title}</h3>}
      {exceptions.length === 0 ? (
        <p className="muted-copy">{empty}</p>
      ) : (
        <div className="exception-list-v2">
          {exceptions.map((exception) => (
            <MaterialCard key={exception.id}>
              <div>
                <strong>{formatLocalDate(exception.localDate)}</strong>
                <span>
                  {exception.type === 'CLOSED'
                    ? 'Closed all day'
                    : `${exception.customStartLocalTime ?? ''}–${exception.customEndLocalTime ?? ''}`}
                </span>
                {exception.reason !== null && <small>{exception.reason}</small>}
              </div>
              {canManage && (
                <MaterialButton
                  variant="outlined"
                  color="error"
                  size="small"
                  className="danger-outline-button compact"
                  type="button"
                  onClick={() => {
                    onRemove(exception);
                  }}
                >
                  Remove
                </MaterialButton>
              )}
            </MaterialCard>
          ))}
        </div>
      )}
    </section>
  );
}

function formatLocalDate(value: string): string {
  return new Intl.DateTimeFormat('en', {
    dateStyle: 'medium',
    timeZone: 'UTC',
  }).format(new Date(`${value}T12:00:00Z`));
}
