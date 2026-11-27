'use client';

import { CheckCircle2, CircleAlert, PauseCircle, Sparkles } from 'lucide-react';
import {
  hasInvalidBookingNoticeWindow,
  longestBookableShiftMinutes,
  type UpdateBusinessBookingPolicy,
} from '@clinic/contracts';
import { MaterialButton } from '../ui/material-controls';
import styles from './booking-simple-controls.module.css';

type WorkingDay = UpdateBusinessBookingPolicy['weeklyHours'][number];
type TimeRange = WorkingDay['windows'][number];
type MeetingType = UpdateBusinessBookingPolicy['meetingTypes'][number];
type BookingMode = UpdateBusinessBookingPolicy['mode'];

export const ORDERED_WEEKDAYS = [1, 2, 3, 4, 5, 6, 0] as const;

export const WEEKDAY_NAMES = [
  'Sunday',
  'Monday',
  'Tuesday',
  'Wednesday',
  'Thursday',
  'Friday',
  'Saturday',
] as const;

const WEEKDAY_SHORT = [
  'Sun',
  'Mon',
  'Tue',
  'Wed',
  'Thu',
  'Fri',
  'Sat',
] as const;

function cx(...parts: (string | false | undefined)[]): string {
  return parts.filter(Boolean).join(' ');
}

function weekdayName(weekday: number): string {
  return WEEKDAY_NAMES[weekday] ?? 'Day';
}

export const BOOKING_MODE_COPY: Record<
  BookingMode,
  { optionLabel: string; shortLabel: string; explanation: string }
> = {
  OWNER_APPROVAL: {
    optionLabel: 'Approve each request manually',
    shortLabel: 'Owner approves every request',
    explanation:
      'Best if you want final say. Customers pick a time on WhatsApp, and it waits for you to tap Approve.',
  },
  INSTANT: {
    optionLabel: 'Confirm automatically when free',
    shortLabel: 'Instant confirmation',
    explanation:
      'Customers get confirmed right away for any free slot within your open hours.',
  },
  REQUEST_ONLY: {
    optionLabel: 'Bookings off — inquiries only',
    shortLabel: 'Bookings paused (inquiries only)',
    explanation:
      'Customers cannot pick meeting times on WhatsApp. They can leave an inquiry instead.',
  },
};

export const NOTICE_PRESETS = [
  { value: 0, label: 'No notice' },
  { value: 30, label: '30 min' },
  { value: 60, label: '1 hour' },
  { value: 120, label: '2 hours' },
  { value: 1440, label: '1 day' },
];

export const BUFFER_PRESETS = [
  { value: 0, label: 'No gap' },
  { value: 15, label: '15 min' },
  { value: 30, label: '30 min' },
];

export const ADVANCE_PRESETS = [
  { value: 7, label: '7 days' },
  { value: 30, label: '30 days' },
  { value: 60, label: '60 days' },
  { value: 90, label: '90 days' },
];

export const DURATION_PRESETS = [
  { value: 15, label: '15 min' },
  { value: 30, label: '30 min' },
  { value: 45, label: '45 min' },
  { value: 60, label: '1 hour' },
];

const quarterHourOptions = Array.from({ length: 97 }, (_, index) => index * 15);

/** Formats an ISO calendar date like 2026-12-25 into Fri, Dec 25, 2026. */
export function formatIsoDateFriendly(isoDate: string): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(isoDate);
  if (!match) return isoDate;
  const date = new Date(
    Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3])),
  );
  if (Number.isNaN(date.getTime())) return isoDate;
  return new Intl.DateTimeFormat('en-US', {
    timeZone: 'UTC',
    weekday: 'short',
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  }).format(date);
}

/** Formats minutes from midnight into clear 12-hour AM/PM clock text. */
export function formatClock12h(minute: number): string {
  if (minute <= 0) return '12:00 AM';
  if (minute >= 1440) return '12:00 AM (next day)';
  const hours24 = Math.floor(minute / 60);
  const mins = minute % 60;
  const period = hours24 >= 12 ? 'PM' : 'AM';
  const hours12 = hours24 % 12 || 12;
  return `${String(hours12)}:${String(mins).padStart(2, '0')} ${period}`;
}

