'use client';

import { MaterialButton, MaterialInput } from '../ui/material-controls';
import { useEffect, useMemo, useState } from 'react';
import { Clock3, Copy, Plus, Trash2 } from 'lucide-react';

import { clinicProfileSchema, type ClinicProfile } from '@clinic/contracts';

import { apiRequest } from '../../lib/api-client';
import {
  copyMondayHours,
  normalizeOpeningHours,
  oneHourAfter,
  openingHoursEqual,
  openingHoursFromProfile,
  settingsWeekdays,
  useStandardClinicHours,
  validateOpeningHours,
  type OpeningHourDraft,
} from './settings-runtime';
import {
  SettingsCard,
  SettingsForm,
  SettingsNotice,
  SettingsSectionHeader,
} from './settings-ui';

export function SettingsClinicHours({
  access,
  onSaved,
  profile,
}: {
  access: { clinicId: string; token: string };
  onSaved: () => void;
  profile: ClinicProfile;
}) {
  const initial = useMemo(() => openingHoursFromProfile(profile), [profile]);
  const [hours, setHours] = useState<OpeningHourDraft[]>(initial);

  useEffect(() => {
    setHours(initial);
  }, [initial]);

  const issues = validateOpeningHours(hours);
  const dirty = !openingHoursEqual(hours, initial);
  const error = issues[0]?.message ?? null;
  const mondayOpen = hours.some(({ weekday }) => weekday === 1);

  function replaceDay(weekday: number, ranges: OpeningHourDraft[]): void {
    setHours((current) =>
      normalizeOpeningHours([
        ...current.filter((range) => range.weekday !== weekday),
        ...ranges,
      ]),
    );
  }

  function updateRange(
    weekday: number,
    rangeIndex: number,
    patch: Partial<OpeningHourDraft>,
  ): void {
    const ranges = hours.filter((range) => range.weekday === weekday);
    replaceDay(
      weekday,
      ranges.map((range, index) =>
        index === rangeIndex ? { ...range, ...patch } : range,
      ),
    );
  }

  return (
    <div className="settings-v2-section">
      <SettingsSectionHeader
        description="Set the general hours patients should be told when they ask if the clinic is open."
        eyebrow="Clinic information"
        title="Clinic hours"
      />

      <SettingsNotice title="Clinic hours do not create appointment slots">
        Doctor schedules decide when appointments can be booked. These hours are
        only the clinic’s general opening information.
      </SettingsNotice>

      <SettingsForm
        dirty={dirty}
        error={error}
        onReset={() => {
          setHours(initial);
        }}
        onSubmit={async () => {
          await apiRequest(
            '/clinics/current/opening-hours',
            clinicProfileSchema,
            {
              ...access,
              body: { openingHours: normalizeOpeningHours(hours) },
              method: 'PUT',
            },
          );
          onSaved();
        }}
      >
        <SettingsCard>
          <div className="settings-v2-hours-toolbar">
            <div>
              <strong>Weekly opening hours</strong>
              <span>Turn on only the days the clinic is normally open.</span>
            </div>
            <div>
              <MaterialButton
                variant="outlined"
                color="secondary"
                className="secondary-button"
                onClick={() => {
                  setHours(useStandardClinicHours([1, 2, 3, 4, 5, 6]));
                }}
                type="button"
              >
                Mon–Sat · 9 AM–5 PM
              </MaterialButton>
              <MaterialButton
                className="plain-button"
                disabled={!mondayOpen}
                onClick={() => {
                  setHours((current) => copyMondayHours(current, [2, 3, 4, 5]));
                }}
                type="button"
              >
                <Copy aria-hidden="true" size={15} /> Copy Monday to Tue–Fri
              </MaterialButton>
            </div>
          </div>

          <div className="settings-v2-hours-list">
            {settingsWeekdays.map(({ label, weekday }) => {
              const ranges = hours
                .filter((range) => range.weekday === weekday)
                .toSorted((left, right) =>
                  left.startLocalTime.localeCompare(right.startLocalTime),
                );
              const dayIssues = issues.filter(
                (issue) => issue.weekday === weekday,
              );
              return (
                <div
                  className={`settings-v2-hours-day${dayIssues.length > 0 ? ' has-error' : ''}`}
                  key={weekday}
                >
                  <div className="settings-v2-hours-day-heading">
                    <label>
                      <MaterialInput
                        checked={ranges.length > 0}
                        type="checkbox"
                        onChange={(event) => {
                          replaceDay(
                            weekday,
                            event.target.checked
                              ? [
                                  {
                                    endLocalTime: '17:00',
                                    startLocalTime: '09:00',
                                    weekday,
                                  },
                                ]
                              : [],
                          );
                        }}
                      />
                      <span>
                        <strong>{label}</strong>
                        <small>{ranges.length > 0 ? 'Open' : 'Closed'}</small>
                      </span>
                    </label>
                  </div>

                  {ranges.length === 0 ? (
                    <div className="settings-v2-hours-closed">
                      <Clock3 aria-hidden="true" size={16} /> Closed
                    </div>
                  ) : (
                    <div className="settings-v2-hours-ranges">
                      {ranges.map((range, rangeIndex) => (
                        <div
                          className="settings-v2-hours-range"
                          key={`${String(weekday)}-${String(rangeIndex)}`}
                        >
                          <label>
                            <span className="sr-only">
                              {label} opening time
                            </span>
                            <MaterialInput
                              aria-label={`${label} opening time ${String(rangeIndex + 1)}`}
                              type="time"
                              value={range.startLocalTime}
                              onChange={(event) => {
                                updateRange(weekday, rangeIndex, {
                                  startLocalTime: event.target.value,
                                });
                              }}
                            />
                          </label>
                          <span>to</span>
                          <label>
                            <span className="sr-only">
                              {label} closing time
                            </span>
                            <MaterialInput
                              aria-label={`${label} closing time ${String(rangeIndex + 1)}`}
                              type="time"
                              value={range.endLocalTime}
                              onChange={(event) => {
                                updateRange(weekday, rangeIndex, {
                                  endLocalTime: event.target.value,
                                });
                              }}
                            />
                          </label>
                          {ranges.length > 1 && (
                            <MaterialButton
                              aria-label={`Remove ${label} time period ${String(rangeIndex + 1)}`}
                              className="settings-v2-icon-button danger"
                              onClick={() => {
                                replaceDay(
                                  weekday,
                                  ranges.filter(
                                    (_, index) => index !== rangeIndex,
                                  ),
                                );
                              }}
                              type="button"
                            >
                              <Trash2 aria-hidden="true" size={15} />
                            </MaterialButton>
                          )}
                        </div>
                      ))}
                      <MaterialButton
                        className="settings-v2-add-period"
                        disabled={
                          hours.length >= 28 ||
                          ranges.at(-1)?.endLocalTime === '23:59'
                        }
                        onClick={() => {
                          const last = ranges.at(-1);
                          const startLocalTime = last?.endLocalTime ?? '09:00';
                          replaceDay(weekday, [
                            ...ranges,
                            {
                              endLocalTime: oneHourAfter(startLocalTime),
                              startLocalTime,
                              weekday,
                            },
                          ]);
                        }}
                        type="button"
                      >
                        <Plus aria-hidden="true" size={15} /> Add another
                        opening period
                      </MaterialButton>
                    </div>
                  )}

                  {dayIssues.length > 0 && (
                    <div className="settings-v2-hours-error" role="alert">
                      {dayIssues.map(({ message }) => message).join(' ')}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </SettingsCard>
      </SettingsForm>
    </div>
  );
}
