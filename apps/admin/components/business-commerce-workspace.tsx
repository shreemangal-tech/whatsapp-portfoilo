'use client';

import { useEffect, useMemo, useState } from 'react';
import type { SubmitEvent } from 'react';
import {
  BadgeDollarSign,
  Building2,
  CircleAlert,
  CreditCard,
  LoaderCircle,
  PlusCircle,
} from 'lucide-react';
import {
  businessPaymentSchema,
  businessPlanSchema,
  businessSubscriptionSchema,
  platformClinicSchema,
  type BusinessPlan,
  type BusinessSubscription,
  type BusinessPayment,
  type PlatformClinic,
} from '@clinic/contracts';

import { apiRequest, errorMessage } from '../lib/api-client';
import {
  MaterialButton,
  MaterialInput,
  MaterialPanel,
  MaterialSelect,
  MaterialTextarea,
} from './ui/material-controls';
import { CurrencySelect } from './timezone-select';

const money = (value: number, currency: string) =>
  new Intl.NumberFormat('en-IN', { style: 'currency', currency }).format(
    value / 100,
  );
const toMinor = (value: string) => {
  const number = Number(value);
  if (
    !Number.isFinite(number) ||
    number < 0 ||
    Math.round(number * 100) > 2_147_483_647
  ) {
    throw new Error('Enter a valid, non-negative amount.');
  }
  return Math.round(number * 100);
};
const major = (minor: number) => (minor / 100).toFixed(2);
const previewMoney = (amount: string, currency: string) => {
  if (!amount.trim()) return 'Enter a price';
  try {
    return money(toMinor(amount), currency);
  } catch {
    return 'Enter a valid amount';
  }
};
const nowDate = () => new Date().toISOString().slice(0, 10);
const endForPeriod = (start: string, period: BusinessPlan['billingPeriod']) => {
  const date = new Date(start + 'T00:00:00.000Z');
  if (Number.isNaN(date.getTime())) return nowDate();
  const requestedDay = date.getUTCDate();
  date.setUTCDate(1);
  date.setUTCMonth(date.getUTCMonth() + (period === 'YEARLY' ? 12 : 1));
  const lastDay = new Date(
    Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + 1, 0),
  ).getUTCDate();
  date.setUTCDate(Math.min(requestedDay, lastDay));
  return date.toISOString().slice(0, 10);
};
const dateTime = (day: string) =>
  new Date(day + 'T00:00:00.000Z').toISOString();

interface PlanForm {
  code: string;
  name: string;
  description: string;
  price: string;
  currency: string;
  billingPeriod: 'MONTHLY' | 'YEARLY';
  aiDailyReplyLimit: string;
  aiDailyCompletionTokenLimit: string;
  aiDailyPromptTokenThreshold: string;
  aiDailyCostThreshold: string;
}

const blankPlan = (): PlanForm => ({
  code: '',
  name: '',
  description: '',
  price: '',
  currency: 'INR',
  billingPeriod: 'MONTHLY',
  aiDailyReplyLimit: '',
  aiDailyCompletionTokenLimit: '',
  aiDailyPromptTokenThreshold: '',
  aiDailyCostThreshold: '',
});

function ErrorNotice({ error, notice }: { error: string; notice: string }) {
  return (
    <>
      {error && (
        <div role="alert" className="inline-error">
          <CircleAlert size={17} /> {error}
        </div>
      )}
      {notice && (
        <div className="success-banner" role="status">
          {notice}
        </div>
      )}
    </>
  );
}