/** Formats minutes into everyday duration copy such as "1 hour" or "1 day". */
export function formatMinutesPlain(minutes: number): string {
  if (minutes <= 0) return 'None';
  if (minutes % 1440 === 0) {
    const days = minutes / 1440;
    return `${String(days)} day${days > 1 ? 's' : ''}`;
  }
  if (minutes % 60 === 0) {
    const hours = minutes / 60;
    return `${String(hours)} hour${hours > 1 ? 's' : ''}`;
  }
  if (minutes > 60) {
    return `${String(Math.floor(minutes / 60))} hr ${String(minutes % 60)} min`;
  }
  return `${String(minutes)} min`;
}

function defaultBreakInside(windows: TimeRange[]): TimeRange | null {
  const first = windows[0];
  if (!first) return null;
  const span = first.endMinute - first.startMinute;
  if (span < 30) return null;
  if (first.startMinute <= 780 && first.endMinute >= 840) {
    return { startMinute: 780, endMinute: 840 };
  }
  const mid = Math.floor((first.startMinute + first.endMinute) / 30) * 15;
  const start = Math.max(
    first.startMinute,
    Math.min(first.endMinute - 30, mid),
  );
  return { startMinute: start, endMinute: start + 30 };
}

export function isBreakInsideWindows(
  item: TimeRange,
  windows: TimeRange[],
): boolean {
  return windows.some(
    (w) => item.startMinute >= w.startMinute && item.endMinute <= w.endMinute,
  );
}

function createId(): string {
  return globalThis.crypto.randomUUID();
}

export function applyPresetSchedule(
  weeklyHours: WorkingDay[],
  weekdaysIncluded: readonly number[],
  window: TimeRange | null,
): WorkingDay[] {
  return weeklyHours.map((day) => ({
    ...day,
    windows:
      window && weekdaysIncluded.includes(day.weekday) ? [{ ...window }] : [],
    breaks: [],
  }));
}

function summarizeOpenDays(weeklyHours: WorkingDay[]): string {
  const open = ORDERED_WEEKDAYS.filter((dayNum) =>
    weeklyHours.some((d) => d.weekday === dayNum && d.windows.length > 0),
  );
  if (open.length === 0) return 'No open days';
  if (open.length === 5 && open.every((d) => d >= 1 && d <= 5))
    return 'Mon–Fri';
  if (open.length === 6 && open.every((d) => d >= 1 && d <= 6))
    return 'Mon–Sat';
  if (open.length === 7) return 'Every day';
  return open.map((d) => WEEKDAY_SHORT[d]).join(', ');
}

export function PresetChips({
  ariaLabel,
  onSelect,
  options,
  selectedValue,
}: {
  ariaLabel: string;
  onSelect: (value: number) => void;
  options: readonly { value: number; label: string }[];
  selectedValue: number;
}) {
  return (
    <div className={styles.chipRow} role="group" aria-label={ariaLabel}>
      {options.map((option) => {
        const active = selectedValue === option.value;
        return (
          <button
            key={option.value}
            type="button"
            aria-pressed={active}
            className={cx(styles.presetChip, active && styles.selected)}
            onClick={() => {
              onSelect(option.value);
            }}
          >
            {option.label}
          </button>
        );
      })}
    </div>
  );
}

