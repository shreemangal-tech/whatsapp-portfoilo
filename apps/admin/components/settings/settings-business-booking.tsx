'use client';

import { useEffect, useState } from 'react';
import {
  businessBookingPolicySchema,
  updateBusinessBookingPolicySchema,
  type BusinessBookingPolicy,
  type UpdateBusinessBookingPolicy,
} from '@clinic/contracts';
import { apiRequest, errorMessage } from '../../lib/api-client';
import { MaterialButton } from '../ui/material-controls';
import { SettingsCard, SettingsForm } from './settings-ui';

type WorkingDay = BusinessBookingPolicy['weeklyHours'][number];
type TimeRange = WorkingDay['windows'][number];
type MeetingType = BusinessBookingPolicy['meetingTypes'][number];
type Draft = UpdateBusinessBookingPolicy;

type State =
  | { status: 'loading' }
  | { status: 'error'; message: string }
  | { status: 'ready'; saved: BusinessBookingPolicy; draft: Draft };

const weekdays = [
  'Sunday',
  'Monday',
  'Tuesday',
  'Wednesday',
  'Thursday',
  'Friday',
  'Saturday',
] as const;
const minuteOptions = Array.from({ length: 97 }, (_, i) => i * 15);
const selectableMinutes = (current: number, isEnd: boolean) =>
  Array.from(
    new Set([
      ...minuteOptions.filter((minute) => (isEnd ? minute > 0 : minute < 1440)),
      current,
    ]),
  ).sort((a, b) => a - b);

function toTime(minute: number): string {
  return `${String(Math.floor(minute / 60)).padStart(2, '0')}:${String(minute % 60).padStart(2, '0')}`;
}

function toDraft(policy: BusinessBookingPolicy): Draft {
  return structuredClone({
    mode: policy.mode,
    timezone: policy.timezone,
    bufferBeforeMinutes: policy.bufferBeforeMinutes,
    bufferAfterMinutes: policy.bufferAfterMinutes,
    minimumNoticeMinutes: policy.minimumNoticeMinutes,
    maximumAdvanceDays: policy.maximumAdvanceDays,
    meetingTypes: policy.meetingTypes,
    weeklyHours: policy.weeklyHours,
    closedDates: policy.closedDates,
  });
}

function numberField(
  label: string,
  value: number,
  min: number,
  max: number,
  set: (value: number) => void,
) {
  return (
    <label className="settings-v2-field" key={label}>
      <span>{label}</span>
      <input
        className="settings-v2-input"
        type="number"
        min={min}
        max={max}
        step={1}
        value={value}
        onChange={(event) => {
          set(Number(event.target.value));
        }}
      />
    </label>
  );
}

function RangeEditor({
  ranges,
  label,
  kind,
  onChange,
}: {
  ranges: TimeRange[];
  label: string;
  kind: 'work' | 'break';
  onChange: (ranges: TimeRange[]) => void;
}) {
  return (
    <div className="grid gap-2">
      <p className="text-sm font-medium">{label}</p>
      {ranges.map((range, index) => (
        <div className="flex flex-wrap items-center gap-2" key={index}>
          <label className="settings-v2-field">
            <span>From</span>
            <select
              className="settings-v2-input"
              value={range.startMinute}
              onChange={(event) => {
                onChange(
                  ranges.map((item, i) =>
                    i === index
                      ? { ...item, startMinute: Number(event.target.value) }
                      : item,
                  ),
                );
              }}
            >
              {selectableMinutes(range.startMinute, false).map((minute) => (
                <option key={minute} value={minute}>
                  {toTime(minute)}
                </option>
              ))}
            </select>
          </label>
          <label className="settings-v2-field">
            <span>To</span>
            <select
              className="settings-v2-input"
              value={range.endMinute}
              onChange={(event) => {
                onChange(
                  ranges.map((item, i) =>
                    i === index
                      ? { ...item, endMinute: Number(event.target.value) }
                      : item,
                  ),
                );
              }}
            >
              {selectableMinutes(range.endMinute, true).map((minute) => (
                <option key={minute} value={minute}>
                  {toTime(minute)}
                </option>
              ))}
            </select>
          </label>
          <MaterialButton
            type="button"
            variant="outlined"
            onClick={() => {
              onChange(ranges.filter((_, i) => i !== index));
            }}
          >
            Remove {label.toLowerCase().slice(0, -1)}
          </MaterialButton>
        </div>
      ))}
      {ranges.length < 6 && (
        <MaterialButton
          type="button"
          variant="outlined"
          onClick={() => {
            onChange([
              ...ranges,
              kind === 'break'
                ? { startMinute: 720, endMinute: 780 }
                : { startMinute: 540, endMinute: 1020 },
            ]);
          }}
        >
          Add {label.toLowerCase().slice(0, -1)}
        </MaterialButton>
      )}
    </div>
  );
}