export function BusinessPlansWorkspace({
  token,
  onDirtyChange,
  onOpenBilling,
  startNewPlan = false,
  onStartConsumed,
}: {
  token: string;
  onDirtyChange?: (value: boolean) => void;
  onOpenBilling?: () => void;
  startNewPlan?: boolean;
  onStartConsumed?: () => void;
}) {
  const [plans, setPlans] = useState<BusinessPlan[]>([]);
  const [assignedPlanIds, setAssignedPlanIds] = useState<string[]>([]);
  const [form, setForm] = useState<PlanForm>(blankPlan);
  const [editing, setEditing] = useState<string | null>(null);
  const [showForm, setShowForm] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [loading, setLoading] = useState(true);
  const [pending, setPending] = useState(false);

  function load() {
    setLoading(true);
    void Promise.all([
      apiRequest('/platform/business-plans', businessPlanSchema.array(), {
        token,
      }),
      apiRequest(
        '/platform/business-subscriptions',
        businessSubscriptionSchema.array(),
        { token },
      ),
    ])
      .then(([planList, subscriptionList]) => {
        setPlans(planList);
        setAssignedPlanIds([
          ...new Set(subscriptionList.map((item) => item.plan.id)),
        ]);
      })
      .catch((reason: unknown) => {
        setError(errorMessage(reason));
      })
      .finally(() => {
        setLoading(false);
      });
  }

  useEffect(load, [token]);
  useEffect(() => {
    if (!startNewPlan) return;
    setEditing(null);
    setForm(blankPlan());
    setError('');
    setShowForm(true);
    onStartConsumed?.();
  }, [startNewPlan, onStartConsumed]);
  useEffect(() => {
    onDirtyChange?.(showForm);
    return () => onDirtyChange?.(false);
  }, [onDirtyChange, showForm]);

  function open(plan?: BusinessPlan) {
    setEditing(plan?.id ?? null);
    setForm(
      plan
        ? {
            code: plan.code,
            name: plan.name,
            description: plan.description ?? '',
            price: major(plan.priceMinor),
            currency: plan.currency,
            billingPeriod: plan.billingPeriod,
            aiDailyReplyLimit:
              plan.aiDailyReplyLimit == null
                ? ''
                : String(plan.aiDailyReplyLimit),
            aiDailyCompletionTokenLimit:
              plan.aiDailyCompletionTokenLimit == null
                ? ''
                : String(plan.aiDailyCompletionTokenLimit),
            aiDailyPromptTokenThreshold:
              plan.aiDailyPromptTokenThreshold == null
                ? ''
                : String(plan.aiDailyPromptTokenThreshold),
            aiDailyCostThreshold:
              plan.aiDailyCostThresholdMicros == null
                ? ''
                : String(plan.aiDailyCostThresholdMicros / 1_000_000),
          }
        : blankPlan(),
    );
    setError('');
    setNotice('');
    setShowForm(true);
  }

  async function save(event: SubmitEvent) {
    event.preventDefault();
    setPending(true);
    setError('');
    try {
      const body = {
        code: form.code.trim().toUpperCase(),
        name: form.name.trim(),
        description: form.description.trim() || null,
        priceMinor: toMinor(form.price),
        currency: form.currency,
        billingPeriod: form.billingPeriod,
        aiDailyReplyLimit:
          form.aiDailyReplyLimit === '' ? null : Number(form.aiDailyReplyLimit),
        aiDailyCompletionTokenLimit:
          form.aiDailyCompletionTokenLimit === ''
            ? null
            : Number(form.aiDailyCompletionTokenLimit),
        aiDailyPromptTokenThreshold:
          form.aiDailyPromptTokenThreshold === ''
            ? null
            : Number(form.aiDailyPromptTokenThreshold),
        aiDailyCostThresholdMicros:
          form.aiDailyCostThreshold === ''
            ? null
            : Math.round(Number(form.aiDailyCostThreshold) * 1_000_000),
      };
      await apiRequest(
        editing
          ? `/platform/business-plans/${editing}`
          : '/platform/business-plans',
        businessPlanSchema,
        { token, method: editing ? 'PATCH' : 'POST', body },
      );
      setShowForm(false);
      setNotice(editing ? 'Business plan updated.' : 'Business plan created.');
      load();
    } catch (reason) {
      setError(errorMessage(reason));
    } finally {
      setPending(false);
    }
  }

  async function archive(plan: BusinessPlan) {
    if (
      !window.confirm(
        `Archive ${plan.name}? Existing subscriptions will keep their plan history.`,
      )
    )
      return;
    setPending(true);
    setError('');
    try {
      await apiRequest(
        `/platform/business-plans/${plan.id}/archive`,
        businessPlanSchema,
        {
          token,
          method: 'POST',
        },
      );
      setNotice(`${plan.name} archived. Assigned subscriptions are unchanged.`);
      load();
    } catch (reason) {
      setError(errorMessage(reason));
    } finally {
      setPending(false);
    }
  }

  return (
    <div className="workspace-content platform-workspace business-commerce">
      <section className="page-heading platform-heading">
        <div>
          <h1>Business plans</h1>
          <p>Manage the plans available to your businesses.</p>
        </div>
        <div className="platform-heading-actions">
          {onOpenBilling && (
            <MaterialButton
              variant="outlined"
              type="button"
              onClick={onOpenBilling}
            >
              Go to billing
            </MaterialButton>
          )}
          <MaterialButton
            variant="contained"
            color="primary"
            type="button"
            onClick={() => {
              open();
            }}
          >
            <PlusCircle size={18} /> Add business plan
          </MaterialButton>
        </div>
      </section>
      <ErrorNotice error={error} notice={notice} />
      {showForm && (
        <MaterialPanel className="create-clinic-panel">
          <div className="clinic-detail-section-heading">
            <div>
              <h2>
                {editing ? 'Edit unassigned plan' : 'Create business plan'}
              </h2>
              <p>
                Once assigned to a business, a plan is locked. Create a new
                version when pricing changes.
              </p>
            </div>
          </div>
          <form onSubmit={(event) => void save(event)}>
            <div className="form-grid">
              <label>
                <span>AI reply attempts per business per day</span>
                <MaterialInput
                  type="number"
                  min="0"
                  max="10000"
                  step="1"
                  placeholder="Deployment limit"
                  value={form.aiDailyReplyLimit}
                  onChange={(e) => {
                    setForm({ ...form, aiDailyReplyLimit: e.target.value });
                  }}
                />
                <span className="field-help">
                  Leave blank for the deployment limit. Enter 0 to disable paid
                  AI replies.
                </span>
              </label>
              <label>
                <span>AI output tokens per business per 24 hours</span>
                <MaterialInput
                  type="number"
                  min="0"
                  max="2147483647"
                  step="1"
                  value={form.aiDailyCompletionTokenLimit}
                  onChange={(e) => {
                    setForm({
                      ...form,
                      aiDailyCompletionTokenLimit: e.target.value,
                    });
                  }}
                />
                <span className="field-help">
                  Each request needs room for up to 460 output tokens. Leave
                  blank for no output-token limit.
                </span>
              </label>
              <label>
                <span>AI input token threshold per 24 hours</span>
                <MaterialInput
                  type="number"
                  min="0"
                  max="2147483647"
                  step="1"
                  value={form.aiDailyPromptTokenThreshold}
                  onChange={(e) => {
                    setForm({
                      ...form,
                      aiDailyPromptTokenThreshold: e.target.value,
                    });
                  }}
                />
              </label>
              <label>
                <span>
                  AI spend threshold in OpenRouter credits per 24 hours
                </span>
                <MaterialInput
                  type="number"
                  min="0"
                  max="2147.483647"
                  step="0.000001"
                  value={form.aiDailyCostThreshold}
                  onChange={(e) => {
                    setForm({ ...form, aiDailyCostThreshold: e.target.value });
                  }}
                />
              </label>
              <p className="field-help form-field-full">
                These thresholds stop new paid WhatsApp replies based on
                reported usage per business. A reply can cross a threshold.
                Missing usage pauses paid replies. Leave either field blank to
                skip that threshold.
              </p>
              <label className="form-field-full">
                <span>Plan name</span>
                <MaterialInput
                  required
                  maxLength={120}
                  value={form.name}
                  onChange={(e) => {
                    setForm({ ...form, name: e.target.value });
                  }}
                />
              </label>
              <label>
                <span>Unique plan code</span>
                <MaterialInput
                  required
                  maxLength={80}
                  pattern="[A-Za-z0-9]+(_[A-Za-z0-9]+)*"
                  value={form.code}
                  onChange={(e) => {
                    setForm({ ...form, code: e.target.value });
                  }}
                />
              </label>
              <label>
                <span>Billing period</span>
                <MaterialSelect
                  value={form.billingPeriod}
                  onChange={(e) => {
                    setForm({
                      ...form,
                      billingPeriod: e.target
                        .value as PlanForm['billingPeriod'],
                    });
                  }}
                >
                  <option value="MONTHLY">Monthly</option>
                  <option value="YEARLY">Yearly</option>
                </MaterialSelect>
              </label>
              <label>
                <span>{`Price per ${form.billingPeriod === 'YEARLY' ? 'year' : 'month'} (${form.currency})`}</span>
                <MaterialInput
                  required
                  type="number"
                  min="0"
                  step="0.01"
                  value={form.price}
                  onChange={(e) => {
                    setForm({ ...form, price: e.target.value });
                  }}
                />
              </label>
              <CurrencySelect
                value={form.currency}
                label="Billing currency"
                helpId="business-plan-currency-help"
                helpText="Amount for this business plan is recorded in this currency."
                onChange={(currency) => {
                  setForm({ ...form, currency });
                }}
              />
              <label className="form-field-full">
                <span>Plan description (billing record)</span>
                <MaterialTextarea
                  rows={3}
                  maxLength={500}
                  value={form.description}
                  onChange={(e) => {
                    setForm({ ...form, description: e.target.value });
                  }}
                />
              </label>
            </div>
            <div className="settings-v2-notice info">
              <strong>What does this business product provide?</strong>
              <p>
                Business profile, customer questions and replies, Inbox and
                one-owner meeting calendar. Chats require a connected WhatsApp
                number; bookings require active meeting types and working hours.
              </p>
              <p>
                A plan can set a daily allowance for paid AI replies. Published
                answers and standard booking options remain available.
              </p>
            </div>
            <p className="field-help">
              Price preview: {previewMoney(form.price, form.currency)} /{' '}
              {form.billingPeriod === 'YEARLY' ? 'year' : 'month'}.
            </p>
            <div className="platform-invitation-buttons">
              <MaterialButton
                disabled={pending}
                type="button"
                variant="outlined"
                onClick={() => {
                  setShowForm(false);
                }}
              >
                Cancel
              </MaterialButton>
              <MaterialButton
                disabled={pending}
                type="submit"
                variant="contained"
                color="primary"
              >
                {pending && <LoaderCircle className="spin" size={16} />} Save
                business plan
              </MaterialButton>
            </div>
          </form>
        </MaterialPanel>
      )}
      <MaterialPanel className="business-catalog-panel">
        <div className="clinic-detail-section-heading">
          <div>
            <h2>Plan catalog</h2>
            <p>
              {loading
                ? 'Loading…'
                : `${String(plans.length)} ${plans.length === 1 ? 'plan' : 'plans'}`}
            </p>
          </div>
        </div>
        {plans.length === 0 && !loading && (
          <p className="muted-copy">
            No business plans yet. Create a billing plan to assign to
            businesses. Each business still needs its own WhatsApp setup.
          </p>
        )}
        <div className="business-plans-list">
          {plans.map((plan) => (
            <div className="business-plan-row" key={plan.id}>
              <div className="business-plan-main">
                <div className="business-plan-icon-wrapper">
                  <BadgeDollarSign aria-hidden="true" size={22} />
                </div>
                <div className="business-plan-content">
                  <div className="business-plan-header-line">
                    <h3 className="business-plan-name">{plan.name}</h3>
                    <span className="business-plan-pricing">
                      {money(plan.priceMinor, plan.currency)}
                      <span className="business-plan-cycle">
                        /{plan.billingPeriod === 'YEARLY' ? 'year' : 'month'}
                      </span>
                    </span>
                    <span
                      className={`business-plan-status-pill ${plan.isActive ? 'active' : 'archived'}`}
                    >
                      {plan.isActive ? 'Active' : 'Archived'}
                    </span>
                    {assignedPlanIds.includes(plan.id) && (
                      <span className="business-plan-status-pill locked">
                        Assigned / locked
                      </span>
                    )}
                  </div>
                  <div className="business-plan-meta-line">
                    <span className="business-plan-code-tag">{plan.code}</span>
                    {plan.description && (
                      <span className="business-plan-desc">
                        {plan.description}
                      </span>
                    )}
                  </div>
                </div>
              </div>
              {plan.isActive && (
                <div className="business-plan-actions">
                  {!assignedPlanIds.includes(plan.id) && (
                    <MaterialButton
                      type="button"
                      variant="outlined"
                      size="small"
                      disabled={pending}
                      onClick={() => {
                        open(plan);
                      }}
                    >
                      Edit
                    </MaterialButton>
                  )}
                  <MaterialButton
                    type="button"
                    variant="outlined"
                    size="small"
                    color="secondary"
                    disabled={pending}
                    onClick={() => void archive(plan)}
                  >
                    Archive
                  </MaterialButton>
                </div>
              )}
            </div>
          ))}
        </div>
      </MaterialPanel>
    </div>
  );
}

