'use client';

import { MaterialPanel } from './ui/material-controls';
import {
  MaterialButton,
  MaterialInput,
  MaterialSelect,
  MaterialTextarea,
} from './ui/material-controls';
import type { SyntheticEvent } from 'react';
import { useEffect, useMemo, useState } from 'react';
import {
  BadgeDollarSign,
  CalendarDays,
  CheckCircle2,
  CircleAlert,
  CirclePlus,
  LoaderCircle,
  Pencil,
  Search,
  Stethoscope,
  UsersRound,
  X,
} from 'lucide-react';

import {
  platformPlanSchema,
  missingPlanFeatures,
  requiredPlanFeatures,
  type PlanBillingPeriod,
  type PlanFeatureKey,
  type PlatformPlan,
} from '@clinic/contracts';

import { apiRequest, errorMessage } from '../lib/api-client';
import { SettingsConfirmDialog } from './settings/settings-ui';
import { CurrencySelect } from './timezone-select';
import { ModalSurface } from './ui/modal-surface';

interface FeatureGroup {
  name: string;
  description: string;
  features: readonly PlanFeatureKey[];
}

const FEATURE_GROUPS: readonly FeatureGroup[] = [
  {
    name: 'Core Operations',
    description: 'Appointments, patient records, services and availability',
    features: ['appointments', 'patients', 'services', 'doctor_availability'],
  },
  {
    name: 'WhatsApp & Communication',
    description:
      'Automated patient messaging, reminders and interactive workflows',
    features: ['whatsapp', 'reminders', 'automation'],
  },
  {
    name: 'Reports & Analytics',
    description: 'Operational summaries, advanced metrics and analytics',
    features: ['reports', 'advanced_reports', 'analytics'],
  },
  {
    name: 'Staff & Queue Management',
    description:
      'Team management, granular role permissions and clinic token queue',
    features: ['staff_management', 'staff_custom_permissions', 'token_queue'],
  },
];

interface PlanFormState {
  billingPeriod: PlanBillingPeriod;
  code: string;
  currency: string;
  description: string;
  doctorLimit: string;
  features: PlanFeatureKey[];
  name: string;
  priceMinor: string;
  receptionistLimit: string;
}

const featureLabels: Record<PlanFeatureKey, string> = {
  advanced_reports: 'Advanced reports',
  analytics: 'Analytics',
  appointments: 'Appointments',
  automation: 'Automation',
  doctor_availability: 'Doctor availability',
  patients: 'Patients',
  reminders: 'Reminders',
  reports: 'Reports',
  services: 'Services',
  staff_custom_permissions: 'Custom staff permissions',
  staff_management: 'Staff management',
  token_queue: 'Token queue',
  whatsapp: 'WhatsApp',
};

function emptyForm(): PlanFormState {
  return {
    billingPeriod: 'MONTHLY',
    code: '',
    currency: 'INR',
    description: '',
    doctorLimit: '1',
    features: requiredPlanFeatures(['appointments']),
    name: '',
    priceMinor: '0',
    receptionistLimit: '1',
  };
}

function formForPlan(plan: PlatformPlan): PlanFormState {
  return {
    billingPeriod: plan.billingPeriod,
    code: plan.code,
    currency: plan.currency,
    description: plan.description ?? '',
    doctorLimit: String(plan.doctorLimit),
    features: [...plan.features],
    name: plan.name,
    priceMinor: String(plan.priceMinor),
    receptionistLimit: String(plan.receptionistLimit),
  };
}