/** All booking rules are saved to the existing PostgreSQL booking-policy API. */
export function SettingsBusinessBooking({
  access,
  onOpenProfile,
  onSaved,
}: {
  access: { clinicId: string; token: string };
  onOpenProfile: () => void;
  onSaved: () => void;
}) {
  const [state, setState] = useState<State>({ status: 'loading' });
  const [reload, setReload] = useState(0);
  const [closedDate, setClosedDate] = useState('');

  useEffect(() => {
    const controller = new AbortController();
    void apiRequest(
      '/business/current/booking-policy',
      businessBookingPolicySchema,
      {
        ...access,
        signal: controller.signal,
      },
    )
      .then((policy) => {
        if (!controller.signal.aborted) {
          setState({ status: 'ready', saved: policy, draft: toDraft(policy) });
        }
      })
      .catch((error: unknown) => {
        if (!controller.signal.aborted) {
          setState({ status: 'error', message: errorMessage(error) });
        }
      });
    return () => {
      controller.abort();
    };
  }, [access.clinicId, access.token, reload]);

  if (state.status === 'loading') {
    return <p role="status">Loading availability and meeting types…</p>;
  }
  if (state.status === 'error') {
    return (
      <SettingsCard title="Availability unavailable">
        <p role="alert">{state.message}</p>
        <MaterialButton
          type="button"
          variant="outlined"
          onClick={() => {
            setState({ status: 'loading' });
            setReload((value) => value + 1);
          }}
        >
          Try again
        </MaterialButton>
      </SettingsCard>
    );
  }

  const { saved, draft } = state;
  const dirty = JSON.stringify(draft) !== JSON.stringify(toDraft(saved));
  const validation = updateBusinessBookingPolicySchema.safeParse(draft);
  const validationError =
    dirty && !validation.success
      ? (validation.error.issues[0]?.message ?? 'Check your booking settings.')
      : null;
  const update = (change: Partial<Draft>) => {
    setState((previous) =>
      previous.status === 'ready'
        ? { ...previous, draft: { ...previous.draft, ...change } }
        : previous,
    );
  };
  const updateDay = (weekday: number, change: Partial<WorkingDay>) => {
    update({
      weeklyHours: draft.weeklyHours.map((day) =>
        day.weekday === weekday ? { ...day, ...change } : day,
      ),
    });
  };
  const updateType = (id: string, change: Partial<MeetingType>) => {
    update({
      meetingTypes: draft.meetingTypes.map((type) =>
        type.id === id ? { ...type, ...change } : type,
      ),
    });
  };

  return (
    <section
      aria-labelledby="portfolio-booking-title"
      className="settings-v2-section"
    >
      <header className="settings-v2-card-heading">
        <h2 id="portfolio-booking-title">Availability and meetings</h2>
        <p>
          One owner, one calendar. Customers receive a confirmed date and time;
          no video meeting link or external calendar account is required.
        </p>
      </header>
      <SettingsForm
        dirty={dirty}
        error={validationError}
        saveLabel="Save availability"
        onReset={() => {
          setState({ status: 'ready', saved, draft: toDraft(saved) });
        }}
        onSubmit={async () => {
          if (!validation.success) return;
          const updated = await apiRequest(
            '/business/current/booking-policy',
            businessBookingPolicySchema,
            { ...access, method: 'PUT', body: validation.data },
          );
          setState({
            status: 'ready',
            saved: updated,
            draft: toDraft(updated),
          });
          onSaved();
        }}
      >
        <div className="grid gap-4">
          <SettingsCard
            title="Booking policy"
            description="Decide whether customers can book instantly or must wait for your approval."
          >
            <label className="settings-v2-field">
              <span>Booking mode</span>
              <select
                className="settings-v2-input"
                value={draft.mode}
                onChange={(event) => {
                  update({ mode: event.target.value as Draft['mode'] });
                }}
              >
                <option value="OWNER_APPROVAL">Request my approval</option>
                <option value="INSTANT">
                  Confirm immediately when available
                </option>
                <option value="REQUEST_ONLY">
                  Inquiries only — disable booking
                </option>
              </select>
            </label>
            <div className="flex flex-wrap items-center justify-between gap-3 p-3 rounded-xl bg-slate-50 border border-slate-200">
              <div>
                <strong className="block text-sm font-semibold text-slate-900">
                  Business timezone: {draft.timezone}
                </strong>
                <span className="text-xs text-slate-500">
                  Timezone controls meeting scheduling and WhatsApp operating
                  hours.
                </span>
              </div>
              <MaterialButton
                type="button"
                variant="outlined"
                onClick={onOpenProfile}
              >
                Change in Business profile
              </MaterialButton>
            </div>
            <details>
              <summary className="cursor-pointer font-medium">
                Advanced scheduling rules
              </summary>
              <p className="text-sm text-slate-600">
                A 15-minute buffer before and after a 30-minute meeting blocks
                60 minutes of your calendar.
              </p>
              <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
                {numberField(
                  'Buffer before (minutes)',
                  draft.bufferBeforeMinutes,
                  0,
                  120,
                  (value) => {
                    update({ bufferBeforeMinutes: value });
                  },
                )}
                {numberField(
                  'Buffer after (minutes)',
                  draft.bufferAfterMinutes,
                  0,
                  120,
                  (value) => {
                    update({ bufferAfterMinutes: value });
                  },
                )}
                {numberField(
                  'Minimum notice (minutes)',
                  draft.minimumNoticeMinutes,
                  0,
                  43200,
                  (value) => {
                    update({ minimumNoticeMinutes: value });
                  },
                )}
                {numberField(
                  'Book up to (days ahead)',
                  draft.maximumAdvanceDays,
                  1,
                  365,
                  (value) => {
                    update({ maximumAdvanceDays: value });
                  },
                )}
              </div>
            </details>
          </SettingsCard>
          <SettingsCard
            title="Meeting types"
            description="Customers select a meeting type, then an available start time."
          >
            <div className="grid gap-3">
              {draft.meetingTypes.map((type) => (
                <div
                  className="grid gap-2 rounded-xl border border-slate-200 p-3"
                  key={type.id}
                >
                  <label className="settings-v2-field">
                    <span>Meeting name</span>
                    <input
                      className="settings-v2-input"
                      maxLength={100}
                      value={type.name}
                      onChange={(event) => {
                        updateType(type.id, { name: event.target.value });
                      }}
                    />
                  </label>
                  {numberField(
                    'Duration (minutes)',
                    type.durationMinutes,
                    5,
                    480,
                    (value) => {
                      updateType(type.id, { durationMinutes: value });
                    },
                  )}
                  <label className="flex items-center gap-2">
                    <input
                      type="checkbox"
                      checked={type.active}
                      onChange={(event) => {
                        updateType(type.id, { active: event.target.checked });
                      }}
                    />
                    Active for booking
                  </label>
                  <MaterialButton
                    type="button"
                    variant="outlined"
                    onClick={() => {
                      update({
                        meetingTypes: draft.meetingTypes.filter(
                          (item) => item.id !== type.id,
                        ),
                      });
                    }}
                  >
                    Remove meeting type
                  </MaterialButton>
                </div>
              ))}
              {draft.meetingTypes.length < 30 && (
                <MaterialButton
                  type="button"
                  variant="outlined"
                  onClick={() => {
                    update({
                      meetingTypes: [
                        ...draft.meetingTypes,
                        {
                          id: crypto.randomUUID(),
                          name: 'New meeting',
                          durationMinutes: 30,
                          active: true,
                        },
                      ],
                    });
                  }}
                >
                  Add meeting type
                </MaterialButton>
              )}
            </div>
          </SettingsCard>
          <SettingsCard
            title="Weekly working hours"
            description="Choose when customers can request meetings. Days without working hours are closed."
          >
            <div className="flex flex-wrap gap-2 mb-3">
              <MaterialButton
                type="button"
                variant="outlined"
                onClick={() => {
                  update({
                    weeklyHours: draft.weeklyHours.map((day) =>
                      day.weekday >= 1 && day.weekday <= 5
                        ? {
                            ...day,
                            windows: [{ startMinute: 540, endMinute: 1020 }],
                            breaks: [],
                          }
                        : day,
                    ),
                  });
                }}
              >
                Set Mon–Fri 9 AM–5 PM
              </MaterialButton>
              <MaterialButton
                type="button"
                variant="outlined"
                disabled={
                  !draft.weeklyHours.find((day) => day.weekday === 1)?.windows
                    .length
                }
                onClick={() => {
                  const monday = draft.weeklyHours.find(
                    (day) => day.weekday === 1,
                  );
                  if (!monday) return;
                  update({
                    weeklyHours: draft.weeklyHours.map((day) =>
                      day.weekday >= 1 && day.weekday <= 5
                        ? {
                            ...day,
                            windows: structuredClone(monday.windows),
                            breaks: structuredClone(monday.breaks),
                          }
                        : day,
                    ),
                  });
                }}
              >
                Copy Monday to weekdays
              </MaterialButton>
            </div>
            <div className="grid gap-3">
              {draft.weeklyHours.map((day) => (
                <div
                  className="grid gap-3 rounded-xl border border-slate-200 p-3.5 md:grid md:grid-cols-[130px_1fr] md:items-start"
                  key={day.weekday}
                >
                  <div className="md:pt-1">
                    <h3 className="font-semibold text-slate-900">
                      {weekdays[day.weekday]}
                    </h3>
                    <span className="text-xs text-slate-500">
                      {day.windows.length === 0
                        ? 'Closed'
                        : `${String(day.windows.length)} shift${day.windows.length > 1 ? 's' : ''}`}
                    </span>
                  </div>
                  <div className="grid gap-3">
                    <RangeEditor
                      label="Working hours"
                      kind="work"
                      ranges={day.windows}
                      onChange={(windows) => {
                        updateDay(day.weekday, { windows });
                      }}
                    />
                    <RangeEditor
                      label="Break times"
                      kind="break"
                      ranges={day.breaks}
                      onChange={(breaks) => {
                        updateDay(day.weekday, { breaks });
                      }}
                    />
                  </div>
                </div>
              ))}
            </div>
          </SettingsCard>
          <SettingsCard
            title="Closed dates"
            description="Holidays and personal days off; these dates won't offer bookable slots."
          >
            <div className="flex flex-wrap items-end gap-2">
              <label className="settings-v2-field">
                <span>Date</span>
                <input
                  className="settings-v2-input"
                  type="date"
                  value={closedDate}
                  onChange={(event) => {
                    setClosedDate(event.target.value);
                  }}
                />
              </label>
              <MaterialButton
                type="button"
                variant="outlined"
                disabled={
                  !closedDate ||
                  draft.closedDates.includes(closedDate) ||
                  draft.closedDates.length >= 366
                }
                onClick={() => {
                  update({
                    closedDates: [...draft.closedDates, closedDate].sort(),
                  });
                  setClosedDate('');
                }}
              >
                Add closed date
              </MaterialButton>
            </div>
            <ul className="mt-3 grid gap-2">
              {draft.closedDates.map((date) => (
                <li
                  className="flex items-center justify-between gap-3"
                  key={date}
                >
                  <span>{date}</span>
                  <MaterialButton
                    type="button"
                    variant="outlined"
                    onClick={() => {
                      update({
                        closedDates: draft.closedDates.filter(
                          (item) => item !== date,
                        ),
                      });
                    }}
                  >
                    Remove
                  </MaterialButton>
                </li>
              ))}
            </ul>
          </SettingsCard>
        </div>
      </SettingsForm>
    </section>
  );
}
