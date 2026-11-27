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
import {
  ADVANCE_PRESETS,
  BOOKING_MODE_COPY,
  BookingStatusSummary,
  BUFFER_PRESETS,
  DURATION_PRESETS,
  formatIsoDateFriendly,
  formatMinutesPlain,
  NOTICE_PRESETS,
  PresetChips,
  WeeklyHoursSimpleList,
} from './booking-simple-controls';
import styles from './booking-simple-controls.module.css';

type MeetingType = BusinessBookingPolicy['meetingTypes'][number];
type Draft = UpdateBusinessBookingPolicy;

type State =
  | { status: 'loading' }
  | { status: 'error'; message: string }
  | { status: 'ready'; saved: BusinessBookingPolicy; draft: Draft };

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
      className={`settings-v2-section ${styles.bookingRoot ?? ''}`}
    >
      <header className="settings-v2-card-heading">
        <h2 id="portfolio-booking-title">Availability and meetings</h2>
        <p>
          Choose when customers can book time with you on WhatsApp. No meeting
          link or external calendar account needed.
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
        <div className="grid min-w-0 gap-4">
          <BookingStatusSummary draft={draft} onUpdate={update} />
          <SettingsCard
            title="How customers book"
            description="Choose if WhatsApp bookings confirm right away or wait for your approval."
          >
            <label className="settings-v2-field">
              <span>Booking option</span>
              <select
                className="settings-v2-input"
                value={draft.mode}
                onChange={(event) => {
                  update({ mode: event.target.value as Draft['mode'] });
                }}
              >
                <option value="OWNER_APPROVAL">
                  {BOOKING_MODE_COPY.OWNER_APPROVAL.optionLabel}
                </option>
                <option value="INSTANT">
                  {BOOKING_MODE_COPY.INSTANT.optionLabel}
                </option>
                <option value="REQUEST_ONLY">
                  {BOOKING_MODE_COPY.REQUEST_ONLY.optionLabel}
                </option>
              </select>
            </label>
            <p className={styles.modeHint}>
              {BOOKING_MODE_COPY[draft.mode].explanation}
            </p>
            <div className="flex flex-wrap items-center justify-between gap-3 p-3 rounded-xl bg-slate-50 border border-slate-200">
              <div>
                <strong className="block text-sm font-semibold text-slate-900">
                  Your timezone: {draft.timezone}
                </strong>
                <span className="text-xs text-slate-600">
                  Meeting times and open hours on WhatsApp use this timezone.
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
              <summary
                className={`cursor-pointer font-medium ${styles.ruleSummary ?? ''}`}
              >
                <span>Timing &amp; notice rules (optional)</span>
                <span className={styles.ruleSummaryMeta}>
                  Notice: {formatMinutesPlain(draft.minimumNoticeMinutes)} ·
                  Book up to {String(draft.maximumAdvanceDays)} days ahead
                </span>
              </summary>
              <p className="mt-2 text-sm text-slate-600">
                Set how early customers must book, or add quiet gaps before and
                after meetings.
              </p>
              <div className="mt-3 grid grid-cols-1 gap-4 md:grid-cols-2">
                <div className="grid gap-1">
                  {numberField(
                    `Minimum notice before meeting (${formatMinutesPlain(draft.minimumNoticeMinutes)})`,
                    draft.minimumNoticeMinutes,
                    0,
                    43200,
                    (value) => {
                      update({ minimumNoticeMinutes: value });
                    },
                  )}
                  <PresetChips
                    ariaLabel="Minimum notice presets"
                    options={NOTICE_PRESETS}
                    selectedValue={draft.minimumNoticeMinutes}
                    onSelect={(value) => {
                      update({ minimumNoticeMinutes: value });
                    }}
                  />
                </div>
                <div className="grid gap-1">
                  {numberField(
                    'How far ahead customers can book (days)',
                    draft.maximumAdvanceDays,
                    1,
                    365,
                    (value) => {
                      update({ maximumAdvanceDays: value });
                    },
                  )}
                  <PresetChips
                    ariaLabel="Booking window presets"
                    options={ADVANCE_PRESETS}
                    selectedValue={draft.maximumAdvanceDays}
                    onSelect={(value) => {
                      update({ maximumAdvanceDays: value });
                    }}
                  />
                </div>
                <div className="grid gap-1">
                  {numberField(
                    `Gap before a meeting (${formatMinutesPlain(draft.bufferBeforeMinutes)})`,
                    draft.bufferBeforeMinutes,
                    0,
                    120,
                    (value) => {
                      update({ bufferBeforeMinutes: value });
                    },
                  )}
                  <PresetChips
                    ariaLabel="Gap before presets"
                    options={BUFFER_PRESETS}
                    selectedValue={draft.bufferBeforeMinutes}
                    onSelect={(value) => {
                      update({ bufferBeforeMinutes: value });
                    }}
                  />
                </div>
                <div className="grid gap-1">
                  {numberField(
                    `Gap after a meeting (${formatMinutesPlain(draft.bufferAfterMinutes)})`,
                    draft.bufferAfterMinutes,
                    0,
                    120,
                    (value) => {
                      update({ bufferAfterMinutes: value });
                    },
                  )}
                  <PresetChips
                    ariaLabel="Gap after presets"
                    options={BUFFER_PRESETS}
                    selectedValue={draft.bufferAfterMinutes}
                    onSelect={(value) => {
                      update({ bufferAfterMinutes: value });
                    }}
                  />
                </div>
              </div>
            </details>
          </SettingsCard>
          <SettingsCard
            title="Meeting types"
            description="Add the kinds of calls or meetings customers can pick on WhatsApp."
          >
            <div className="grid min-w-0 gap-3">
              {draft.meetingTypes.length === 0 && (
                <p className="rounded-xl border border-dashed border-slate-300 bg-slate-50 p-3 text-sm text-slate-600">
                  No meeting types yet. Add one below (for example, Consultation
                  or Discovery Call) so customers know what to book.
                </p>
              )}
              {draft.meetingTypes.map((type) => (
                <div className={styles.meetingCard} key={type.id}>
                  <div className={styles.meetingTopRow}>
                    <label className="settings-v2-field">
                      <span>Meeting name</span>
                      <input
                        className="settings-v2-input"
                        maxLength={100}
                        placeholder="e.g. Consultation or Intro call"
                        value={type.name}
                        onChange={(event) => {
                          updateType(type.id, { name: event.target.value });
                        }}
                      />
                    </label>
                    <div className="grid gap-1">
                      {numberField(
                        `Length (${formatMinutesPlain(type.durationMinutes)})`,
                        type.durationMinutes,
                        5,
                        480,
                        (value) => {
                          updateType(type.id, { durationMinutes: value });
                        },
                      )}
                      <PresetChips
                        ariaLabel={`${type.name || 'Meeting'} duration presets`}
                        options={DURATION_PRESETS}
                        selectedValue={type.durationMinutes}
                        onSelect={(value) => {
                          updateType(type.id, { durationMinutes: value });
                        }}
                      />
                    </div>
                  </div>
                  <div className={styles.meetingFooter}>
                    <label className="flex items-center gap-2 text-sm font-medium text-slate-700">
                      <input
                        type="checkbox"
                        checked={type.active}
                        onChange={(event) => {
                          updateType(type.id, { active: event.target.checked });
                        }}
                      />
                      Show on WhatsApp so customers can book this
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
                      Remove
                    </MaterialButton>
                  </div>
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
                          name: 'Consultation',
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
            description="Turn on the days you take meetings. Closed days will not offer times on WhatsApp."
          >
            <WeeklyHoursSimpleList
              weeklyHours={draft.weeklyHours}
              onChange={(weeklyHours) => {
                update({ weeklyHours });
              }}
            />
          </SettingsCard>
          <SettingsCard
            title="Holidays & days off"
            description="Block dates when you are away so customers cannot pick them."
          >
            <div className="flex flex-wrap items-end gap-2">
              <label className="settings-v2-field">
                <span>Pick a date</span>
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
                Block this date
              </MaterialButton>
            </div>
            {draft.closedDates.length === 0 ? (
              <p className="mt-2 text-sm text-slate-600">
                No days off blocked yet.
              </p>
            ) : (
              <ul className="mt-3 grid gap-2">
                {draft.closedDates.map((date) => (
                  <li
                    className="flex items-center justify-between gap-3 rounded-lg border border-slate-200 px-3 py-2"
                    key={date}
                  >
                    <span className="text-sm font-medium text-slate-800">
                      {formatIsoDateFriendly(date)}
                    </span>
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
            )}
          </SettingsCard>
        </div>
      </SettingsForm>
    </section>
  );
}