/** Shows whether customers can book right now and offers 1-click quick setup. */
export function BookingStatusSummary({
  draft,
  onUpdate,
}: {
  draft: UpdateBusinessBookingPolicy;
  onUpdate: (patch: Partial<UpdateBusinessBookingPolicy>) => void;
}) {
  const activeTypes = draft.meetingTypes.filter(
    (type) => type.active && type.name.trim().length > 0,
  );
  const openDays = draft.weeklyHours.filter((day) => day.windows.length > 0);
  const longestWindow = longestBookableShiftMinutes(draft.weeklyHours);
  const shortestDuration = activeTypes.reduce(
    (min, type) => (type.durationMinutes < min ? type.durationMinutes : min),
    Number.POSITIVE_INFINITY,
  );
  const requiredWindow =
    shortestDuration === Number.POSITIVE_INFINITY
      ? 0
      : draft.bufferBeforeMinutes + shortestDuration + draft.bufferAfterMinutes;
  const brokenDay = draft.weeklyHours.find((day) =>
    day.breaks.some((b) => !isBreakInsideWindows(b, day.windows)),
  );
  const invalidNoticeWindow = hasInvalidBookingNoticeWindow(draft);

  const missingTypes = activeTypes.length === 0;
  const missingHours = openDays.length === 0;
  const windowTooShort =
    !missingTypes && !missingHours && longestWindow < requiredWindow;

  let tone: 'ready' | 'attention' | 'off' = 'ready';
  let pill = 'Ready for WhatsApp bookings';
  let heading = 'Customers can check your open times and book on WhatsApp';
  let detail =
    draft.mode === 'INSTANT'
      ? 'Free slots confirm automatically in your calendar.'
      : 'Customers request a free time slot and wait for your approval in Calendar.';

  if (brokenDay) {
    tone = 'attention';
    pill = 'Fix needed before saving';
    heading = `Check your break on ${weekdayName(brokenDay.weekday)}`;
    detail =
      'A break must sit inside that day’s open hours. Adjust or remove the break below.';
  } else if (draft.mode === 'REQUEST_ONLY') {
    tone = 'off';
    pill = 'Bookings paused';
    heading = 'Inquiries only — calendar booking is turned off';
    detail =
      'Customers who ask to book will be asked for an inquiry instead of seeing calendar slots.';
  } else if (missingTypes || missingHours) {
    tone = 'attention';
    pill = 'Setup needed';
    heading =
      missingTypes && missingHours
        ? 'Customers cannot book until you add a meeting type and open days'
        : missingTypes
          ? 'Add at least 1 active meeting type below'
          : 'Turn on at least 1 open day below';
    detail =
      'Use Quick setup to fill in standard Monday–Friday hours and a 30-minute meeting, then adjust anything you want.';
  } else if (invalidNoticeWindow) {
    tone = 'attention';
    pill = 'Notice window invalid';
    heading = 'Minimum notice is longer than your booking window';
    detail =
      'Lower minimum notice or increase how far ahead customers can book under Timing & notice rules.';
  } else if (windowTooShort) {
    tone = 'attention';
    pill = 'Open hours too short';
    heading = 'No open shift is long enough for your shortest meeting';
    detail = `At least ${String(requiredWindow)} minutes are needed in one shift (including buffers and excluding breaks). Extend an open day or shorten breaks/buffers below.`;
  }

  function applyQuickSetup() {
    const nextTypes: MeetingType[] = missingTypes
      ? [
          ...draft.meetingTypes,
          {
            id: createId(),
            name: 'Consultation',
            durationMinutes: 30,
            active: true,
          },
        ]
      : draft.meetingTypes;
    const nextHours = missingHours
      ? applyPresetSchedule(draft.weeklyHours, [1, 2, 3, 4, 5], {
          startMinute: 540,
          endMinute: 1020,
        })
      : draft.weeklyHours;
    onUpdate({ meetingTypes: nextTypes, weeklyHours: nextHours });
  }

  return (
    <section
      className={cx(styles.statusBanner, styles[tone])}
      aria-label="WhatsApp booking status"
    >
      <div className={styles.statusTop}>
        <div className={styles.statusCopy}>
          <span className={cx(styles.statusPill, styles[tone])}>
            {tone === 'ready' ? (
              <CheckCircle2 size={14} aria-hidden="true" />
            ) : tone === 'off' ? (
              <PauseCircle size={14} aria-hidden="true" />
            ) : (
              <CircleAlert size={14} aria-hidden="true" />
            )}
            {pill}
          </span>
          <h3 className={styles.statusHeading}>{heading}</h3>
          <p className={styles.statusText}>{detail}</p>
        </div>
        {draft.mode !== 'REQUEST_ONLY' && (missingTypes || missingHours) && (
          <MaterialButton
            type="button"
            variant="contained"
            onClick={applyQuickSetup}
          >
            <Sparkles size={15} aria-hidden="true" />{' '}
            {missingTypes && missingHours
              ? 'Quick setup (30-min + Mon–Fri 9–5)'
              : missingTypes
                ? 'Add 30-min Consultation'
                : 'Open Mon–Fri, 9 AM–5 PM'}
          </MaterialButton>
        )}
      </div>

      {tone === 'ready' && (
        <div
          className={styles.previewBox}
          aria-label="Customer preview summary"
        >
          <span className={styles.previewLabel}>
            What customers see on WhatsApp
          </span>
          <ul className={styles.previewList}>
            <li>
              <strong>Meeting options:</strong>{' '}
              {activeTypes
                .map(
                  (t) =>
                    `${t.name.trim()} (${formatMinutesPlain(t.durationMinutes)})`,
                )
                .join(' · ')}
            </li>
            <li>
              <strong>Schedule:</strong> {summarizeOpenDays(draft.weeklyHours)}{' '}
              · Book up to {String(draft.maximumAdvanceDays)} days ahead ·{' '}
              {BOOKING_MODE_COPY[draft.mode].shortLabel}
            </li>
          </ul>
        </div>
      )}
    </section>
  );
}

