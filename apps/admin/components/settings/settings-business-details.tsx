'use client';

import { useEffect, useState } from 'react';
import {
  Building2,
  Globe2,
  LoaderCircle,
  LockKeyhole,
  Mail,
  MapPin,
  Phone,
} from 'lucide-react';
import {
  businessCategorySchema,
  businessProfileSchema,
  updateBusinessProfileSchema,
  type WhatsappConnection,
  type BusinessProfile,
} from '@clinic/contracts';

import { apiRequest, errorMessage } from '../../lib/api-client';
import { clinicTimezoneOptions } from '../../lib/clinic-form-options';
import { whatsappReady } from '../../lib/portfolio-readiness';
import { MaterialButton } from '../ui/material-controls';
import {
  SettingsCard,
  SettingsField,
  SettingsForm,
  SettingsSelect,
} from './settings-ui';
import styles from './settings-business-details.module.css';

const categories = {
  EXECUTIVE: 'CEO / Executive',
  CONSULTANT: 'Consultant / Advisor',
  SALON: 'Solo salon professional',
  FREELANCER: 'Freelancer',
  STARTUP: 'Startup / Founder',
  RETAIL: 'Retail store',
  ECOMMERCE: 'Online store',
  AGENCY: 'Agency / Studio',
  PROFESSIONAL: 'Professional services',
  EDUCATION: 'Education / Coaching',
  HOSPITALITY: 'Food / Hospitality',
  OTHER: 'Startup / Any other business',
} satisfies Record<BusinessProfile['category'], string>;

function asDraft(profile: BusinessProfile) {
  return {
    name: profile.name,
    ownerName: profile.ownerName,
    category: profile.category,
    description: profile.description,
    website: profile.website ?? '',
    phone: profile.phone ?? '',
    email: profile.email ?? '',
    address: profile.address ?? '',
    timezone: profile.timezone ?? '',
  };
}

type Draft = ReturnType<typeof asDraft>;
type State =
  | { status: 'loading' }
  | { status: 'error'; message: string }
  | { status: 'ready'; saved: BusinessProfile; draft: Draft };

function normalize(draft: Draft) {
  return {
    name: draft.name.trim(),
    ownerName: draft.ownerName.trim(),
    category: draft.category,
    description: draft.description.trim(),
    website: draft.website.trim() || null,
    phone: draft.phone.trim() || null,
    email: draft.email.trim() || null,
    address: draft.address.trim() || null,
    timezone: draft.timezone.trim() || undefined,
  };
}

const fieldLabels = {
  name: 'Business name',
  ownerName: 'Public owner name',
  category: 'Business type',
  description: 'About your business',
  website: 'Website',
  phone: 'Public phone',
  email: 'Public email',
  address: 'Public address',
  timezone: 'Business time zone',
} satisfies Record<keyof Draft, string>;

function ProfilePreview({ draft }: { draft: Draft }) {
  const profile = normalize(draft);
  const initials = profile.name
    .split(/\s+/)
    .slice(0, 2)
    .map((word) => Array.from(word)[0])
    .join('');
  const contacts = [
    { icon: Globe2, label: 'Website', value: profile.website },
    { icon: Phone, label: 'Phone', value: profile.phone },
    { icon: Mail, label: 'Email', value: profile.email },
    { icon: MapPin, label: 'Address', value: profile.address },
  ];
  return (
    <aside className={styles.preview} aria-labelledby="business-preview-title">
      <div className={styles.previewHeader}>
        <h3 id="business-preview-title">Public profile preview</h3>
        <p>See how your details fit together as you edit.</p>
      </div>
      <div className={styles.previewCard}>
        <div className={styles.identity}>
          <span className={styles.avatar} aria-hidden="true">
            {initials ? initials.toUpperCase() : <Building2 size={24} />}
          </span>
          <div>
            <span className={styles.category}>
              {categories[profile.category]}
            </span>
            <strong>{profile.name || 'Your business name'}</strong>
            <span>{profile.ownerName || 'Your public name'}</span>
          </div>
        </div>
        <p className={styles.about}>
          {profile.description ||
            'Add a short introduction so customers know what you do.'}
        </p>
        {contacts.some(({ value }) => value) && (
          <ul className={styles.contacts}>
            {contacts.map(
              ({ icon: Icon, label, value }) =>
                value && (
                  <li key={label}>
                    <Icon size={16} aria-hidden="true" />
                    <span>
                      <b>{label}</b>
                      {value}
                    </span>
                  </li>
                ),
            )}
          </ul>
        )}
      </div>
      <p className={styles.privacy}>
        <LockKeyhole size={15} aria-hidden="true" /> Only the business owner can
        edit this profile.
      </p>
    </aside>
  );
}

