'use client';

import { MaterialPanel } from '../ui/material-controls';
import {
  MaterialButton,
  MaterialInput,
  MaterialSelect,
} from '../ui/material-controls';
import { useEffect, useState } from 'react';
import { CircleAlert, LoaderCircle, Plus } from 'lucide-react';

import {
  doctorScheduleSchema,
  type Doctor,
  type DoctorSchedule,
} from '@clinic/contracts';

import {
  ApiRequestError,
  apiRequest,
  errorMessage,
} from '../../lib/api-client';
import { handleDoctorRequestError } from './doctor-helpers';
import type { DoctorAccess } from './doctor-types';
import {
  doctorScheduleValidationIssues,
  doctorWeekdays,
  nextDoctorScheduleHour,
  serializeDoctorSchedule,
} from './doctor-schedule-utils';
import {
  ConfirmDialog,
  InlineError,
  InlineLoading,
  SectionHeading,
} from './doctor-ui';

type EditableRange = DoctorSchedule['weeklySchedules'][number];
type EditableBreak = DoctorSchedule['breaks'][number];

export function DoctorSchedulePanel({
  access,
  canManage,
  doctor,
  onSaved,
  onDirtyChange,
  onUnauthorized,
  resourcePath,
}: {
  access: DoctorAccess;
  canManage: boolean;
  doctor: Doctor;
  onSaved: (message?: string) => void;
  onDirtyChange: (dirty: boolean) => void;
  onUnauthorized: () => void;
  resourcePath?: string;
}) {
  const schedulePath = `${resourcePath ?? `/doctors/${doctor.id}`}/schedule`;
  const [state, setState] = useState<
    | { status: 'loading' }
    | { status: 'error'; message: string }
    | { status: 'ready'; schedule: DoctorSchedule; savedSnapshot: string }
  >({ status: 'loading' });
  const [pending, setPending] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [reload, setReload] = useState(0);
  const [confirmSwitch, setConfirmSwitch] = useState(false);

  useEffect(() => {
    const controller = new AbortController();
    setState({ status: 'loading' });
    void apiRequest(schedulePath, doctorScheduleSchema, {
      ...access,
      signal: controller.signal,
    })
      .then((schedule) => {
        setState({
          savedSnapshot: serializeDoctorSchedule(schedule),
          schedule,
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
  }, [access.clinicId, access.token, onUnauthorized, reload, schedulePath]);

  const dirty =
    state.status === 'ready' &&
    serializeDoctorSchedule(state.schedule) !== state.savedSnapshot;
  const issues =
    state.status === 'ready'
      ? doctorScheduleValidationIssues(state.schedule)
      : [];

  useEffect(() => {
    onDirtyChange(dirty);
    return () => {
      onDirtyChange(false);
    };
  }, [dirty, onDirtyChange]);

  if (state.status === 'loading') {
    return <InlineLoading text="Loading working hours…" />;
  }

  if (state.status === 'error') {
    return (
      <MaterialPanel className="doctor-panel-error-v2" role="alert">
        <h3>Couldn't load working hours.</h3>
        <p>{state.message}</p>
        <MaterialButton
          variant="outlined"
          color="secondary"
          className="secondary-button"
          type="button"
          onClick={() => {
            setReload((value) => value + 1);
          }}
        >
          Try again
        </MaterialButton>
      </MaterialPanel>
    );
  }

  const schedule = state.schedule;
  const savedSnapshot = state.savedSnapshot;

  function updateSchedule(next: DoctorSchedule): void {
    setState({
      savedSnapshot,
      schedule: next,
      status: 'ready',
    });
    setError('');
    setNotice('');
  }

  function startWithClinicHours(): void {
    updateSchedule({
      ...schedule,
      weeklySchedules: schedule.clinicOpeningHours.map((range) => ({
        ...range,
        id: crypto.randomUUID(),
      })),
    });
    setNotice(
      'Clinic hours copied into this unsaved draft. Save to apply them.',
    );
  }

  function copyMonday(): void {
    const monday = schedule.weeklySchedules.filter(
      ({ isActive, weekday }) => isActive && weekday === 1,
    );
    if (monday.length === 0) {
      setError(
        'Add Monday working hours before copying them to other weekdays.',
      );
      return;
    }

    const retained = schedule.weeklySchedules.filter(
      ({ weekday }) => ![2, 3, 4, 5].includes(weekday),
    );
    const copies: EditableRange[] = [2, 3, 4, 5].flatMap((weekday) =>
      monday.map(({ endLocalTime, startLocalTime }) => ({
        endLocalTime,
        id: crypto.randomUUID(),
        isActive: true,
        startLocalTime,
        weekday,
      })),
    );
    updateSchedule({ ...schedule, weeklySchedules: [...retained, ...copies] });
    setNotice('Monday hours copied to Tuesday–Friday.');
  }

  function addPeriod(weekday: number): void {
    const existing = schedule.weeklySchedules
      .filter((item) => item.weekday === weekday && item.isActive)
      .toSorted((left, right) =>
        left.startLocalTime.localeCompare(right.startLocalTime),
      );
    const last = existing.at(-1);
    const startLocalTime = last?.endLocalTime ?? '09:00';
    const endLocalTime = nextDoctorScheduleHour(startLocalTime);

    updateSchedule({
      ...schedule,
      weeklySchedules: [
        ...schedule.weeklySchedules,
        {
          endLocalTime,
          id: crypto.randomUUID(),
          isActive: true,
          startLocalTime,
          weekday,
        },
      ],
    });
  }

  function addBreak(): void {
    const sourceRanges =
      schedule.scheduleMode === 'INHERIT_CLINIC'
        ? schedule.clinicOpeningHours
        : schedule.weeklySchedules.filter(({ isActive }) => isActive);
    const firstRange = sourceRanges
      .toSorted(
        (left, right) =>
          left.weekday - right.weekday ||
          left.startLocalTime.localeCompare(right.startLocalTime),
      )
      .at(0);

    if (firstRange === undefined) {
      setError('Add working hours before adding a recurring break.');
      return;
    }

    const preferredStart =
      firstRange.startLocalTime <= '13:00' && firstRange.endLocalTime >= '14:00'
        ? '13:00'
        : firstRange.startLocalTime;
    const preferredEnd =
      preferredStart === '13:00'
        ? '14:00'
        : nextDoctorScheduleHour(preferredStart);
    const endLocalTime =
      preferredEnd <= firstRange.endLocalTime
        ? preferredEnd
        : firstRange.endLocalTime;

    if (preferredStart >= endLocalTime) {
      setError(
        'The current working period is too short for a recurring break.',
      );
      return;
    }

    const newBreak: EditableBreak = {
      endLocalTime,
      id: crypto.randomUUID(),
      startLocalTime: preferredStart,
      weekday: firstRange.weekday,
    };
    updateSchedule({ ...schedule, breaks: [...schedule.breaks, newBreak] });
  }

  function save(): void {
    if (issues.length > 0) {
      setError(issues[0] ?? 'Check the working hours before saving.');
      return;
    }

    const savedWasCustom = JSON.parse(savedSnapshot) as {
      scheduleMode: string;
      weeklySchedules: unknown[];
    };
    if (
      savedWasCustom.scheduleMode === 'CUSTOM' &&
      savedWasCustom.weeklySchedules.length > 0 &&
      schedule.scheduleMode === 'INHERIT_CLINIC'
    ) {
      setConfirmSwitch(true);
      return;
    }

    performSave();
  }

  function performSave(): void {
    setConfirmSwitch(false);
    setPending(true);
    setError('');
    setNotice('');
    void apiRequest(schedulePath, doctorScheduleSchema, {
      ...access,
      body: {
        breaks: schedule.breaks.map(
          ({ endLocalTime, startLocalTime, weekday }) => ({
            endLocalTime,
            startLocalTime,
            weekday,
          }),
        ),
        scheduleMode: schedule.scheduleMode,
        weeklySchedules:
          schedule.scheduleMode === 'INHERIT_CLINIC'
            ? []
            : schedule.weeklySchedules
                .filter(({ isActive }) => isActive)
                .map(({ endLocalTime, startLocalTime, weekday }) => ({
                  endLocalTime,
                  isActive: true,
                  startLocalTime,
                  weekday,
                })),
      },
      method: 'PUT',
    })
      .then((saved) => {
        setState({
          savedSnapshot: serializeDoctorSchedule(saved),
          schedule: saved,
          status: 'ready',
        });
        setNotice('Working hours saved.');
        onSaved();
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
        title="Working hours"
        text={`These hours control appointment availability in ${schedule.timezone}.`}
      />

      {canManage && (
        <fieldset className="doctor-schedule-source-v2">
          <legend>Schedule source</legend>
          <label>
            <MaterialInput
              checked={schedule.scheduleMode === 'INHERIT_CLINIC'}
              name="doctorScheduleMode"
              type="radio"
              onChange={() => {
                updateSchedule({ ...schedule, scheduleMode: 'INHERIT_CLINIC' });
              }}
            />
            <span>
              <strong>Use clinic hours</strong>
              <small>Changes to Clinic hours automatically apply here.</small>
            </span>
          </label>
          <label>
            <MaterialInput
              checked={schedule.scheduleMode === 'CUSTOM'}
              name="doctorScheduleMode"
              type="radio"
              onChange={() => {
                updateSchedule({ ...schedule, scheduleMode: 'CUSTOM' });
              }}
            />
            <span>
              <strong>Custom doctor hours</strong>
              <small>
                Maintain a separate weekly schedule for this doctor.
              </small>
            </span>
          </label>
        </fieldset>
      )}

      {schedule.scheduleMode === 'INHERIT_CLINIC' && (
        <div className="doctor-inherited-hours-v2">
          <div>
            <strong>Using clinic hours</strong>
            <p>Changes to Clinic hours automatically apply to this doctor.</p>
          </div>
          {schedule.clinicOpeningHours.length === 0 ? (
            <div className="doctor-inline-warning-v2" role="status">
              Clinic working hours are not configured yet.
            </div>
          ) : (
            <div className="doctor-week-v2">
              {doctorWeekdays.map((day, weekday) => {
                const ranges = schedule.clinicOpeningHours.filter(
                  (item) => item.weekday === weekday,
                );
                return (
                  <div className="doctor-day-row-v2" key={day}>
                    <div className="doctor-day-label-v2">
                      <strong>{day}</strong>
                    </div>
                    <span>
                      {ranges.length === 0
                        ? 'Closed'
                        : ranges
                            .map(
                              (range) =>
                                `${formatLocalTime(range.startLocalTime)}–${formatLocalTime(range.endLocalTime)}`,
                            )
                            .join(', ')}
                    </span>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {canManage && schedule.scheduleMode === 'CUSTOM' && (
        <div className="doctor-schedule-quick-v2">
          <MaterialButton
            variant="outlined"
            color="secondary"
            className="secondary-button"
            disabled={schedule.clinicOpeningHours.length === 0}
            type="button"
            onClick={startWithClinicHours}
          >
            Start with clinic hours
          </MaterialButton>
          <MaterialButton
            variant="outlined"
            color="secondary"
            className="secondary-button"
            type="button"
            onClick={copyMonday}
          >
            Copy Monday to Tue–Fri
          </MaterialButton>
        </div>
      )}

      {schedule.scheduleMode === 'CUSTOM' && (
        <div className="doctor-week-v2">
          {doctorWeekdays.map((day, weekday) => {
            const ranges = schedule.weeklySchedules
              .filter((item) => item.weekday === weekday && item.isActive)
              .toSorted((left, right) =>
                left.startLocalTime.localeCompare(right.startLocalTime),
              );

            return (
              <div className="doctor-day-row-v2" key={day}>
                <div className="doctor-day-label-v2">
                  <strong>{day}</strong>
                  <span>{ranges.length === 0 ? 'Closed' : 'Open'}</span>
                </div>
                <div className="doctor-day-ranges-v2">
                  {ranges.length === 0 && !canManage ? (
                    <span className="muted-copy">Closed</span>
                  ) : (
                    ranges.map((range) => (
                      <div className="doctor-range-row-v2" key={range.id}>
                        <MaterialInput
                          aria-label={`${day} start time`}
                          disabled={!canManage}
                          type="time"
                          value={range.startLocalTime}
                          onChange={(event) => {
                            updateSchedule({
                              ...schedule,
                              weeklySchedules: schedule.weeklySchedules.map(
                                (item) =>
                                  item.id === range.id
                                    ? {
                                        ...item,
                                        startLocalTime: event.target.value,
                                      }
                                    : item,
                              ),
                            });
                          }}
                        />
                        <span>to</span>
                        <MaterialInput
                          aria-label={`${day} end time`}
                          disabled={!canManage}
                          type="time"
                          value={range.endLocalTime}
                          onChange={(event) => {
                            updateSchedule({
                              ...schedule,
                              weeklySchedules: schedule.weeklySchedules.map(
                                (item) =>
                                  item.id === range.id
                                    ? {
                                        ...item,
                                        endLocalTime: event.target.value,
                                      }
                                    : item,
                              ),
                            });
                          }}
                        />
                        {canManage && (
                          <MaterialButton
                            className="text-danger"
                            type="button"
                            onClick={() => {
                              updateSchedule({
                                ...schedule,
                                weeklySchedules:
                                  schedule.weeklySchedules.filter(
                                    ({ id }) => id !== range.id,
                                  ),
                              });
                            }}
                          >
                            Remove
                          </MaterialButton>
                        )}
                      </div>
                    ))
                  )}
                  {canManage && (
                    <MaterialButton
                      className="plain-action-link"
                      type="button"
                      onClick={() => {
                        addPeriod(weekday);
                      }}
                    >
                      {ranges.length === 0
                        ? '+ Open this day'
                        : '+ Add another period'}
                    </MaterialButton>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}

      <section className="doctor-breaks-v2">
        <div className="doctor-subheading-row-v2">
          <div>
            <h3>Recurring breaks</h3>
            <p>
              Breaks must sit inside an open working period for the same day.
            </p>
          </div>
          {canManage && (
            <MaterialButton
              variant="outlined"
              color="secondary"
              className="secondary-button"
              type="button"
              onClick={addBreak}
            >
              <Plus size={16} /> Add break
            </MaterialButton>
          )}
        </div>

        {schedule.breaks.length === 0 ? (
          <p className="muted-copy">No recurring breaks.</p>
        ) : (
          <div className="doctor-break-list-v2">
            {schedule.breaks.map((item) => (
              <div className="doctor-break-row-v2" key={item.id}>
                <MaterialSelect
                  aria-label="Break weekday"
                  disabled={!canManage}
                  value={item.weekday}
                  onChange={(event) => {
                    updateSchedule({
                      ...schedule,
                      breaks: schedule.breaks.map((candidate) =>
                        candidate.id === item.id
                          ? {
                              ...candidate,
                              weekday: Number(event.target.value),
                            }
                          : candidate,
                      ),
                    });
                  }}
                >
                  {doctorWeekdays.map((day, weekday) => (
                    <option key={day} value={weekday}>
                      {day}
                    </option>
                  ))}
                </MaterialSelect>
                <MaterialInput
                  aria-label="Break start time"
                  disabled={!canManage}
                  type="time"
                  value={item.startLocalTime}
                  onChange={(event) => {
                    updateSchedule({
                      ...schedule,
                      breaks: schedule.breaks.map((candidate) =>
                        candidate.id === item.id
                          ? { ...candidate, startLocalTime: event.target.value }
                          : candidate,
                      ),
                    });
                  }}
                />
                <span>to</span>
                <MaterialInput
                  aria-label="Break end time"
                  disabled={!canManage}
                  type="time"
                  value={item.endLocalTime}
                  onChange={(event) => {
                    updateSchedule({
                      ...schedule,
                      breaks: schedule.breaks.map((candidate) =>
                        candidate.id === item.id
                          ? { ...candidate, endLocalTime: event.target.value }
                          : candidate,
                      ),
                    });
                  }}
                />
                {canManage && (
                  <MaterialButton
                    className="text-danger"
                    type="button"
                    onClick={() => {
                      updateSchedule({
                        ...schedule,
                        breaks: schedule.breaks.filter(
                          ({ id }) => id !== item.id,
                        ),
                      });
                    }}
                  >
                    Remove
                  </MaterialButton>
                )}
              </div>
            ))}
          </div>
        )}
      </section>

      {issues.length > 0 && (
        <div className="doctor-validation-v2" role="alert">
          <CircleAlert size={17} />
          <div>
            <strong>Check the schedule</strong>
            <ul>
              {issues.slice(0, 4).map((issue) => (
                <li key={issue}>{issue}</li>
              ))}
            </ul>
          </div>
        </div>
      )}

      {error !== '' && <InlineError message={error} />}
      {notice !== '' && <div className="success-banner">{notice}</div>}

      {canManage && (
        <div className="doctor-form-actions-v2">
          <MaterialButton
            variant="contained"
            color="primary"
            className="primary-action-button"
            disabled={pending || !dirty || issues.length > 0}
            type="button"
            onClick={save}
          >
            {pending && <LoaderCircle className="spin" size={17} />}
            {pending ? 'Saving…' : 'Save working hours'}
          </MaterialButton>
        </div>
      )}

      {confirmSwitch && (
        <ConfirmDialog
          confirmLabel="Use clinic hours"
          description="Custom weekly hours for this doctor will no longer be used. Clinic hours will control recurring availability. Leave and date exceptions will remain."
          pending={pending}
          title="Switch to clinic hours?"
          onCancel={() => {
            setConfirmSwitch(false);
          }}
          onConfirm={performSave}
        />
      )}
    </section>
  );
}

function formatLocalTime(value: string): string {
  const [hourText = '0', minute = '00'] = value.split(':');
  const hour = Number(hourText);
  return `${String(hour % 12 || 12)}:${minute} ${hour >= 12 ? 'PM' : 'AM'}`;
}