export function PlatformPlansWorkspace({
  onDirtyChange,
  token,
}: {
  onDirtyChange?: (dirty: boolean) => void;
  token: string;
}) {
  const [plans, setPlans] = useState<PlatformPlan[]>([]);
  const [selectedPlanId, setSelectedPlanId] = useState('');
  const [form, setForm] = useState<PlanFormState>(emptyForm);
  const [editingPlanId, setEditingPlanId] = useState<string | null>(null);
  const [showForm, setShowForm] = useState(false);
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [archiving, setArchiving] = useState(false);
  const [archiveTarget, setArchiveTarget] = useState<PlatformPlan | null>(null);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [featuresReviewed, setFeaturesReviewed] = useState(false);
  const [planSearch, setPlanSearch] = useState('');

  function load(): void {
    setLoading(true);
    setError('');
    void apiRequest('/platform/plans', platformPlanSchema.array(), { token })
      .then((items) => {
        setPlans(items);
        setSelectedPlanId((current) =>
          items.some(({ id }) => id === current)
            ? current
            : (items[0]?.id ?? ''),
        );
      })
      .catch((reason: unknown) => {
        setError(errorMessage(reason));
      })
      .finally(() => {
        setLoading(false);
      });
  }

  useEffect(load, [token]);

  const selectedPlan = useMemo(
    () => plans.find(({ id }) => id === selectedPlanId),
    [plans, selectedPlanId],
  );
  const filteredPlans = useMemo(() => {
    const query = planSearch.trim().toLocaleLowerCase();
    if (query === '') return plans;
    return plans.filter((plan) =>
      `${plan.name} ${plan.code}`.toLocaleLowerCase().includes(query),
    );
  }, [planSearch, plans]);

  const baselineForm = useMemo(() => {
    if (!showForm) return null;
    if (editingPlanId === null) return emptyForm();
    const editingPlan = plans.find(({ id }) => id === editingPlanId);
    return editingPlan === undefined ? null : formForPlan(editingPlan);
  }, [editingPlanId, plans, showForm]);
  const formDirty = baselineForm !== null && !samePlanForm(form, baselineForm);

  useEffect(() => {
    onDirtyChange?.(formDirty);
  }, [formDirty, onDirtyChange]);

  useEffect(
    () => () => {
      onDirtyChange?.(false);
    },
    [onDirtyChange],
  );

  function beginCreate(): void {
    setEditingPlanId(null);
    setForm(emptyForm());
    setShowForm(true);
    setError('');
    setNotice('');
    setFeaturesReviewed(false);
  }

  function beginEdit(plan: PlatformPlan): void {
    setSelectedPlanId(plan.id);
    setEditingPlanId(plan.id);
    setForm(formForPlan(plan));
    setShowForm(true);
    setError('');
    setNotice('');
    setFeaturesReviewed(false);
  }

  function beginVersion(plan: PlatformPlan): void {
    setEditingPlanId(null);
    setForm({
      ...formForPlan(plan),
      code: '',
      name: `${plan.name} V2`,
      features: requiredPlanFeatures(plan.features),
    });
    setShowForm(true);
    setError('');
    setNotice(
      'Review the new plan and enter a unique code. Assign it to the clinic from Billing after saving.',
    );
    setFeaturesReviewed(false);
  }

  function toggleFeature(feature: PlanFeatureKey): void {
    setFeaturesReviewed(false);
    setForm((current) => ({
      ...current,
      features: current.features.includes(feature)
        ? current.features.filter((item) => item !== feature)
        : [...current.features, feature],
    }));
  }

  function toggleFeatureGroup(
    groupFeatures: readonly PlanFeatureKey[],
    enable: boolean,
  ): void {
    setFeaturesReviewed(false);
    setForm((current) => {
      if (enable) {
        const merged = new Set([...current.features, ...groupFeatures]);
        return { ...current, features: Array.from(merged) };
      }
      return {
        ...current,
        features: current.features.filter(
          (item) => !groupFeatures.includes(item),
        ),
      };
    });
  }

  function submit(event: SyntheticEvent<HTMLFormElement>): void {
    event.preventDefault();
    const missing = missingPlanFeatures(form.features);
    if (missing.length > 0) {
      setError(
        `Selected modules also require: ${missing.map((feature) => featureLabels[feature]).join(', ')}. Include these features before saving.`,
      );
      return;
    }
    if (!featuresReviewed) {
      setError('Review and confirm the exact feature access before saving.');
      return;
    }
    const priceMinor = Number(form.priceMinor);
    const doctorLimit = Number(form.doctorLimit);
    const receptionistLimit = Number(form.receptionistLimit);
    if (
      !Number.isInteger(priceMinor) ||
      !Number.isInteger(doctorLimit) ||
      !Number.isInteger(receptionistLimit) ||
      priceMinor < 0 ||
      doctorLimit < 0 ||
      receptionistLimit < 0
    ) {
      setError('Price and staff limits must be whole numbers of zero or more.');
      return;
    }

    setSubmitting(true);
    setError('');
    setNotice('');
    const body = {
      billingPeriod: form.billingPeriod,
      code: form.code.trim(),
      currency: form.currency,
      description:
        form.description.trim() === '' ? null : form.description.trim(),
      doctorLimit,
      features: form.features,
      name: form.name.trim(),
      priceMinor,
      receptionistLimit,
    };
    const editing = editingPlanId !== null;
    const path = editing
      ? `/platform/plans/${editingPlanId}`
      : '/platform/plans';
    void apiRequest(path, platformPlanSchema, {
      body,
      method: editing ? 'PATCH' : 'POST',
      token,
    })
      .then((saved) => {
        setSelectedPlanId(saved.id);
        setNotice(
          editing ? `${saved.name} was updated.` : `${saved.name} was created.`,
        );
        setEditingPlanId(null);
        setShowForm(false);
        setForm(emptyForm());
        setFeaturesReviewed(false);
        load();
      })
      .catch((reason: unknown) => {
        setError(errorMessage(reason));
      })
      .finally(() => {
        setSubmitting(false);
      });
  }

  function archive(plan: PlatformPlan): void {
    setArchiving(true);
    setError('');
    setNotice('');
    void apiRequest(`/platform/plans/${plan.id}/archive`, platformPlanSchema, {
      method: 'POST',
      token,
    })
      .then((archived) => {
        setNotice(
          `${archived.name} was archived. Existing assignments remain intact.`,
        );
        setArchiveTarget(null);
        setEditingPlanId(null);
        setShowForm(false);
        load();
      })
      .catch((reason: unknown) => {
        setError(errorMessage(reason));
      })
      .finally(() => {
        setArchiving(false);
      });
  }

  return (
    <div className="workspace-content platform-workspace">
      <section className="page-heading platform-heading">
        <div>
          <p className="section-kicker">Provider billing</p>
          <h1>Plans</h1>
          <p>
            Define sellable clinic plans, included capabilities and staff
            limits.
          </p>
        </div>
        <MaterialButton
          variant="contained"
          color="primary"
          className="primary-action-button"
          type="button"
          onClick={beginCreate}
        >
          <CirclePlus aria-hidden="true" size={18} /> Add plan
        </MaterialButton>
      </section>

      {error !== '' && (
        <div className="inline-error" role="alert">
          <CircleAlert aria-hidden="true" size={17} /> {error}
        </div>
      )}
      {notice !== '' && <div className="success-banner">{notice}</div>}

      {showForm && (
        <ModalSurface
          ariaLabel={editingPlanId === null ? 'Create plan' : 'Edit plan'}
          className="desktop-drawer desktop-drawer-wide platform-plan-drawer"
          onDismiss={() => {
            setShowForm(false);
            setEditingPlanId(null);
            setForm(emptyForm());
          }}
        >
          <header className="desktop-drawer-header">
            <div>
              <p className="section-kicker">Provider billing</p>
              <h2>{editingPlanId === null ? 'Create plan' : 'Edit plan'}</h2>
              <p>
                Assigned plans are immutable. Create a new version and
                explicitly assign it from Billing to change clinic access.
              </p>
            </div>
            <MaterialButton
              aria-label="Close plan form"
              className="quiet-button"
              type="button"
              onClick={() => {
                setShowForm(false);
                setEditingPlanId(null);
                setForm(emptyForm());
              }}
            >
              <X aria-hidden="true" size={18} />
            </MaterialButton>
          </header>

          <form className="desktop-drawer-form" onSubmit={submit}>
            <div className="desktop-drawer-body">
              <div className="form-grid">
                <label>
                  <span>Plan name</span>
                  <MaterialInput
                    required
                    maxLength={120}
                    value={form.name}
                    onChange={(event) => {
                      setForm({ ...form, name: event.target.value });
                    }}
                  />
                </label>
                <label>
                  <span>Plan code</span>
                  <MaterialInput
                    required
                    maxLength={80}
                    pattern="[A-Z0-9]+(?:_[A-Z0-9]+)*"
                    value={form.code}
                    onChange={(event) => {
                      setForm({
                        ...form,
                        code: event.target.value
                          .toUpperCase()
                          .replace(/\s+/g, '_'),
                      });
                    }}
                  />
                </label>
                <CurrencySelect
                  helpId="plan-currency-help"
                  helpText="New subscriptions use this currency unless an agreed subscription currency overrides it."
                  label="Plan currency"
                  value={form.currency}
                  onChange={(currency) => {
                    setForm({ ...form, currency });
                  }}
                />
                <label>
                  <span>Billing period</span>
                  <MaterialSelect
                    value={form.billingPeriod}
                    onChange={(event) => {
                      setForm({
                        ...form,
                        billingPeriod: event.target.value as PlanBillingPeriod,
                      });
                    }}
                  >
                    <option value="MONTHLY">Monthly</option>
                    <option value="YEARLY">Yearly</option>
                  </MaterialSelect>
                </label>
                <label>
                  <span>Price (minor units)</span>
                  <MaterialInput
                    required
                    aria-label="Price (minor units)"
                    min={0}
                    step={1}
                    type="number"
                    value={form.priceMinor}
                    onChange={(event) => {
                      setForm({ ...form, priceMinor: event.target.value });
                    }}
                  />
                  <small className="field-help">
                    {Number.isInteger(Number(form.priceMinor)) &&
                    Number(form.priceMinor) >= 0
                      ? `Current price: ${formatMoney(Number(form.priceMinor), form.currency)}`
                      : 'Enter a whole number in the currency minor unit.'}
                  </small>
                </label>
                <label>
                  <span>Doctor limit</span>
                  <MaterialInput
                    required
                    min={0}
                    step={1}
                    type="number"
                    value={form.doctorLimit}
                    onChange={(event) => {
                      setForm({ ...form, doctorLimit: event.target.value });
                    }}
                  />
                </label>
                <label>
                  <span>Receptionist limit</span>
                  <MaterialInput
                    required
                    min={0}
                    step={1}
                    type="number"
                    value={form.receptionistLimit}
                    onChange={(event) => {
                      setForm({
                        ...form,
                        receptionistLimit: event.target.value,
                      });
                    }}
                  />
                </label>
                <label>
                  <span>Description</span>
                  <MaterialTextarea
                    maxLength={500}
                    rows={3}
                    value={form.description}
                    onChange={(event) => {
                      setForm({ ...form, description: event.target.value });
                    }}
                  />
                </label>
              </div>

              <div className="plan-feature-categories">
                <div className="clinic-detail-section-heading">
                  <div>
                    <h3>Included capabilities</h3>
                    <p>
                      Select which modules and features clinics on this plan can
                      use.
                    </p>
                  </div>
                </div>

                <div className="plan-feature-group-list">
                  {FEATURE_GROUPS.map((group) => {
                    const allSelected = group.features.every((f) =>
                      form.features.includes(f),
                    );
                    return (
                      <fieldset
                        className="plan-feature-group-card"
                        key={group.name}
                      >
                        <legend className="plan-feature-group-legend">
                          <span className="plan-feature-group-title">
                            <strong>{group.name}</strong>
                            <small>{group.description}</small>
                          </span>
                          <MaterialButton
                            type="button"
                            className="quiet-button plan-feature-group-toggle"
                            onClick={() => {
                              toggleFeatureGroup(group.features, !allSelected);
                            }}
                          >
                            {allSelected ? 'Deselect all' : 'Select all'}
                          </MaterialButton>
                        </legend>
                        <div className="plan-feature-group-checkboxes">
                          {group.features.map((feature) => (
                            <label
                              className="plan-feature-checkbox-label"
                              key={feature}
                            >
                              <MaterialInput
                                checked={form.features.includes(feature)}
                                type="checkbox"
                                onChange={() => {
                                  toggleFeature(feature);
                                }}
                              />
                              <span>{featureLabels[feature]}</span>
                            </label>
                          ))}
                        </div>
                      </fieldset>
                    );
                  })}
                </div>
                <section
                  className="plan-effective-access-preview"
                  aria-live="polite"
                >
                  <h3>Effective access preview</h3>
                  {missingPlanFeatures(form.features).length > 0 && (
                    <p role="alert">
                      Missing supporting features:{' '}
                      {missingPlanFeatures(form.features)
                        .map((feature) => featureLabels[feature])
                        .join(', ')}
                      .{' '}
                      <MaterialButton
                        type="button"
                        className="plain-button"
                        onClick={() => {
                          setForm((current) => ({
                            ...current,
                            features: requiredPlanFeatures(current.features),
                          }));
                          setFeaturesReviewed(false);
                        }}
                      >
                        Include required features
                      </MaterialButton>
                    </p>
                  )}
                  <p>
                    Saving this plan enables:{' '}
                    {enabledWorkspaceLabels(form.features).join(', ') ||
                      'no paid clinic workspaces'}
                    . Staff permissions are still required for each workspace.
                    Staff limits are capacity only; they do not create accounts
                    or enable modules.
                  </p>
                  <label className="plan-effective-access-confirmation">
                    <MaterialInput
                      checked={featuresReviewed}
                      type="checkbox"
                      onChange={(event) => {
                        setFeaturesReviewed(event.target.checked);
                      }}
                    />
                    <span>
                      I reviewed the exact modules this plan enables and
                      excludes.
                    </span>
                  </label>
                </section>
              </div>
            </div>

            <footer className="desktop-drawer-footer">
              <MaterialButton
                variant="outlined"
                color="secondary"
                className="secondary-action-button"
                disabled={submitting}
                type="button"
                onClick={() => {
                  setShowForm(false);
                  setEditingPlanId(null);
                  setForm(emptyForm());
                  setFeaturesReviewed(false);
                }}
              >
                Cancel
              </MaterialButton>
              <MaterialButton
                variant="contained"
                color="primary"
                className="primary-action-button"
                disabled={submitting}
                type="submit"
              >
                {submitting && <LoaderCircle className="spin" size={17} />}
                {submitting
                  ? 'Saving…'
                  : editingPlanId === null
                    ? 'Create plan'
                    : 'Save plan'}
              </MaterialButton>
            </footer>
          </form>
        </ModalSurface>
      )}

      <div className="provider-clinic-layout">
        <section className="clinic-directory" aria-label="Plans">
          <div className="clinic-directory-heading">
            <div>
              <h2>Plan catalog</h2>
              <p>
                {filteredPlans.length} of {plans.length}
              </p>
            </div>
          </div>
          <label className="platform-clinic-search clinic-field-frame">
            <span className="sr-only">Search plans</span>
            <Search aria-hidden="true" size={17} />
            <MaterialInput
              placeholder="Search plans"
              type="search"
              value={planSearch}
              onChange={(event) => {
                setPlanSearch(event.target.value);
              }}
            />
            {planSearch !== '' && (
              <MaterialButton
                aria-label="Clear plan search"
                type="button"
                onClick={() => {
                  setPlanSearch('');
                }}
              >
                <X aria-hidden="true" size={15} />
              </MaterialButton>
            )}
          </label>
          {loading ? (
            <p className="muted-copy">
              <LoaderCircle className="spin" size={17} /> Loading plans…
            </p>
          ) : plans.length === 0 ? (
            <div className="clinic-directory-empty">
              <BadgeDollarSign size={26} />
              <strong>No plans yet</strong>
              <p>Create the first plan to begin assigning subscriptions.</p>
            </div>
          ) : filteredPlans.length === 0 ? (
            <div className="clinic-directory-empty">
              <Search aria-hidden="true" size={26} />
              <strong>No matching plans</strong>
              <p>Try a plan name or code.</p>
            </div>
          ) : (
            <div className="clinic-directory-list">
              {filteredPlans.map((plan) => (
                <MaterialButton
                  aria-current={plan.id === selectedPlanId ? 'page' : undefined}
                  className={plan.id === selectedPlanId ? 'active' : ''}
                  key={plan.id}
                  type="button"
                  onClick={() => {
                    setSelectedPlanId(plan.id);
                    setError('');
                    setNotice('');
                  }}
                >
                  <span className="clinic-avatar">
                    {plan.name.slice(0, 2).toUpperCase()}
                  </span>
                  <span>
                    <strong>{plan.name}</strong>
                    <small>
                      {plan.isActive ? plan.code : `${plan.code} · Archived`}
                    </small>
                  </span>
                </MaterialButton>
              ))}
            </div>
          )}
        </section>

        <MaterialPanel className="clinic-detail-panel">
          {selectedPlan === undefined ? (
            <div className="clinic-detail-empty">
              <BadgeDollarSign size={30} />
              <h2>Select a plan</h2>
              <p>
                Choose a plan to review pricing, limits and included features.
              </p>
            </div>
          ) : (
            <>
              <div className="clinic-detail-header">
                <div>
                  <span className="clinic-avatar large">
                    {selectedPlan.name.slice(0, 2).toUpperCase()}
                  </span>
                  <div>
                    <p className="section-kicker">
                      {selectedPlan.isActive ? 'Active plan' : 'Archived plan'}
                    </p>
                    <h2>{selectedPlan.name}</h2>
                    <p>{selectedPlan.code}</p>
                  </div>
                </div>
                <div className="platform-clinic-header-actions">
                  <MaterialButton
                    variant="outlined"
                    color="secondary"
                    className="secondary-action-button"
                    type="button"
                    onClick={() => {
                      beginVersion(selectedPlan);
                    }}
                  >
                    Create new version
                  </MaterialButton>
                  {selectedPlan.isActive ? (
                    <>
                      <MaterialButton
                        variant="outlined"
                        color="secondary"
                        className="secondary-action-button"
                        type="button"
                        onClick={() => {
                          beginEdit(selectedPlan);
                        }}
                      >
                        <Pencil aria-hidden="true" size={16} /> Edit
                      </MaterialButton>
                      <MaterialButton
                        variant="outlined"
                        color="secondary"
                        className="secondary-action-button"
                        type="button"
                        onClick={() => {
                          setArchiveTarget(selectedPlan);
                        }}
                      >
                        Archive
                      </MaterialButton>
                    </>
                  ) : (
                    <span className="muted-copy">
                      Archived plans are immutable snapshots.
                    </span>
                  )}
                </div>
              </div>

              {missingPlanFeatures(selectedPlan.features).length > 0 && (
                <div className="inline-error" role="alert">
                  This plan is missing supporting features:{' '}
                  {missingPlanFeatures(selectedPlan.features)
                    .map((feature) => featureLabels[feature])
                    .join(', ')}
                  . Create a new version to repair access, then assign it from
                  Billing.
                </div>
              )}
              <div className="clinic-fact-grid">
                <PlanFact
                  icon={BadgeDollarSign}
                  label="Price"
                  value={formatMoney(
                    selectedPlan.priceMinor,
                    selectedPlan.currency,
                  )}
                />
                <PlanFact
                  icon={CalendarDays}
                  label="Billing"
                  value={
                    selectedPlan.billingPeriod === 'MONTHLY'
                      ? 'Monthly'
                      : 'Yearly'
                  }
                />
                <PlanFact
                  icon={Stethoscope}
                  label="Doctors"
                  value={String(selectedPlan.doctorLimit)}
                />
                <PlanFact
                  icon={UsersRound}
                  label="Receptionists"
                  value={String(selectedPlan.receptionistLimit)}
                />
              </div>

              <div className="create-clinic-panel">
                <div className="clinic-detail-section-heading">
                  <div>
                    <div>
                      <h3>Included features</h3>
                      <p>
                        {selectedPlan.description ?? 'No plan description.'}
                      </p>
                    </div>
                  </div>
                </div>
                <div className="plan-included-features">
                  {selectedPlan.features.length === 0 ? (
                    <p className="muted-copy">
                      No purchased capabilities are enabled.
                    </p>
                  ) : (
                    selectedPlan.features.map((feature) => (
                      <span className="plan-feature-tag" key={feature}>
                        <CheckCircle2 aria-hidden="true" size={15} />
                        {featureLabels[feature]}
                      </span>
                    ))
                  )}
                </div>
              </div>
            </>
          )}
        </MaterialPanel>
      </div>

      {archiveTarget !== null && (
        <SettingsConfirmDialog
          confirmLabel={archiving ? 'Archiving…' : 'Archive plan'}
          description={`Archive ${archiveTarget.name}? Existing clinic assignments keep working, but the plan should no longer be sold to new clinics.`}
          onCancel={() => {
            setArchiveTarget(null);
          }}
          onConfirm={() => {
            archive(archiveTarget);
          }}
          pending={archiving}
          title="Archive this plan?"
        />
      )}
    </div>
  );
}