/** 12-hour AM/PM select rows for working hours and optional breaks. */
function ClockSelect({
  ariaLabel,
  extraMinutes,
  isEnd = false,
  onChange,
  value,
}: {
  ariaLabel: string;
  extraMinutes: number[];
  isEnd?: boolean;
  onChange: (minute: number) => void;
  value: number;
}) {
  const options = Array.from(
    new Set([
      ...quarterHourOptions.filter((minute) =>
        isEnd ? minute > 0 : minute < 1440,
      ),
      ...extraMinutes.filter((minute) => (isEnd ? minute > 0 : minute < 1440)),
      value,
    ]),
  ).sort((a, b) => a - b);

  return (
    <select
      aria-label={ariaLabel}
      className={styles.rangeSelect}
      value={value}
      onChange={(event) => {
        onChange(Number(event.target.value));
      }}
    >
      {options.map((minute) => (
        <option key={minute} value={minute}>
          {formatClock12h(minute)}
        </option>
      ))}
    </select>
  );
}

/** Simple Monday–Sunday availability editor using 12-hour AM/PM times. */
export function WeeklyHoursSimpleList({
  weeklyHours,
  onChange,
}: {
  weeklyHours: WorkingDay[];
  onChange: (weeklyHours: WorkingDay[]) => void;
}) {
  function updateDay(weekday: number, nextDay: WorkingDay) {
    onChange(
      weeklyHours.map((day) => (day.weekday === weekday ? nextDay : day)),
    );
  }

  const monday = weeklyHours.find((day) => day.weekday === 1);
  const mondayHasHours = (monday?.windows.length ?? 0) > 0;

  return (
    <div className="grid gap-3">
      <div className={styles.presetToolbar}>
        <div className={styles.presetToolbarLabel}>
          <strong>Quick schedule presets</strong>
          <span>Fill common hours in one click, then fine-tune any day.</span>
        </div>
        <div className={styles.chipRow}>
          <button
            type="button"
            className={styles.presetChip}
            onClick={() => {
              onChange(
                applyPresetSchedule(weeklyHours, [1, 2, 3, 4, 5], {
                  startMinute: 540,
                  endMinute: 1020,
                }),
              );
            }}
          >
            Mon–Fri, 9 AM–5 PM
          </button>
          <button
            type="button"
            className={styles.presetChip}
            onClick={() => {
              onChange(
                applyPresetSchedule(weeklyHours, [1, 2, 3, 4, 5, 6], {
                  startMinute: 600,
                  endMinute: 1080,
                }),
              );
            }}
          >
            Mon–Sat, 10 AM–6 PM
          </button>
          {mondayHasHours && monday && (
            <button
              type="button"
              className={styles.presetChip}
              onClick={() => {
                onChange(
                  weeklyHours.map((day) =>
                    day.weekday >= 2 && day.weekday <= 5
                      ? {
                          ...day,
                          windows: monday.windows.map((w) => ({ ...w })),
                          breaks: monday.breaks.map((b) => ({ ...b })),
                        }
                      : day,
                  ),
                );
              }}
            >
              Copy Monday to Tue–Fri
            </button>
          )}
          <button
            type="button"
            className={styles.presetChip}
            onClick={() => {
              onChange(applyPresetSchedule(weeklyHours, [], null));
            }}
          >
            Close all days
          </button>
        </div>
      </div>

      <div className={styles.dayList}>
        {ORDERED_WEEKDAYS.map((weekday) => {
          const day = weeklyHours.find((item) => item.weekday === weekday) ?? {
            weekday,
            windows: [],
            breaks: [],
          };
          const dayName = weekdayName(weekday);
          const isOpen = day.windows.length > 0;
          const badBreak = day.breaks.some(
            (b) => !isBreakInsideWindows(b, day.windows),
          );
          const dayExtraMinutes = [...day.windows, ...day.breaks].flatMap(
            (r) => [r.startMinute, r.endMinute],
          );

          return (
            <div
              key={weekday}
              className={cx(
                styles.dayRow,
                !isOpen && styles.closed,
                badBreak && styles.hasError,
              )}
            >
              <label className={styles.dayToggle}>
                <input
                  type="checkbox"
                  aria-label={`Open on ${dayName}`}
                  checked={isOpen}
                  onChange={(event) => {
                    updateDay(
                      weekday,
                      event.target.checked
                        ? {
                            weekday,
                            windows: [{ startMinute: 540, endMinute: 1020 }],
                            breaks: [],
                          }
                        : { weekday, windows: [], breaks: [] },
                    );
                  }}
                />
                <span className={styles.dayToggleText}>
                  <strong>{dayName}</strong>
                  <small>
                    {isOpen
                      ? day.windows
                          .map(
                            (w) =>
                              `${formatClock12h(w.startMinute)}–${formatClock12h(w.endMinute)}`,
                          )
                          .join(', ')
                      : 'Closed'}
                  </small>
                </span>
              </label>

              {!isOpen ? (
                <div className={styles.dayClosedNote}>
                  Closed — turn on to accept meetings on {dayName}.
                </div>
              ) : (
                <div className={styles.dayEditors}>
                  {day.windows.map((window, index) => (
                    <div
                      className={styles.rangeRow}
                      key={`${String(weekday)}-win-${String(index)}`}
                    >
                      <ClockSelect
                        ariaLabel={`${dayName} start time ${String(index + 1)}`}
                        extraMinutes={dayExtraMinutes}
                        value={window.startMinute}
                        onChange={(startMinute) => {
                          const endMinute =
                            startMinute < window.endMinute
                              ? window.endMinute
                              : Math.min(1440, startMinute + 60);
                          updateDay(weekday, {
                            ...day,
                            windows: day.windows.map((item, idx) =>
                              idx === index ? { startMinute, endMinute } : item,
                            ),
                          });
                        }}
                      />
                      <span className={styles.rangeSeparator}>to</span>
                      <ClockSelect
                        ariaLabel={`${dayName} end time ${String(index + 1)}`}
                        extraMinutes={dayExtraMinutes}
                        isEnd
                        value={window.endMinute}
                        onChange={(endMinute) => {
                          const startMinute =
                            window.startMinute < endMinute
                              ? window.startMinute
                              : Math.max(0, endMinute - 60);
                          updateDay(weekday, {
                            ...day,
                            windows: day.windows.map((item, idx) =>
                              idx === index ? { startMinute, endMinute } : item,
                            ),
                          });
                        }}
                      />
                      <MaterialButton
                        type="button"
                        variant="outlined"
                        onClick={() => {
                          const nextWindows = day.windows.filter(
                            (_, idx) => idx !== index,
                          );
                          updateDay(weekday, {
                            ...day,
                            windows: nextWindows,
                            breaks: nextWindows.length === 0 ? [] : day.breaks,
                          });
                        }}
                      >
                        Remove
                      </MaterialButton>
                    </div>
                  ))}

                  {day.breaks.length > 0 && (
                    <div className={styles.breakBlock}>
                      <span className={styles.breakTitle}>
                        Breaks (customers cannot book during breaks)
                      </span>
                      {day.breaks.map((pause, index) => (
                        <div
                          className={styles.rangeRow}
                          key={`${String(weekday)}-brk-${String(index)}`}
                        >
                          <ClockSelect
                            ariaLabel={`${dayName} break start ${String(index + 1)}`}
                            extraMinutes={dayExtraMinutes}
                            value={pause.startMinute}
                            onChange={(startMinute) => {
                              const endMinute =
                                startMinute < pause.endMinute
                                  ? pause.endMinute
                                  : Math.min(1440, startMinute + 30);
                              updateDay(weekday, {
                                ...day,
                                breaks: day.breaks.map((item, idx) =>
                                  idx === index
                                    ? { startMinute, endMinute }
                                    : item,
                                ),
                              });
                            }}
                          />
                          <span className={styles.rangeSeparator}>to</span>
                          <ClockSelect
                            ariaLabel={`${dayName} break end ${String(index + 1)}`}
                            extraMinutes={dayExtraMinutes}
                            isEnd
                            value={pause.endMinute}
                            onChange={(endMinute) => {
                              const startMinute =
                                pause.startMinute < endMinute
                                  ? pause.startMinute
                                  : Math.max(0, endMinute - 30);
                              updateDay(weekday, {
                                ...day,
                                breaks: day.breaks.map((item, idx) =>
                                  idx === index
                                    ? { startMinute, endMinute }
                                    : item,
                                ),
                              });
                            }}
                          />
                          <MaterialButton
                            type="button"
                            variant="outlined"
                            onClick={() => {
                              updateDay(weekday, {
                                ...day,
                                breaks: day.breaks.filter(
                                  (_, idx) => idx !== index,
                                ),
                              });
                            }}
                          >
                            Remove break
                          </MaterialButton>
                        </div>
                      ))}
                    </div>
                  )}

                  {badBreak && (
                    <p className={styles.dayWarning} role="alert">
                      Each break must be inside {dayName}’s open hours.
                    </p>
                  )}

                  <div className={styles.dayActions}>
                    {day.windows.length < 6 && (
                      <button
                        type="button"
                        className={styles.linkButton}
                        onClick={() => {
                          const lastEnd = day.windows.at(-1)?.endMinute ?? 1020;
                          const start = Math.min(1380, lastEnd + 60);
                          const end = Math.min(1440, start + 120);
                          if (start < end) {
                            updateDay(weekday, {
                              ...day,
                              windows: [
                                ...day.windows,
                                { startMinute: start, endMinute: end },
                              ],
                            });
                          }
                        }}
                      >
                        + Add split hours
                      </button>
                    )}
                    {day.breaks.length < 6 && (
                      <button
                        type="button"
                        className={styles.linkButton}
                        onClick={() => {
                          const nextBreak = defaultBreakInside(day.windows);
                          if (!nextBreak) return;
                          updateDay(weekday, {
                            ...day,
                            breaks: [...day.breaks, nextBreak],
                          });
                        }}
                      >
                        + Add lunch / break
                      </button>
                    )}
                  </div>
                </div>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}