interface SubscriptionDraft {
  planId: string;
  price: string;
  start: string;
  end: string;
  status: BusinessSubscription['status'];
}
interface PaymentDraft {
  amount: string;
  method: BusinessPayment['method'];
  paidAt: string;
  periodFrom: string;
  periodTo: string;
  reference: string;
  notes: string;
  idempotencyKey: string;
}
const blankSubscription = (): SubscriptionDraft => ({
  planId: '',
  price: '',
  start: nowDate(),
  end: endForPeriod(nowDate(), 'MONTHLY'),
  status: 'ACTIVE',
});
const blankPayment = (): PaymentDraft => ({
  amount: '',
  method: 'UPI',
  paidAt: nowDate(),
  periodFrom: nowDate(),
  periodTo: nowDate(),
  reference: '',
  notes: '',
  idempotencyKey: crypto.randomUUID(),
});

export function BusinessBillingWorkspace({
  token,
  onDirtyChange,
  onOpenPlans,
  selectedBusinessId,
  onSelectedBusinessChange,
}: {
  token: string;
  onDirtyChange?: (value: boolean) => void;
  onOpenPlans?: () => void;
  selectedBusinessId?: string;
  onSelectedBusinessChange?: (businessId: string) => void;
}) {
  const [businesses, setBusinesses] = useState<PlatformClinic[]>([]);
  const [plans, setPlans] = useState<BusinessPlan[]>([]);
  const [subscriptions, setSubscriptions] = useState<BusinessSubscription[]>(
    [],
  );
  const [payments, setPayments] = useState<BusinessPayment[]>([]);
  const [businessId, setBusinessId] = useState(selectedBusinessId ?? '');
  const [subscriptionDraft, setSubscriptionDraft] =
    useState<SubscriptionDraft>(blankSubscription);
  const [paymentDraft, setPaymentDraft] = useState<PaymentDraft | null>(null);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [loading, setLoading] = useState(true);
  const [paymentLoading, setPaymentLoading] = useState(false);
  const [paymentVersion, setPaymentVersion] = useState(0);
  const [pending, setPending] = useState(false);
  const [dirty, setDirty] = useState(false);

  function load() {
    setLoading(true);
    void Promise.all([
      apiRequest('/platform/clinics', platformClinicSchema.array(), { token }),
      apiRequest('/platform/business-plans', businessPlanSchema.array(), {
        token,
      }),
      apiRequest(
        '/platform/business-subscriptions',
        businessSubscriptionSchema.array(),
        { token },
      ),
    ])
      .then(([all, planList, subList]) => {
        const visible = all.filter((item) => item.portfolioWorkspace === true);
        setBusinesses(visible);
        setBusinessId((current) =>
          visible.some((item) => item.id === current)
            ? current
            : (visible[0]?.id ?? ''),
        );
        setPlans(planList);
        setSubscriptions(subList);
      })
      .catch((reason: unknown) => {
        setError(errorMessage(reason));
      })
      .finally(() => {
        setLoading(false);
      });
  }
  useEffect(load, [token]);
  useEffect(() => {
    onSelectedBusinessChange?.(businessId);
  }, [businessId, onSelectedBusinessChange]);
  useEffect(() => {
    if (!businessId) {
      setPayments([]);
      return;
    }
    let active = true;
    setPaymentLoading(true);
    setPayments([]);
    void apiRequest(
      `/platform/business-payments?businessId=${encodeURIComponent(businessId)}`,
      businessPaymentSchema.array(),
      { token },
    )
      .then((items) => {
        if (active) setPayments(items);
      })
      .catch((reason: unknown) => {
        if (active) setError(errorMessage(reason));
      })
      .finally(() => {
        if (active) setPaymentLoading(false);
      });
    return () => {
      active = false;
    };
  }, [businessId, token, paymentVersion]);
  useEffect(() => {
    onDirtyChange?.(dirty || paymentDraft !== null);
    return () => onDirtyChange?.(false);
  }, [dirty, onDirtyChange, paymentDraft]);

  const selected = useMemo(
    () => businesses.find((item) => item.id === businessId),
    [businesses, businessId],
  );
  const subscription = useMemo(
    () => subscriptions.find((item) => item.business.id === businessId),
    [subscriptions, businessId],
  );
  const history = useMemo(
    () => payments.filter((payment) => payment.businessId === businessId),
    [businessId, payments],
  );
  const eligiblePlans = plans.filter(
    (plan) => plan.isActive || plan.id === subscription?.plan.id,
  );
  useEffect(() => {
    const first = plans.find((plan) => plan.isActive);
    const initial = blankSubscription();
    setSubscriptionDraft(
      subscription
        ? {
            planId: subscription.plan.id,
            price: major(subscription.agreedPriceMinor),
            start: subscription.startsAt.slice(0, 10),
            end: subscription.endsAt.slice(0, 10),
            status: subscription.status,
          }
        : {
            ...initial,
            planId: first?.id ?? '',
            end: endForPeriod(initial.start, first?.billingPeriod ?? 'MONTHLY'),
          },
    );
    setPaymentDraft(null);
    setDirty(false);
  }, [businessId, subscription, plans]);

  async function saveSubscription(event: SubmitEvent) {
    event.preventDefault();
    if (!selected || paymentDraft !== null || pending) return;
    setPending(true);
    setError('');
    setNotice('');
    try {
      const result = await apiRequest(
        `/platform/businesses/${selected.id}/subscription`,
        businessSubscriptionSchema,
        {
          token,
          method: 'PUT',
          body: {
            planId: subscriptionDraft.planId,
            ...(subscriptionDraft.price.trim() === ''
              ? {}
              : { agreedPriceMinor: toMinor(subscriptionDraft.price) }),
            startsAt: dateTime(subscriptionDraft.start),
            endsAt: dateTime(subscriptionDraft.end),
            status: subscriptionDraft.status,
          },
        },
      );
      setDirty(false);
      setNotice(
        `${selected.name}: subscription ${result.status.toLowerCase()} saved.`,
      );
      setSubscriptions((current) => [
        ...current.filter((item) => item.business.id !== result.business.id),
        result,
      ]);
    } catch (reason) {
      setError(errorMessage(reason));
    } finally {
      setPending(false);
    }
  }

  async function recordPayment(event: SubmitEvent) {
    event.preventDefault();
    if (!subscription || !paymentDraft || pending) return;
    setPending(true);
    setError('');
    setNotice('');
    try {
      await apiRequest(
        `/platform/businesses/${businessId}/payments`,
        businessPaymentSchema,
        {
          token,
          method: 'POST',
          body: {
            idempotencyKey: paymentDraft.idempotencyKey,
            amountMinor: toMinor(paymentDraft.amount),
            method: paymentDraft.method,
            paidAt: dateTime(paymentDraft.paidAt),
            periodFrom: paymentDraft.periodFrom,
            periodTo: paymentDraft.periodTo,
            reference: paymentDraft.reference.trim() || null,
            notes: paymentDraft.notes.trim() || null,
          },
        },
      );
      setNotice('Payment recorded.');
      setPaymentDraft(null);
      setPaymentVersion((version) => version + 1);
    } catch (reason) {
      // Keep the same idempotency key across retries.
      setError(errorMessage(reason));
    } finally {
      setPending(false);
    }
  }

  return (
    <div className="workspace-content platform-workspace business-commerce">
      <section className="page-heading platform-heading">
        <div>
          <h1>Business billing</h1>
          <p>Manage subscriptions and record payments for each business.</p>
        </div>
      </section>
      <ErrorNotice error={error} notice={notice} />
      <MaterialPanel className="business-select-panel">
        <div className="business-select-field">
          <label htmlFor="billing-business">Business workspace</label>
          <MaterialSelect
            id="billing-business"
            value={businessId}
            disabled={loading || pending || businesses.length === 0}
            onChange={(e) => {
              if (
                (dirty || paymentDraft !== null) &&
                !window.confirm(
                  'Discard unsaved billing changes and switch business?',
                )
              )
                return;
              setError('');
              setNotice('');
              setBusinessId(e.target.value);
            }}
          >
            {businesses.length === 0 && (
              <option value="">
                {loading ? 'Loading businesses…' : 'No businesses'}
              </option>
            )}
            {businesses.map((business) => (
              <option key={business.id} value={business.id}>
                {business.name}
              </option>
            ))}
          </MaterialSelect>
        </div>
      </MaterialPanel>
      {selected && (
        <div className="business-billing-grid">
          <MaterialPanel className="business-billing-card">
            <div className="clinic-detail-section-heading">
              <div>
                <h2>
                  <Building2 size={20} aria-hidden="true" /> Subscription
                </h2>
                <p>
                  {subscription
                    ? `Current status: ${subscription.status}`
                    : 'Assign the first plan.'}
                </p>
              </div>
            </div>
            {eligiblePlans.length === 0 && !loading && (
              <div className="settings-v2-feedback error" role="status">
                <p>
                  No active business plan is available. Create a plan first,
                  then return here to assign it to {selected.name}.
                </p>
                {onOpenPlans && (
                  <MaterialButton
                    type="button"
                    variant="contained"
                    color="primary"
                    onClick={onOpenPlans}
                  >
                    Create a business plan
                  </MaterialButton>
                )}
              </div>
            )}
            <form
              onSubmit={(event) => void saveSubscription(event)}
              className="business-subscription-form"
            >
              <div className="form-grid">
                <label className="form-field-full">
                  <span>Business plan</span>
                  <MaterialSelect
                    required
                    value={subscriptionDraft.planId}
                    onChange={(e) => {
                      const plan = plans.find(
                        (item) => item.id === e.target.value,
                      );
                      setSubscriptionDraft({
                        ...subscriptionDraft,
                        planId: e.target.value,
                        price: plan ? major(plan.priceMinor) : '',
                        end: plan
                          ? endForPeriod(
                              subscriptionDraft.start,
                              plan.billingPeriod,
                            )
                          : subscriptionDraft.end,
                      });
                      setDirty(true);
                    }}
                  >
                    <option value="">Select a plan</option>
                    {eligiblePlans.map((plan) => (
                      <option key={plan.id} value={plan.id}>
                        {plan.name} · {money(plan.priceMinor, plan.currency)}
                      </option>
                    ))}
                  </MaterialSelect>
                </label>
                <label>
                  <span>Starts on</span>
                  <MaterialInput
                    type="date"
                    required
                    value={subscriptionDraft.start}
                    onChange={(e) => {
                      setSubscriptionDraft({
                        ...subscriptionDraft,
                        start: e.target.value,
                      });
                      setDirty(true);
                    }}
                  />
                </label>
                <label>
                  <span>First day without subscription access</span>
                  <MaterialInput
                    type="date"
                    required
                    min={subscriptionDraft.start}
                    value={subscriptionDraft.end}
                    onChange={(e) => {
                      setSubscriptionDraft({
                        ...subscriptionDraft,
                        end: e.target.value,
                      });
                      setDirty(true);
                    }}
                  />
                </label>
                <label>
                  <span>Agreed price (blank = plan price)</span>
                  <MaterialInput
                    min="0"
                    step="0.01"
                    type="number"
                    value={subscriptionDraft.price}
                    onChange={(e) => {
                      setSubscriptionDraft({
                        ...subscriptionDraft,
                        price: e.target.value,
                      });
                      setDirty(true);
                    }}
                  />
                </label>
                <label>
                  <span>Billing status</span>
                  <MaterialSelect
                    value={subscriptionDraft.status}
                    onChange={(e) => {
                      setSubscriptionDraft({
                        ...subscriptionDraft,
                        status: e.target.value as SubscriptionDraft['status'],
                      });
                      setDirty(true);
                    }}
                  >
                    {[
                      'ACTIVE',
                      'PAYMENT_DUE',
                      'GRACE_PERIOD',
                      'SUSPENDED',
                      'CANCELLED',
                    ].map((status) => (
                      <option key={status} value={status}>
                        {status.replace(/_/g, ' ')}
                      </option>
                    ))}
                  </MaterialSelect>
                </label>
              </div>
              <div className="form-submit-row">
                <MaterialButton
                  type="submit"
                  disabled={
                    pending ||
                    paymentDraft !== null ||
                    !subscriptionDraft.planId ||
                    eligiblePlans.length === 0
                  }
                  variant="contained"
                  color="primary"
                >
                  {pending && <LoaderCircle className="spin" size={16} />}
                  Save subscription
                </MaterialButton>
              </div>
            </form>
            <p className="field-help">
              Update billing status manually when a subscription changes.
            </p>
          </MaterialPanel>
          <MaterialPanel className="business-billing-card">
            <div className="clinic-detail-section-heading">
              <div>
                <h2>
                  <CreditCard size={20} aria-hidden="true" /> Payments
                </h2>
                <p>Latest 100 recorded payments</p>
              </div>
              {subscription && !paymentDraft && (
                <MaterialButton
                  variant="outlined"
                  size="small"
                  disabled={pending}
                  type="button"
                  onClick={() => {
                    const paidThrough = new Date(subscription.endsAt);
                    paidThrough.setUTCDate(paidThrough.getUTCDate() - 1);
                    setPaymentDraft({
                      ...blankPayment(),
                      amount: major(subscription.agreedPriceMinor),
                      periodFrom: subscription.startsAt.slice(0, 10),
                      periodTo: paidThrough.toISOString().slice(0, 10),
                    });
                    setError('');
                  }}
                >
                  <PlusCircle size={16} /> Record payment
                </MaterialButton>
              )}
            </div>
            {!subscription ? (
              <p className="muted-copy">
                Save a subscription before recording payments.
              </p>
            ) : (
              <>
                {paymentDraft && (
                  <form
                    onSubmit={(event) => void recordPayment(event)}
                    className="payment-draft-form"
                  >
                    <div className="form-grid">
                      <label>
                        <span>Amount ({subscription.currency})</span>
                        <MaterialInput
                          required
                          type="number"
                          min="0.01"
                          step="0.01"
                          value={paymentDraft.amount}
                          onChange={(e) => {
                            setPaymentDraft({
                              ...paymentDraft,
                              amount: e.target.value,
                            });
                          }}
                        />
                      </label>
                      <label>
                        <span>Payment method</span>
                        <MaterialSelect
                          value={paymentDraft.method}
                          onChange={(e) => {
                            setPaymentDraft({
                              ...paymentDraft,
                              method: e.target.value as PaymentDraft['method'],
                            });
                          }}
                        >
                          <option value="UPI">UPI</option>
                          <option value="BANK_TRANSFER">Bank transfer</option>
                          <option value="CASH">Cash</option>
                          <option value="CHEQUE">Cheque</option>
                          <option value="OTHER">Other</option>
                        </MaterialSelect>
                      </label>
                      <label>
                        <span>Paid on</span>
                        <MaterialInput
                          required
                          type="date"
                          value={paymentDraft.paidAt}
                          onChange={(e) => {
                            setPaymentDraft({
                              ...paymentDraft,
                              paidAt: e.target.value,
                            });
                          }}
                        />
                      </label>
                      <label>
                        <span>Transaction reference (optional)</span>
                        <MaterialInput
                          maxLength={120}
                          value={paymentDraft.reference}
                          onChange={(e) => {
                            setPaymentDraft({
                              ...paymentDraft,
                              reference: e.target.value,
                            });
                          }}
                        />
                      </label>
                      <label>
                        <span>Period from</span>
                        <MaterialInput
                          required
                          type="date"
                          value={paymentDraft.periodFrom}
                          onChange={(e) => {
                            setPaymentDraft({
                              ...paymentDraft,
                              periodFrom: e.target.value,
                            });
                          }}
                        />
                      </label>
                      <label>
                        <span>Period to</span>
                        <MaterialInput
                          required
                          type="date"
                          min={paymentDraft.periodFrom}
                          value={paymentDraft.periodTo}
                          onChange={(e) => {
                            setPaymentDraft({
                              ...paymentDraft,
                              periodTo: e.target.value,
                            });
                          }}
                        />
                      </label>
                      <label className="form-field-full">
                        <span>Internal notes (optional)</span>
                        <MaterialTextarea
                          rows={2}
                          maxLength={500}
                          value={paymentDraft.notes}
                          onChange={(e) => {
                            setPaymentDraft({
                              ...paymentDraft,
                              notes: e.target.value,
                            });
                          }}
                        />
                      </label>
                    </div>
                    <div className="platform-invitation-buttons payment-form-actions">
                      <MaterialButton
                        variant="outlined"
                        type="button"
                        onClick={() => {
                          setPaymentDraft(null);
                        }}
                      >
                        Cancel
                      </MaterialButton>
                      <MaterialButton
                        disabled={pending}
                        variant="contained"
                        color="primary"
                        type="submit"
                      >
                        {pending && <LoaderCircle className="spin" size={16} />}
                        Save payment
                      </MaterialButton>
                    </div>
                  </form>
                )}
              </>
            )}
            <div className="business-ledger-list">
              {paymentLoading ? (
                <p className="muted-copy">Loading payments…</p>
              ) : history.length === 0 ? (
                <p className="muted-copy">
                  No recorded payments for this business.
                </p>
              ) : (
                history.map((payment) => (
                  <div className="business-ledger-item" key={payment.id}>
                    <div className="business-ledger-icon">
                      <CreditCard size={18} aria-hidden="true" />
                    </div>
                    <div className="business-ledger-details">
                      <div className="business-ledger-top">
                        <strong className="business-ledger-amount">
                          {money(payment.amountMinor, payment.currency)}
                        </strong>
                        <span className="business-ledger-method">
                          {payment.method.replace(/_/g, ' ')}
                        </span>
                      </div>
                      <div className="business-ledger-meta">
                        <span>Paid: {payment.paidAt.slice(0, 10)}</span>
                        <span>
                          Period: {payment.periodFrom} – {payment.periodTo}
                        </span>
                        <span>
                          Plan:{' '}
                          {plans.find((plan) => plan.id === payment.planId)
                            ?.name ?? 'Archived plan'}
                        </span>
                      </div>
                      {payment.reference && (
                        <p className="business-ledger-ref">
                          Ref: {payment.reference}
                        </p>
                      )}
                    </div>
                  </div>
                ))
              )}
            </div>
          </MaterialPanel>
        </div>
      )}
    </div>
  );
}
