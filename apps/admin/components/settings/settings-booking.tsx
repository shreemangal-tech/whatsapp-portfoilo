'use client';

import {
  MaterialButton,
  MaterialInput,
  MaterialSelect,
} from '../ui/material-controls';
import { useEffect, useState } from 'react';
import { CheckCircle2, MessageSquareText } from 'lucide-react';

import {
  clinicProfileSchema,
  type ClinicMessageCapabilities,
  type ClinicProfile,
  type ClinicRole,
} from '@clinic/contracts';

import { apiRequest } from '../../lib/api-client';
import {
  bookingHorizonPresets,
  formatLeadTime,
  leadTimePresets,
  type SettingsSection,
} from './settings-runtime';
import {
  SettingsCard,
  SettingsField,
  SettingsForm,
  SettingsNotice,
  SettingsSectionHeader,
  SettingsToggle,
} from './settings-ui';

export function SettingsBooking({
  access,
  clinicRole,
  messageCapabilities,
  onNavigate,
  onSaved,
  profile,
  remindersEnabled,
}: {
  access: { clinicId: string; token: string };
  clinicRole: ClinicRole;
  messageCapabilities: ClinicMessageCapabilities;
  onNavigate: (section: SettingsSection) => void;
  onSaved: () => void;
  profile: ClinicProfile;
  remindersEnabled: boolean;
}) {
  const [horizon, setHorizon] = useState(
    String(profile.defaultBookingHorizonDays),
  );
  const [lead, setLead] = useState(String(profile.defaultLeadTimeMinutes));
  const [customLead, setCustomLead] = useState(
    !leadTimePresets.some(
      ({ value }) => value === profile.defaultLeadTimeMinutes,
    ),
  );
  const [reminder24, setReminder24] = useState(profile.reminder24HourEnabled);
  const [reminder2, setReminder2] = useState(profile.reminder2HourEnabled);

  useEffect(() => {
    setHorizon(String(profile.defaultBookingHorizonDays));
    setLead(String(profile.defaultLeadTimeMinutes));
    setCustomLead(
      !leadTimePresets.some(
        ({ value }) => value === profile.defaultLeadTimeMinutes,
      ),
    );
    setReminder24(profile.reminder24HourEnabled);
    setReminder2(profile.reminder2HourEnabled);
  }, [profile]);

  const horizonNumber = Number(horizon);
  const leadNumber = Number(lead);
  const dirty =
    horizonNumber !== profile.defaultBookingHorizonDays ||
    leadNumber !== profile.defaultLeadTimeMinutes ||
    reminder24 !== profile.reminder24HourEnabled ||
    reminder2 !== profile.reminder2HourEnabled;
  const error = bookingValidationError(horizonNumber, leadNumber);
  const reminderReady = remindersEnabled && messageCapabilities.reminderReady;
  const confirmationReady = messageCapabilities.appointmentConfirmationReady;
  const staffFollowUpReady = messageCapabilities.staffFollowUpReady;

  function reset(): void {
    setHorizon(String(profile.defaultBookingHorizonDays));
    setLead(String(profile.defaultLeadTimeMinutes));
    setCustomLead(
      !leadTimePresets.some(
        ({ value }) => value === profile.defaultLeadTimeMinutes,
      ),
    );
    setReminder24(profile.reminder24HourEnabled);
    setReminder2(profile.reminder2HourEnabled);
  }

  return (
    <div className="settings-v2-section">
      <SettingsSectionHeader
        description="Choose how patients can book and which optional appointment reminders they receive."
        eyebrow="Appointments"
        title="Booking & messages"
      />

      <SettingsForm
        dirty={dirty}
        error={error}
        onReset={reset}
        onSubmit={async () => {
          await apiRequest('/clinics/current', clinicProfileSchema, {
            ...access,
            body: {
              defaultBookingHorizonDays: horizonNumber,
              defaultLeadTimeMinutes: leadNumber,
              reminder24HourEnabled: reminder24,
              reminder2HourEnabled: reminder2,
            },
            method: 'PATCH',
          });
          onSaved();
        }}
      >
        <SettingsCard
          description="These limits apply when patients book through WhatsApp and when staff look for available times."
          title="Booking limits"
        >
          <div className="settings-v2-booking-rule">
            <div>
              <strong>How far ahead can patients book?</strong>
              <span>
                Example: 30 days means patients can choose dates up to 30 days
                from today.
              </span>
            </div>
            <div className="settings-v2-number-with-unit clinic-field-frame">
              <MaterialInput
                aria-label="How many days ahead patients can book"
                max={365}
                min={1}
                type="number"
                value={horizon}
                onChange={(event) => {
                  setHorizon(event.target.value);
                }}
              />
              <span>days</span>
            </div>
          </div>
          <div
            className="settings-v2-preset-row"
            aria-label="Common booking ranges"
          >
            {bookingHorizonPresets.map((days) => (
              <MaterialButton
                className={horizonNumber === days ? 'active' : ''}
                key={days}
                onClick={() => {
                  setHorizon(String(days));
                }}
                type="button"
              >
                {days} days
              </MaterialButton>
            ))}
          </div>

          <div className="settings-v2-booking-rule">
            <div>
              <strong>
                How much notice is required before an appointment?
              </strong>
              <span>
                Use this to stop patients from booking too close to the
                appointment time.
              </span>
            </div>
            <MaterialSelect
              aria-label="Minimum booking notice"
              value={customLead ? 'custom' : lead}
              onChange={(event) => {
                if (event.target.value === 'custom') {
                  setCustomLead(true);
                  return;
                }
                setCustomLead(false);
                setLead(event.target.value);
              }}
            >
              {leadTimePresets.map((option) => (
                <option key={option.value} value={String(option.value)}>
                  {option.label}
                </option>
              ))}
              <option value="custom">Custom</option>
            </MaterialSelect>
          </div>
          {customLead && (
            <div className="settings-v2-custom-lead">
              <SettingsField
                required
                help={`Current rule: ${Number.isFinite(leadNumber) ? formatLeadTime(leadNumber) : 'Enter a value'}. Maximum 10,080 minutes (7 days).`}
                label="Custom notice in minutes"
                max={10_080}
                min={0}
                type="number"
                value={lead}
                onChange={setLead}
              />
            </div>
          )}
        </SettingsCard>

        <SettingsCard
          description="Booking, reschedule and cancellation confirmations are part of the appointment workflow and stay on automatically."
          title="Patient messages"
        >
          {!confirmationReady && (
            <SettingsNotice
              title="Proactive appointment links need setup"
              tone="attention"
            >
              <p>
                Links can be sent during an active WhatsApp conversation. An
                approved appointment-confirmation message is required when
                reception books for a patient outside the 24-hour reply window.
              </p>
              {clinicRole === 'OWNER' && (
                <MaterialButton
                  className="plain-button"
                  onClick={() => {
                    onNavigate('whatsapp');
                  }}
                  type="button"
                >
                  Open WhatsApp settings
                </MaterialButton>
              )}
            </SettingsNotice>
          )}
          <div className="settings-v2-always-on-list">
            {[
              ['Booking confirmation', 'Sent after a patient books.'],
              [
                'Reschedule confirmation',
                'Sent after an appointment time changes.',
              ],
              [
                'Cancellation confirmation',
                'Sent after an appointment is cancelled.',
              ],
            ].map(([label, text]) => (
              <div key={label}>
                <CheckCircle2 aria-hidden="true" size={18} />
                <span>
                  <strong>{label}</strong>
                  <small>{text}</small>
                </span>
                <b>Always on</b>
              </div>
            ))}
          </div>

          {!remindersEnabled ? (
            <SettingsNotice
              title="Appointment reminders are not included in this plan"
              tone="attention"
            >
              <p>
                A Platform Owner must assign a plan with WhatsApp reminders
                before these schedules can be enabled.
              </p>
            </SettingsNotice>
          ) : !reminderReady ? (
            <SettingsNotice
              title="Appointment reminders are not ready yet"
              tone="attention"
            >
              <p>
                The clinic can still confirm bookings normally. The optional
                24-hour and 2-hour reminders will become available after the
                reminder message is ready.
              </p>
              {clinicRole === 'OWNER' && (
                <MaterialButton
                  className="plain-button"
                  onClick={() => {
                    onNavigate('whatsapp');
                  }}
                  type="button"
                >
                  Open WhatsApp settings
                </MaterialButton>
              )}
            </SettingsNotice>
          ) : null}

          <div className="settings-v2-reminder-list">
            <SettingsToggle
              checked={reminder24}
              description="Send one reminder approximately one day before the appointment."
              disabled={(!remindersEnabled || !reminderReady) && !reminder24}
              label="24-hour reminder"
              onChange={setReminder24}
              status={
                reminderReady
                  ? 'Available'
                  : !remindersEnabled
                    ? reminder24
                      ? 'On · not included in plan'
                      : 'Not included in plan'
                    : reminder24
                      ? 'On · setup needs attention'
                      : 'Not ready'
              }
            />
            <SettingsToggle
              checked={reminder2}
              description="Send a final reminder approximately two hours before the appointment."
              disabled={(!remindersEnabled || !reminderReady) && !reminder2}
              label="2-hour reminder"
              onChange={setReminder2}
              status={
                reminderReady
                  ? 'Available'
                  : !remindersEnabled
                    ? reminder2
                      ? 'On · not included in plan'
                      : 'Not included in plan'
                    : reminder2
                      ? 'On · setup needs attention'
                      : 'Not ready'
              }
            />
          </div>
        </SettingsCard>

        <SettingsCard>
          <div className="settings-v2-follow-up-status">
            <MessageSquareText aria-hidden="true" size={19} />
            <div>
              <strong>Staff follow-up after 24 hours</strong>
              <span>
                {staffFollowUpReady
                  ? 'Ready. Staff can use the approved starting message from Inbox when normal WhatsApp replies are closed.'
                  : 'Not ready yet. Staff will not be able to start a new WhatsApp conversation after the 24-hour reply window closes.'}
              </span>
            </div>
            <b className={staffFollowUpReady ? 'ready' : 'attention'}>
              {staffFollowUpReady ? 'Ready' : 'Needs setup'}
            </b>
            {clinicRole === 'OWNER' && !staffFollowUpReady && (
              <MaterialButton
                variant="outlined"
                color="secondary"
                className="secondary-button"
                onClick={() => {
                  onNavigate('whatsapp');
                }}
                type="button"
              >
                Check WhatsApp
              </MaterialButton>
            )}
          </div>
        </SettingsCard>
      </SettingsForm>
    </div>
  );
}

function bookingValidationError(horizon: number, lead: number): string | null {
  if (!Number.isInteger(horizon) || horizon < 1 || horizon > 365) {
    return 'Choose a booking range from 1 to 365 days.';
  }
  if (!Number.isInteger(lead) || lead < 0 || lead > 10_080) {
    return 'Choose a booking notice from 0 to 10,080 minutes.';
  }
  return null;
}