function enabledWorkspaceLabels(features: readonly PlanFeatureKey[]): string[] {
  const enabled = new Set(features);
  const workspaces: readonly (readonly [string, PlanFeatureKey])[] = [
    ['Dashboard', 'analytics'],
    ['Appointments', 'appointments'],
    ['Inbox and conversations', 'whatsapp'],
    ['Patients', 'patients'],
    ['Doctors and schedules', 'doctor_availability'],
    ['Services', 'services'],
    ['Token queue', 'token_queue'],
    ['Team administration', 'staff_management'],
    ['Custom staff permissions', 'staff_custom_permissions'],
    ['Reminders', 'reminders'],
    ['Inbound automation', 'automation'],
    ['Reports', 'reports'],
    ['Advanced reports', 'advanced_reports'],
  ];
  return workspaces.flatMap(([label, feature]) =>
    enabled.has(feature) ? [label] : [],
  );
}

function PlanFact({
  icon: Icon,
  label,
  value,
}: {
  icon: typeof BadgeDollarSign;
  label: string;
  value: string;
}) {
  return (
    <div className="clinic-fact">
      <Icon aria-hidden="true" size={18} />
      <span>
        <small>{label}</small>
        <strong>{value}</strong>
      </span>
    </div>
  );
}

function samePlanForm(left: PlanFormState, right: PlanFormState): boolean {
  return (
    left.billingPeriod === right.billingPeriod &&
    left.code === right.code &&
    left.currency === right.currency &&
    left.description === right.description &&
    left.doctorLimit === right.doctorLimit &&
    left.name === right.name &&
    left.priceMinor === right.priceMinor &&
    left.receptionistLimit === right.receptionistLimit &&
    left.features.length === right.features.length &&
    left.features.every((feature) => right.features.includes(feature))
  );
}

function formatMoney(amountMinor: number, currency: string): string {
  try {
    return new Intl.NumberFormat('en-IN', {
      currency,
      style: 'currency',
    }).format(amountMinor / 100);
  } catch {
    return `${currency} ${(amountMinor / 100).toFixed(2)}`;
  }
}
