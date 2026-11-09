'use client';

import { useEffect, useState } from 'react';
import {
  businessCategorySchema,
  businessProfileSchema,
  updateBusinessProfileSchema,
  type BusinessProfile,
  type UpdateBusinessProfile,
} from '@clinic/contracts';
import { ApiRequestError, apiRequest } from '../../lib/api-client';
import {
  SettingsCard,
  SettingsField,
  SettingsForm,
  SettingsSectionHeader,
  SettingsSelect,
} from './settings-ui';

type Draft = Pick<
  BusinessProfile,
  | 'name'
  | 'ownerName'
  | 'category'
  | 'description'
  | 'website'
  | 'phone'
  | 'email'
>;
type State =
  | { status: 'loading' }
  | { status: 'error'; message: string }
  | { status: 'ready'; saved: BusinessProfile; draft: Draft };

const categories = [
  { value: 'EXECUTIVE', label: 'CEO / Executive' },
  { value: 'CONSULTANT', label: 'Consultant / Advisor' },
  { value: 'SALON', label: 'Solo salon professional' },
  { value: 'FREELANCER', label: 'Freelancer' },
  { value: 'OTHER', label: 'Other business' },
] as const;

function asDraft(profile: BusinessProfile): Draft {
  return {
    name: profile.name,
    ownerName: profile.ownerName,
    category: profile.category,
    description: profile.description,
    website: profile.website,
    phone: profile.phone,
    email: profile.email,
  };
}

function profilePatch(
  saved: BusinessProfile,
  draft: Draft,
): UpdateBusinessProfile {
  const patch: Record<string, unknown> = {};
  for (const key of [
    'name',
    'ownerName',
    'category',
    'description',
    'website',
    'phone',
    'email',
  ] as const) {
    if (draft[key] !== saved[key]) patch[key] = draft[key];
  }
  return updateBusinessProfileSchema.parse(patch);
}

export function SettingsBusinessDetails({
  access,
}: {
  access: { clinicId: string; token: string };
}) {
  const [state, setState] = useState<State>({ status: 'loading' });
  const [reload, setReload] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    setState({ status: 'loading' });
    void apiRequest('/business/current', businessProfileSchema, {
      ...access,
      signal: controller.signal,
    })
      .then((profile) => {
        if (controller.signal.aborted) return;
        setState({ status: 'ready', saved: profile, draft: asDraft(profile) });
      })
      .catch((error: unknown) => {
        if (controller.signal.aborted) return;
        setState({
          status: 'error',
          message:
            error instanceof ApiRequestError
              ? error.message
              : 'Your business profile could not be loaded.',
        });
      });
    return () => {
      controller.abort();
    };
  }, [access.clinicId, access.token, reload]);

  if (state.status === 'loading') {
    return <p role="status">Loading business profile…</p>;
  }

  if (state.status === 'error') {
    return (
      <div className="settings-v2-load-error" role="alert">
        <h2>Business profile unavailable</h2>
        <p>{state.message}</p>
        <button
          type="button"
          onClick={() => {
            setReload((v) => v + 1);
          }}
        >
          Try again
        </button>
      </div>
    );
  }

  const { saved, draft } = state;
  const patch = Object.fromEntries(
    (Object.keys(draft) as (keyof Draft)[])
      .filter((key) => draft[key] !== saved[key])
      .map((key) => [key, draft[key]]),
  );
  const dirty = Object.keys(patch).length > 0;
  const parsed = dirty
    ? updateBusinessProfileSchema.safeParse(patch)
    : { success: true as const };
  const validationError = !parsed.success
    ? (parsed.error.issues[0]?.message ?? 'Check the business details.')
    : null;

  const updateDraft = <K extends keyof Draft>(key: K, value: Draft[K]) => {
    setState((previous) =>
      previous.status === 'ready'
        ? { ...previous, draft: { ...previous.draft, [key]: value } }
        : previous,
    );
  };

  return (
    <div className="settings-v2-section">
      <SettingsSectionHeader
        eyebrow="Your identity"
        title="Business profile"
        description="Customers will see these details in your WhatsApp receptionist. No AI is used."
      />
      <SettingsForm
        dirty={dirty}
        error={validationError}
        onReset={() => {
          setState({ status: 'ready', saved, draft: asDraft(saved) });
        }}
        onSubmit={async () => {
          if (!dirty) return;
          const updated = await apiRequest(
            '/business/current',
            businessProfileSchema,
            {
              ...access,
              method: 'PATCH',
              body: profilePatch(saved, draft),
            },
          );
          setState({
            status: 'ready',
            saved: updated,
            draft: asDraft(updated),
          });
        }}
      >
        <SettingsCard
          title="About you"
          description="One business, one owner. Visitors request meetings directly with you."
        >
          <div className="settings-v2-grid two-columns">
            <SettingsField
              required
              label="Business name"
              maxLength={160}
              value={draft.name}
              onChange={(name) => {
                updateDraft('name', name);
              }}
            />
            <SettingsField
              required
              label="Your public name"
              maxLength={120}
              value={draft.ownerName}
              onChange={(ownerName) => {
                updateDraft('ownerName', ownerName);
              }}
            />
            <SettingsSelect
              label="Business type"
              value={draft.category}
              onChange={(value) => {
                const category = businessCategorySchema.parse(value);
                updateDraft('category', category);
              }}
            >
              {categories.map(({ value, label }) => (
                <option key={value} value={value}>
                  {label}
                </option>
              ))}
            </SettingsSelect>
          </div>
          <label className="settings-v2-field">
            <span>Business description</span>
            <textarea
              rows={4}
              maxLength={1500}
              placeholder="Tell visitors what you do and what they can discuss with you."
              value={draft.description}
              onChange={(event) => {
                updateDraft('description', event.target.value);
              }}
            />
            <small className="settings-v2-field-help">
              Keep it concise. This is shown as verified business information.
            </small>
          </label>
        </SettingsCard>

        <SettingsCard
          title="Public contact"
          description="Only enter details you want to share with customers."
        >
          <div className="settings-v2-grid two-columns">
            <SettingsField
              label="Website (HTTPS)"
              maxLength={500}
              placeholder="https://example.com"
              value={draft.website ?? ''}
              onChange={(value) => {
                updateDraft('website', value.trim() || null);
              }}
            />
            <SettingsField
              label="Public phone"
              maxLength={30}
              type="tel"
              value={draft.phone ?? ''}
              onChange={(value) => {
                updateDraft('phone', value.trim() || null);
              }}
            />
            <SettingsField
              label="Public email"
              maxLength={254}
              type="email"
              value={draft.email ?? ''}
              onChange={(value) => {
                updateDraft('email', value.trim().toLowerCase() || null);
              }}
            />
          </div>
        </SettingsCard>
      </SettingsForm>
    </div>
  );
}
