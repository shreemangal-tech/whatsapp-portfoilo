'use client';

import { useEffect, useMemo, useState } from 'react';

import { clinicProfileSchema, type ClinicProfile } from '@clinic/contracts';

import { apiRequest } from '../../lib/api-client';
import { CurrencySelect, TimezoneSelect } from '../timezone-select';
import {
  buildClinicProfilePatch,
  clinicCountryOptions,
  clinicProfileDraftError,
  profileDraft,
} from './settings-runtime';
import {
  SettingsCard,
  SettingsField,
  SettingsForm,
  SettingsSectionHeader,
  SettingsSelect,
} from './settings-ui';

export function SettingsClinicDetails({
  access,
  onSaved,
  profile,
}: {
  access: { clinicId: string; token: string };
  onSaved: () => void;
  profile: ClinicProfile;
}) {
  const [draft, setDraft] = useState(() => profileDraft(profile));
  const countries = useMemo(() => clinicCountryOptions(), []);

  useEffect(() => {
    setDraft(profileDraft(profile));
  }, [profile]);

  const patch = buildClinicProfilePatch(profile, draft);
  const dirty = Object.keys(patch).length > 0;
  const validationError = clinicProfileDraftError(draft);

  return (
    <div className="settings-v2-section">
      <SettingsSectionHeader
        description="Keep the clinic information patients see accurate and easy to understand."
        eyebrow="Clinic information"
        title="Clinic details"
      />
      <SettingsForm
        dirty={dirty}
        error={validationError}
        onReset={() => {
          setDraft(profileDraft(profile));
        }}
        onSubmit={async () => {
          if (Object.keys(patch).length === 0) return;
          await apiRequest('/clinics/current', clinicProfileSchema, {
            ...access,
            body: patch,
            method: 'PATCH',
          });
          onSaved();
        }}
      >
        <SettingsCard
          description="The clinic name and contact details shown in patient-facing messages."
          title="Clinic identity"
        >
          <div className="settings-v2-grid two-columns">
            <SettingsField
              required
              autoComplete="organization"
              label="Clinic name"
              maxLength={120}
              value={draft.name}
              onChange={(name) => {
                setDraft((current) => ({ ...current, name }));
              }}
            />
            <SettingsField
              autoComplete="tel"
              help="Use the main number patients should call."
              label="Clinic phone"
              labelNote="Needed for setup"
              maxLength={30}
              placeholder="+91 98765 43210"
              type="tel"
              value={draft.phone}
              onChange={(phone) => {
                setDraft((current) => ({ ...current, phone }));
              }}
            />
            <SettingsField
              autoComplete="email"
              label="Clinic email"
              maxLength={254}
              placeholder="hello@clinic.com"
              type="email"
              value={draft.email}
              onChange={(email) => {
                setDraft((current) => ({ ...current, email }));
              }}
            />
          </div>
        </SettingsCard>

        <SettingsCard
          description="Used when patients ask where the clinic is located."
          title="Location"
        >
          <div className="settings-v2-grid two-columns">
            <SettingsField
              autoComplete="address-line1"
              help="Needed to complete clinic setup."
              label="Street address"
              labelNote="Needed for setup"
              maxLength={200}
              value={draft.addressLine1}
              onChange={(addressLine1) => {
                setDraft((current) => ({ ...current, addressLine1 }));
              }}
            />
            <SettingsField
              autoComplete="address-line2"
              label="Address line 2"
              maxLength={200}
              placeholder="Floor, suite, landmark"
              value={draft.addressLine2}
              onChange={(addressLine2) => {
                setDraft((current) => ({ ...current, addressLine2 }));
              }}
            />
            <SettingsField
              autoComplete="address-level2"
              label="City"
              maxLength={100}
              value={draft.city}
              onChange={(city) => {
                setDraft((current) => ({ ...current, city }));
              }}
            />
            <SettingsField
              autoComplete="address-level1"
              label="State / region"
              maxLength={100}
              value={draft.state}
              onChange={(state) => {
                setDraft((current) => ({ ...current, state }));
              }}
            />
            <SettingsField
              autoComplete="postal-code"
              label="Postal code"
              maxLength={30}
              value={draft.postalCode}
              onChange={(postalCode) => {
                setDraft((current) => ({ ...current, postalCode }));
              }}
            />
            <SettingsSelect
              help="Used as part of the clinic address shown to patients."
              label="Country"
              value={draft.country}
              onChange={(country) => {
                setDraft((current) => ({ ...current, country }));
              }}
            >
              <option value="">Choose country</option>
              {draft.country !== '' &&
                !countries.some(({ value }) => value === draft.country) && (
                  <option value={draft.country}>{draft.country}</option>
                )}
              {countries.map((country) => (
                <option key={country.value} value={country.value}>
                  {country.label}
                </option>
              ))}
            </SettingsSelect>
          </div>
        </SettingsCard>

        <SettingsCard
          description="These settings control how appointment times and fees are shown."
          title="Regional settings"
        >
          <div className="settings-v2-grid two-columns settings-v2-native-fields">
            <TimezoneSelect
              label="Timezone"
              value={draft.timezone}
              onChange={(timezone) => {
                setDraft((current) => ({ ...current, timezone }));
              }}
            />
            <CurrencySelect
              value={draft.currency}
              onChange={(currency) => {
                setDraft((current) => ({ ...current, currency }));
              }}
            />
          </div>
        </SettingsCard>
      </SettingsForm>
    </div>
  );
}