export function SettingsBusinessDetails({
  access: { clinicId, token },
  connection,
  onOpenWhatsApp,
  onSaved,
}: {
  access: { clinicId: string; token: string };
  connection: WhatsappConnection | null;
  onOpenWhatsApp: () => void;
  onSaved: () => void;
}) {
  const [state, setState] = useState<State>({ status: 'loading' });
  const [reload, setReload] = useState(0);
  const [saving, setSaving] = useState(false);
  const [activating, setActivating] = useState(false);
  const [activationError, setActivationError] = useState<string | null>(null);

  async function activate() {
    setActivating(true);
    setActivationError(null);
    try {
      const profile = await apiRequest(
        '/business/current/activate',
        businessProfileSchema,
        {
          clinicId,
          token,
          method: 'POST',
        },
      );
      setState((current) =>
        current.status === 'ready' ? { ...current, saved: profile } : current,
      );
      onSaved();
    } catch (error) {
      setActivationError(errorMessage(error));
    } finally {
      setActivating(false);
    }
  }

  useEffect(() => {
    const controller = new AbortController();
    void apiRequest('/business/current', businessProfileSchema, {
      clinicId,
      token,
      signal: controller.signal,
    })
      .then((profile) => {
        if (!controller.signal.aborted) {
          setState({
            status: 'ready',
            saved: profile,
            draft: asDraft(profile),
          });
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
  }, [clinicId, token, reload]);

  return (
    <section
      className={['settings-v2-section', styles.editor].join(' ')}
      aria-labelledby="business-profile-title"
    >
      <header className={styles.hero}>
        <span className={styles.heroIcon}>
          <Building2 size={24} aria-hidden="true" />
        </span>
        <div>
          <p>Business settings</p>
          <h2 id="business-profile-title">Business profile</h2>
          <div>
            Introduce your business and choose which contact details customers
            can see.
          </div>
        </div>
      </header>
      {state.status === 'loading' && (
        <div className={styles.loading} role="status">
          <LoaderCircle size={18} aria-hidden="true" /> Loading your profile…
        </div>
      )}
      {state.status === 'error' && (
        <SettingsCard title="Business profile unavailable">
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
      )}
      {state.status === 'ready' &&
        state.saved.assistantActive !== undefined && (
          <SettingsCard title="Business WhatsApp assistant">
            {state.saved.assistantActive ? (
              whatsappReady(connection) ? (
                <p role="status">
                  Replies are enabled and WhatsApp is connected.
                </p>
              ) : (
                <>
                  <p role="status">
                    Replies are enabled, but WhatsApp is not ready. Messages
                    cannot be delivered until the connection is restored.
                  </p>
                  <MaterialButton
                    type="button"
                    variant="outlined"
                    onClick={onOpenWhatsApp}
                  >
                    Check WhatsApp connection
                  </MaterialButton>
                </>
              )
            ) : (
              <>
                <p>
                  Activate after you have configured your replies and connected
                  WhatsApp.
                </p>
                <MaterialButton
                  type="button"
                  disabled={activating || saving}
                  onClick={() => void activate()}
                >
                  {activating ? 'Activating…' : 'Activate business replies'}
                </MaterialButton>
              </>
            )}
            {activationError && <p role="alert">{activationError}</p>}
          </SettingsCard>
        )}
      {state.status === 'ready' &&
        (() => {
          const { saved, draft } = state;
          const before = normalize(asDraft(saved));
          const after = normalize(draft);
          const patch = Object.fromEntries(
            (Object.keys(after) as (keyof Draft)[])
              .filter((key) => after[key] !== before[key])
              .map((key) => [key, after[key]]),
          );
          const dirty = Object.keys(patch).length > 0;
          const parsed = updateBusinessProfileSchema.safeParse(patch);
          const issue =
            dirty && !parsed.success ? parsed.error.issues[0] : undefined;
          const field = issue?.path[0] as keyof Draft | undefined;
          const validationError =
            issue && field
              ? `${fieldLabels[field]}: ${issue.message}`
              : issue?.message;
          const updateDraft = <K extends keyof Draft>(
            key: K,
            value: Draft[K],
          ) => {
            setState((previous) =>
              previous.status === 'ready'
                ? { ...previous, draft: { ...previous.draft, [key]: value } }
                : previous,
            );
          };
          const fieldChange =
            (key: keyof Omit<Draft, 'category'>) => (value: string) => {
              updateDraft(key, value);
            };
          return (
            <SettingsForm
              dirty={dirty}
              error={validationError ?? null}
              saveLabel="Save profile"
              onReset={() => {
                setState({ status: 'ready', saved, draft: asDraft(saved) });
              }}
              onSubmit={async () => {
                if (!parsed.success) return;
                setSaving(true);
                try {
                  const updated = await apiRequest(
                    '/business/current',
                    businessProfileSchema,
                    {
                      clinicId,
                      token,
                      method: 'PATCH',
                      body: parsed.data,
                    },
                  );
                  setState({
                    status: 'ready',
                    saved: updated,
                    draft: asDraft(updated),
                  });
                  onSaved();
                } finally {
                  setSaving(false);
                }
              }}
            >
              <div className={styles.layout}>
                <fieldset
                  className={styles.fields}
                  disabled={saving}
                  aria-label="Edit business profile"
                >
                  <SettingsCard
                    title="Business identity"
                    description="Tell customers who they’ll be talking to."
                  >
                    <div className={styles.grid}>
                      <SettingsField
                        required
                        label={fieldLabels.name}
                        maxLength={160}
                        autoComplete="organization"
                        value={draft.name}
                        onChange={fieldChange('name')}
                      />
                      <SettingsField
                        required
                        label={fieldLabels.ownerName}
                        maxLength={120}
                        autoComplete="name"
                        value={draft.ownerName}
                        onChange={fieldChange('ownerName')}
                      />
                      <SettingsSelect
                        label={fieldLabels.category}
                        value={draft.category}
                        onChange={(value) => {
                          updateDraft(
                            'category',
                            businessCategorySchema.parse(value),
                          );
                        }}
                      >
                        {Object.entries(categories).map(([value, label]) => (
                          <option key={value} value={value}>
                            {label}
                          </option>
                        ))}
                      </SettingsSelect>
                      <SettingsSelect
                        label={fieldLabels.timezone}
                        value={draft.timezone}
                        onChange={fieldChange('timezone')}
                        help="Choose your local timezone. Meeting availability follows this region."
                      >
                        {draft.timezone &&
                          !clinicTimezoneOptions.some(
                            ({ value }) => value === draft.timezone,
                          ) && (
                            <option value={draft.timezone}>
                              {draft.timezone} (current timezone)
                            </option>
                          )}
                        {!draft.timezone && (
                          <option value="">Select your timezone</option>
                        )}
                        {clinicTimezoneOptions.map(({ value, label }) => (
                          <option key={value} value={value}>
                            {label}
                          </option>
                        ))}
                      </SettingsSelect>
                    </div>
                    <label className="settings-v2-field">
                      <span>
                        {fieldLabels.description}
                        <small>Optional</small>
                      </span>
                      <textarea
                        className={styles.description}
                        rows={4}
                        maxLength={1500}
                        placeholder="What do you do, and how can you help?"
                        value={draft.description}
                        onChange={(event) => {
                          updateDraft('description', event.target.value);
                        }}
                      />
                      <small className={styles.counter}>
                        {draft.description.length} / 1,500
                      </small>
                    </label>
                  </SettingsCard>
                  <SettingsCard
                    title="Public contact details"
                    description="Leave any details you prefer to keep private blank."
                  >
                    <div className={styles.grid}>
                      <SettingsField
                        label={fieldLabels.website}
                        maxLength={500}
                        autoComplete="url"
                        placeholder="https://example.com"
                        value={draft.website}
                        onChange={fieldChange('website')}
                      />
                      <SettingsField
                        label={fieldLabels.phone}
                        maxLength={30}
                        autoComplete="tel"
                        type="tel"
                        value={draft.phone}
                        onChange={fieldChange('phone')}
                      />
                      <SettingsField
                        label={fieldLabels.email}
                        maxLength={254}
                        autoComplete="email"
                        type="email"
                        value={draft.email}
                        onChange={fieldChange('email')}
                      />
                      <SettingsField
                        label={fieldLabels.address}
                        maxLength={300}
                        autoComplete="street-address"
                        value={draft.address}
                        onChange={fieldChange('address')}
                      />
                    </div>
                  </SettingsCard>
                </fieldset>
                <ProfilePreview draft={draft} />
              </div>
            </SettingsForm>
          );
        })()}
    </section>
  );
}
