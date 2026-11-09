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
  Building2,
  CheckCircle2,
  ChevronRight,
  CircleAlert,
  CirclePlus,
  CreditCard,
  LoaderCircle,
  ReceiptText,
  Save,
  Search,
  UsersRound,
  X,
} from 'lucide-react';

import {
  clinicSubscriptionSchema,
  offlinePaymentListSchema,
  offlinePaymentSchema,
  paymentMethodValues,
  platformClinicSchema,
  platformPlanSchema,
  subscriptionStatusSchema,
  type ClinicSubscription,
  type OfflinePayment,
  type PaymentMethod,
  type PlatformClinic,
  type PlatformPlan,
  type SubscriptionStatus,
} from '@clinic/contracts';

import { apiRequest, errorMessage } from '../lib/api-client';
import { CurrencySelect } from './timezone-select';
import { SettingsConfirmDialog } from './settings/settings-ui';
import { ModalSurface } from './ui/modal-surface';

interface SubscriptionDraft {
  agreedPriceMinor: string;
  currency: string;
  doctorLimitOverride: string;
  endsOn: string;
  planId: string;
  receptionistLimitOverride: string;
  startsOn: string;
  status: SubscriptionStatus;
}

interface PaymentDraft {
  amountMinor: string;
  currency: string;
  idempotencyKey: string;
  method: PaymentMethod;
  notes: string;
  paidAt: string;
  periodFrom: string;
  periodTo: string;
  reference: string;
}

const subscriptionStatusLabels: Record<SubscriptionStatus, string> = {
  ACTIVE: 'Active',
  PAYMENT_DUE: 'Payment due',
  GRACE_PERIOD: 'Grace period',
  SUSPENDED: 'Suspended',
  CANCELLED: 'Cancelled',
};

const paymentMethodLabels: Record<PaymentMethod, string> = {
  UPI: 'UPI',
  BANK_TRANSFER: 'Bank transfer',
  CASH: 'Cash',
  CHEQUE: 'Cheque',
  OTHER: 'Other',
};

export function PlatformBillingWorkspace({
  onDirtyChange,
  token,
}: {
  onDirtyChange?: (dirty: boolean) => void;
  token: string;
}) {
  const [clinics, setClinics] = useState<PlatformClinic[]>([]);
  const [plans, setPlans] = useState<PlatformPlan[]>([]);
  const [subscriptions, setSubscriptions] = useState<ClinicSubscription[]>([]);
  const [payments, setPayments] = useState<OfflinePayment[]>([]);
  const [paymentsTruncated, setPaymentsTruncated] = useState(false);
  const [paymentCursor, setPaymentCursor] = useState<string | null>(null);
  const [paymentsLoading, setPaymentsLoading] = useState(false);
  const [selectedClinicId, setSelectedClinicId] = useState('');
  const [subscriptionDraft, setSubscriptionDraft] =
    useState<SubscriptionDraft | null>(null);
  const [paymentDraft, setPaymentDraft] = useState<PaymentDraft | null>(null);
  const [showPaymentForm, setShowPaymentForm] = useState(false);
  const [pendingClinicId, setPendingClinicId] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [savingSubscription, setSavingSubscription] = useState(false);
  const [savingPayment, setSavingPayment] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [clinicSearch, setClinicSearch] = useState('');

  function load(preferredClinicId?: string): void {
    setLoading(true);
    setError('');
    void Promise.all([
      apiRequest('/platform/clinics', platformClinicSchema.array(), { token }),
      apiRequest('/platform/plans', platformPlanSchema.array(), { token }),
      apiRequest('/platform/subscriptions', clinicSubscriptionSchema.array(), {
        token,
      }),
    ])
      .then(([clinicItems, planItems, subscriptionItems]) => {
        setClinics(clinicItems);
        setPlans(planItems);
        setSubscriptions(subscriptionItems);
        const requested = preferredClinicId ?? selectedClinicId;
        const nextClinicId = clinicItems.some(({ id }) => id === requested)
          ? requested
          : (clinicItems[0]?.id ?? '');
        setSelectedClinicId(nextClinicId);
        loadPayments(nextClinicId);
      })
      .catch((reason: unknown) => {
        setError(errorMessage(reason));
      })
      .finally(() => {
        setLoading(false);
      });
  }

  function loadPayments(
    clinicId: string,
    cursor?: string,
    append = false,
  ): void {
    if (clinicId === '') {
      setPayments([]);
      setPaymentCursor(null);
      setPaymentsTruncated(false);
      return;
    }
    setPaymentsLoading(true);
    const query = new URLSearchParams({ clinicId, limit: '100' });
    if (cursor !== undefined) query.set('cursor', cursor);
    void apiRequest(
      `/platform/payments?${query.toString()}`,
      offlinePaymentListSchema,
      { token },
    )
      .then((result) => {
        setPayments((current) =>
          append ? [...current, ...result.items] : result.items,
        );
        setPaymentCursor(result.nextCursor);
        setPaymentsTruncated(result.nextCursor !== null);
      })
      .catch((reason: unknown) => {
        setError(errorMessage(reason));
      })
      .finally(() => {
        setPaymentsLoading(false);
      });
  }

  useEffect(() => {
    load();
    // load is intentionally scoped to token changes; mutations call it directly.
  }, [token]);

  const selectedClinic = useMemo(
    () => clinics.find(({ id }) => id === selectedClinicId),
    [clinics, selectedClinicId],
  );
  const filteredClinics = useMemo(() => {
    const query = clinicSearch.trim().toLocaleLowerCase();
    if (query === '') return clinics;
    return clinics.filter((clinic) =>
      `${clinic.name} ${clinic.slug}`.toLocaleLowerCase().includes(query),
    );
  }, [clinicSearch, clinics]);
  const selectedSubscription = useMemo(
    () => subscriptions.find(({ clinic }) => clinic.id === selectedClinicId),
    [selectedClinicId, subscriptions],
  );
  const activePlans = useMemo(
    () => plans.filter(({ isActive }) => isActive),
    [plans],
  );
  const selectedDraftPlan = useMemo(
    () => plans.find(({ id }) => id === subscriptionDraft?.planId),
    [plans, subscriptionDraft?.planId],
  );
  const selectedPayments = useMemo(
    () =>
      payments
        .filter(({ clinic }) => clinic.id === selectedClinicId)
        .sort(
          (left, right) => Date.parse(right.paidAt) - Date.parse(left.paidAt),
        ),
    [payments, selectedClinicId],
  );

  useEffect(() => {
    if (selectedClinic === undefined) {
      setSubscriptionDraft(null);
      setPaymentDraft(null);
      setShowPaymentForm(false);
      return;
    }
    setSubscriptionDraft(
      subscriptionDraftFor(selectedClinic, selectedSubscription, activePlans),
    );
    setPaymentDraft(paymentDraftFor(selectedClinic, selectedSubscription));
    setShowPaymentForm(false);
    setError('');
    setNotice('');
  }, [activePlans, selectedClinic, selectedSubscription]);

  const subscriptionDirty = useMemo(() => {
    if (selectedClinic === undefined || subscriptionDraft === null)
      return false;
    const baseline = subscriptionDraftFor(
      selectedClinic,
      selectedSubscription,
      activePlans,
    );
    return !sameSubscriptionDraft(subscriptionDraft, baseline);
  }, [activePlans, selectedClinic, selectedSubscription, subscriptionDraft]);

  // Opening the payment form represents an in-progress immutable receipt.
  // Treat it as unsaved until it is recorded or explicitly closed so navigation
  // can never drop payment data silently.
  const paymentDirty = showPaymentForm;

  const dirty = subscriptionDirty || paymentDirty;

  useEffect(() => {
    onDirtyChange?.(dirty);
  }, [dirty, onDirtyChange]);

  useEffect(
    () => () => {
      onDirtyChange?.(false);
    },
    [onDirtyChange],
  );

  function requestClinicChange(clinicId: string): void {
    if (clinicId === selectedClinicId) return;
    if (dirty) {
      setPendingClinicId(clinicId);
      return;
    }
    setSelectedClinicId(clinicId);
    loadPayments(clinicId);
  }

  function changePlan(planId: string): void {
    if (subscriptionDraft === null) return;
    const plan = plans.find(({ id }) => id === planId);
    if (plan === undefined) return;
    setSubscriptionDraft({
      ...subscriptionDraft,
      agreedPriceMinor: String(plan.priceMinor),
      currency: plan.currency,
      endsOn:
        selectedSubscription === undefined
          ? defaultEndDate(subscriptionDraft.startsOn, plan.billingPeriod)
          : subscriptionDraft.endsOn,
      planId,
    });
  }

  function submitSubscription(event: SyntheticEvent<HTMLFormElement>): void {
    event.preventDefault();
    if (
      selectedClinic === undefined ||
      subscriptionDraft === null ||
      subscriptionDraft.planId === ''
    ) {
      return;
    }
    const priceMinor = parseWholeNumber(subscriptionDraft.agreedPriceMinor);
    const doctorLimitOverride = parseOptionalWholeNumber(
      subscriptionDraft.doctorLimitOverride,
    );
    const receptionistLimitOverride = parseOptionalWholeNumber(
      subscriptionDraft.receptionistLimitOverride,
    );
    if (
      priceMinor === null ||
      doctorLimitOverride === undefined ||
      receptionistLimitOverride === undefined
    ) {
      setError(
        'Price and staff limit overrides must be whole numbers of zero or more.',
      );
      return;
    }
    if (
      subscriptionDraft.startsOn === '' ||
      subscriptionDraft.endsOn === '' ||
      subscriptionDraft.endsOn < subscriptionDraft.startsOn
    ) {
      setError('Choose a valid subscription start and end date.');
      return;
    }

    const existing = selectedSubscription;
    const body = {
      agreedPriceMinor: priceMinor,
      currency: subscriptionDraft.currency,
      doctorLimitOverride,
      endsAt:
        existing !== undefined &&
        isoDate(existing.endsAt) === subscriptionDraft.endsOn
          ? existing.endsAt
          : endOfDayIso(subscriptionDraft.endsOn),
      planId: subscriptionDraft.planId,
      receptionistLimitOverride,
      startsAt:
        existing !== undefined &&
        isoDate(existing.startsAt) === subscriptionDraft.startsOn
          ? existing.startsAt
          : startOfDayIso(subscriptionDraft.startsOn),
      status: subscriptionDraft.status,
    };

    setSavingSubscription(true);
    setError('');
    setNotice('');
    void apiRequest(
      `/platform/clinics/${selectedClinic.id}/subscription`,
      clinicSubscriptionSchema,
      {
        body,
        method: existing === undefined ? 'POST' : 'PATCH',
        token,
      },
    )
      .then((saved) => {
        setNotice(
          existing === undefined
            ? `Subscription created for ${selectedClinic.name}.`
            : `Subscription updated for ${selectedClinic.name}.`,
        );
        setSubscriptions((current) => [
          ...current.filter(({ clinic }) => clinic.id !== saved.clinic.id),
          saved,
        ]);
      })
      .catch((reason: unknown) => {
        setError(errorMessage(reason));
      })
      .finally(() => {
        setSavingSubscription(false);
      });
  }

  function submitPayment(event: SyntheticEvent<HTMLFormElement>): void {
    event.preventDefault();
    if (selectedClinic === undefined || paymentDraft === null) return;
    const amountMinor = parsePositiveWholeNumber(paymentDraft.amountMinor);
    if (amountMinor === null) {
      setError('Payment amount must be a whole number greater than zero.');
      return;
    }
    if (
      paymentDraft.periodFrom === '' ||
      paymentDraft.periodTo === '' ||
      paymentDraft.periodTo < paymentDraft.periodFrom
    ) {
      setError('Choose a valid payment period.');
      return;
    }
    if (paymentDraft.paidAt === '') {
      setError('Choose when the payment was received.');
      return;
    }

    setSavingPayment(true);
    setError('');
    setNotice('');
    void apiRequest(
      `/platform/clinics/${selectedClinic.id}/payments`,
      offlinePaymentSchema,
      {
        body: {
          amountMinor,
          currency: paymentDraft.currency,
          idempotencyKey: paymentDraft.idempotencyKey,
          method: paymentDraft.method,
          notes: nullableTrimmed(paymentDraft.notes),
          paidAt: localDateTimeToIso(paymentDraft.paidAt),
          periodFrom: paymentDraft.periodFrom,
          periodTo: paymentDraft.periodTo,
          reference: nullableTrimmed(paymentDraft.reference),
          ...(selectedSubscription === undefined
            ? {}
            : { subscriptionId: selectedSubscription.id }),
        },
        method: 'POST',
        token,
      },
    )
      .then((created) => {
        setPayments((current) => [created, ...current]);
        setNotice(
          `Payment recorded for ${selectedClinic.name}. Subscription dates and status were not changed automatically.`,
        );
        setPaymentDraft(paymentDraftFor(selectedClinic, selectedSubscription));
        setShowPaymentForm(false);
      })
      .catch((reason: unknown) => {
        setError(errorMessage(reason));
      })
      .finally(() => {
        setSavingPayment(false);
      });
  }

  return (
    <div className="workspace-content platform-workspace">
      <section className="page-heading platform-heading">
        <div>
          <p className="section-kicker">Provider billing</p>
          <h1>Billing</h1>
          <p>
            Manage clinic subscriptions and record offline payments without
            changing billing state behind the scenes.
          </p>
        </div>
        <MaterialButton
          variant="outlined"
          color="secondary"
          className="secondary-action-button"
          disabled={loading || dirty}
          onClick={() => {
            load(selectedClinicId);
          }}
          type="button"
        >
          {loading ? (
            <LoaderCircle className="spin" size={17} />
          ) : (
            <ReceiptText size={17} />
          )}
          {loading ? 'Refreshing…' : 'Refresh billing'}
        </MaterialButton>
      </section>

      {error !== '' && (
        <div className="inline-error" role="alert">
          <CircleAlert size={17} /> {error}
        </div>
      )}
      {notice !== '' && <div className="success-banner">{notice}</div>}

      <div className="provider-clinic-layout">
        <section className="clinic-directory" aria-label="Billing clinics">
          <div className="clinic-directory-heading">
            <div>
              <h2>Clinics</h2>
              <p>
                {filteredClinics.length} of {clinics.length}
              </p>
            </div>
          </div>
          <label className="platform-clinic-search clinic-field-frame">
            <span className="sr-only">Search billing clinics</span>
            <Search aria-hidden="true" size={17} />
            <MaterialInput
              placeholder="Search clinics"
              type="search"
              value={clinicSearch}
              onChange={(event) => {
                setClinicSearch(event.target.value);
              }}
            />
            {clinicSearch !== '' && (
              <MaterialButton
                aria-label="Clear billing clinic search"
                type="button"
                onClick={() => {
                  setClinicSearch('');
                }}
              >
                <X aria-hidden="true" size={15} />
              </MaterialButton>
            )}
          </label>
          {loading ? (
            <p className="muted-copy">
              <LoaderCircle className="spin" size={17} /> Loading billing…
            </p>
          ) : clinics.length === 0 ? (
            <div className="clinic-directory-empty">
              <Building2 size={26} />
              <strong>No clinics yet</strong>
              <p>Create a clinic before assigning a subscription.</p>
            </div>
          ) : filteredClinics.length === 0 ? (
            <div className="clinic-directory-empty">
              <Search aria-hidden="true" size={26} />
              <strong>No matching clinics</strong>
              <p>Try a clinic name or slug.</p>
            </div>
          ) : (
            <div className="clinic-directory-list">
              {filteredClinics.map((clinic) => {
                const subscription = subscriptions.find(
                  ({ clinic: subscriptionClinic }) =>
                    subscriptionClinic.id === clinic.id,
                );
                return (
                  <MaterialButton
                    aria-current={
                      clinic.id === selectedClinicId ? 'page' : undefined
                    }
                    className={clinic.id === selectedClinicId ? 'active' : ''}
                    key={clinic.id}
                    onClick={() => {
                      requestClinicChange(clinic.id);
                    }}
                    type="button"
                  >
                    <span className="clinic-avatar">
                      {clinic.name.slice(0, 2).toUpperCase()}
                    </span>
                    <span>
                      <strong>{clinic.name}</strong>
                      <small>
                        {subscription === undefined
                          ? 'No subscription'
                          : `${subscription.plan.name} · ${subscriptionStatusLabels[subscription.status]}`}
                      </small>
                    </span>
                    <ChevronRight aria-hidden="true" size={18} />
                  </MaterialButton>
                );
              })}
            </div>
          )}
        </section>

        <MaterialPanel className="clinic-detail-panel">
          {selectedClinic === undefined || subscriptionDraft === null ? (
            <div className="clinic-detail-empty">
              <BadgeDollarSign size={30} />
              <h2>Select a clinic</h2>
              <p>Choose a clinic to manage subscription and payment records.</p>
            </div>
          ) : (
            <>
              <div className="clinic-detail-header">
                <div>
                  <span className="clinic-avatar large">
                    {selectedClinic.name.slice(0, 2).toUpperCase()}
                  </span>
                  <div>
                    <p className="section-kicker">Clinic billing</p>
                    <h2>{selectedClinic.name}</h2>
                  </div>
                </div>
                <SubscriptionBadge subscription={selectedSubscription} />
              </div>

              {selectedSubscription !== undefined && (
                <div className="clinic-fact-grid">
                  <BillingFact
                    icon={CreditCard}
                    label="Plan"
                    value={selectedSubscription.plan.name}
                  />
                  <BillingFact
                    icon={BadgeDollarSign}
                    label="Agreed price"
                    value={formatMoney(
                      selectedSubscription.agreedPriceMinor,
                      selectedSubscription.currency,
                    )}
                  />
                  <BillingFact
                    icon={UsersRound}
                    label="Doctors"
                    value={`${String(selectedSubscription.activeDoctorCount)} / ${String(selectedSubscription.effectiveDoctorLimit)}`}
                    warning={selectedSubscription.doctorOverLimit}
                  />
                  <BillingFact
                    icon={UsersRound}
                    label="Receptionists"
                    value={`${String(selectedSubscription.activeReceptionistCount)} / ${String(selectedSubscription.effectiveReceptionistLimit)}`}
                    warning={selectedSubscription.receptionistOverLimit}
                  />
                </div>
              )}

              <form
                className="create-clinic-panel"
                onSubmit={submitSubscription}
              >
                <div className="clinic-detail-section-heading">
                  <div>
                    <span className="detail-icon">
                      <CreditCard aria-hidden="true" size={20} />
                    </span>
                    <div>
                      <h3>
                        {selectedSubscription === undefined
                          ? 'Assign subscription'
                          : 'Subscription settings'}
                      </h3>
                      <p>
                        Plan, commercial terms, lifecycle status and staff limit
                        overrides are explicit provider-controlled changes.
                      </p>
                    </div>
                  </div>
                </div>

                {activePlans.length === 0 &&
                selectedSubscription === undefined ? (
                  <div className="inline-error" role="alert">
                    <CircleAlert size={17} /> Create an active plan before
                    assigning a subscription.
                  </div>
                ) : (
                  <div className="form-grid">
                    <label>
                      <span>Plan</span>
                      <MaterialSelect
                        required
                        value={subscriptionDraft.planId}
                        onChange={(event) => {
                          changePlan(event.target.value);
                        }}
                      >
                        {selectedSubscription !== undefined &&
                          !plans.some(
                            ({ id, isActive }) =>
                              id === selectedSubscription.plan.id && isActive,
                          ) && (
                            <option value={selectedSubscription.plan.id}>
                              {selectedSubscription.plan.name} (archived)
                            </option>
                          )}
                        {activePlans.map((plan) => (
                          <option key={plan.id} value={plan.id}>
                            {plan.name} ·{' '}
                            {formatMoney(plan.priceMinor, plan.currency)}
                          </option>
                        ))}
                      </MaterialSelect>
                    </label>
                    <label>
                      <span>Status</span>
                      <MaterialSelect
                        value={subscriptionDraft.status}
                        onChange={(event) => {
                          setSubscriptionDraft({
                            ...subscriptionDraft,
                            status: subscriptionStatusSchema.parse(
                              event.target.value,
                            ),
                          });
                        }}
                      >
                        {subscriptionStatusSchema.options.map((status) => (
                          <option key={status} value={status}>
                            {subscriptionStatusLabels[status]}
                          </option>
                        ))}
                      </MaterialSelect>
                    </label>
                    <label>
                      <span>Agreed price (minor units)</span>
                      <MaterialInput
                        required
                        aria-describedby="subscription-price-help"
                        min={0}
                        step={1}
                        type="number"
                        value={subscriptionDraft.agreedPriceMinor}
                        onChange={(event) => {
                          setSubscriptionDraft({
                            ...subscriptionDraft,
                            agreedPriceMinor: event.target.value,
                          });
                        }}
                      />
                      <small
                        className="field-help"
                        id="subscription-price-help"
                      >
                        {pricePreview(
                          subscriptionDraft.agreedPriceMinor,
                          subscriptionDraft.currency,
                        )}
                      </small>
                    </label>
                    <CurrencySelect
                      helpId="subscription-currency-help"
                      helpText="Offline payments linked to this subscription must use the same currency."
                      label="Subscription currency"
                      value={subscriptionDraft.currency}
                      onChange={(currency) => {
                        setSubscriptionDraft({
                          ...subscriptionDraft,
                          currency,
                        });
                      }}
                    />
                    <label className="platform-date-field">
                      <span>Starts on</span>
                      <MaterialInput
                        required
                        type="date"
                        value={subscriptionDraft.startsOn}
                        onChange={(event) => {
                          setSubscriptionDraft({
                            ...subscriptionDraft,
                            startsOn: event.target.value,
                          });
                        }}
                      />
                    </label>
                    <label className="platform-date-field">
                      <span>Ends on</span>
                      <MaterialInput
                        required
                        min={subscriptionDraft.startsOn}
                        type="date"
                        value={subscriptionDraft.endsOn}
                        onChange={(event) => {
                          setSubscriptionDraft({
                            ...subscriptionDraft,
                            endsOn: event.target.value,
                          });
                        }}
                      />
                    </label>
                    <label>
                      <span>Doctor limit override</span>
                      <MaterialInput
                        min={0}
                        placeholder="Use plan limit"
                        step={1}
                        type="number"
                        value={subscriptionDraft.doctorLimitOverride}
                        onChange={(event) => {
                          setSubscriptionDraft({
                            ...subscriptionDraft,
                            doctorLimitOverride: event.target.value,
                          });
                        }}
                      />
                    </label>
                    <label>
                      <span>Receptionist limit override</span>
                      <MaterialInput
                        min={0}
                        placeholder="Use plan limit"
                        step={1}
                        type="number"
                        value={subscriptionDraft.receptionistLimitOverride}
                        onChange={(event) => {
                          setSubscriptionDraft({
                            ...subscriptionDraft,
                            receptionistLimitOverride: event.target.value,
                          });
                        }}
                      />
                    </label>
                  </div>
                )}

                {subscriptionDraft.planId !== '' && (
                  <section
                    className="plan-effective-access-preview"
                    aria-live="polite"
                  >
                    <h4>Effective-access preview</h4>
                    <p>
                      This clinic will receive:{' '}
                      {selectedDraftPlan !== undefined &&
                      selectedDraftPlan.features.length > 0
                        ? selectedDraftPlan.features
                            .map(humanizeFeature)
                            .join(', ')
                        : 'no paid features'}
                      . Access is also constrained by subscription status,
                      dates, and each staff member's permissions.
                    </p>
                  </section>
                )}

                <MaterialButton
                  variant="contained"
                  color="primary"
                  className="primary-action-button settings-save"
                  disabled={
                    savingSubscription ||
                    (activePlans.length === 0 &&
                      selectedSubscription === undefined) ||
                    (selectedSubscription !== undefined && !subscriptionDirty)
                  }
                  type="submit"
                >
                  {savingSubscription ? (
                    <LoaderCircle className="spin" size={17} />
                  ) : selectedSubscription === undefined ? (
                    <CirclePlus size={17} />
                  ) : (
                    <Save size={17} />
                  )}
                  {savingSubscription
                    ? 'Saving…'
                    : selectedSubscription === undefined
                      ? 'Create subscription'
                      : 'Save subscription'}
                </MaterialButton>
              </form>

              <MaterialPanel className="create-clinic-panel">
                <div className="clinic-detail-section-heading">
                  <div>
                    <span className="detail-icon">
                      <ReceiptText aria-hidden="true" size={20} />
                    </span>
                    <div>
                      <h3>Offline payments</h3>
                      <p>
                        Payment records are immutable receipts. Recording one
                        does not automatically extend or reactivate a
                        subscription.
                      </p>
                    </div>
                  </div>
                  <MaterialButton
                    variant="outlined"
                    color="secondary"
                    className="secondary-action-button"
                    onClick={() => {
                      setPaymentDraft(
                        paymentDraftFor(selectedClinic, selectedSubscription),
                      );
                      setShowPaymentForm((current) => !current);
                      setError('');
                    }}
                    type="button"
                  >
                    <CirclePlus size={17} />
                    {showPaymentForm ? 'Close payment form' : 'Record payment'}
                  </MaterialButton>
                </div>

                {showPaymentForm && paymentDraft !== null && (
                  <ModalSurface
                    ariaLabel="Record payment"
                    className="desktop-drawer desktop-drawer-wide platform-payment-drawer"
                    onDismiss={() => {
                      setShowPaymentForm(false);
                    }}
                  >
                    <header className="desktop-drawer-header">
                      <div>
                        <p className="section-kicker">Offline billing</p>
                        <h2>Record payment</h2>
                        <p>
                          Payment records are immutable receipts. Recording one
                          does not automatically extend or reactivate a
                          subscription.
                        </p>
                      </div>
                      <MaterialButton
                        aria-label="Close payment panel"
                        className="quiet-button"
                        type="button"
                        onClick={() => {
                          setShowPaymentForm(false);
                        }}
                      >
                        <X aria-hidden="true" size={18} />
                      </MaterialButton>
                    </header>

                    <form
                      className="desktop-drawer-form"
                      onSubmit={submitPayment}
                    >
                      <div className="desktop-drawer-body">
                        <div className="form-grid">
                          <label>
                            <span>Amount (minor units)</span>
                            <MaterialInput
                              required
                              aria-describedby="payment-amount-help"
                              min={1}
                              step={1}
                              type="number"
                              value={paymentDraft.amountMinor}
                              onChange={(event) => {
                                setPaymentDraft({
                                  ...paymentDraft,
                                  amountMinor: event.target.value,
                                });
                              }}
                            />
                            <small
                              className="field-help"
                              id="payment-amount-help"
                            >
                              {pricePreview(
                                paymentDraft.amountMinor,
                                paymentDraft.currency,
                              )}
                            </small>
                          </label>
                          <label>
                            <span>Payment currency</span>
                            <MaterialInput
                              aria-describedby="payment-currency-help"
                              readOnly
                              value={paymentDraft.currency}
                            />
                            <small
                              className="field-help"
                              id="payment-currency-help"
                            >
                              {selectedSubscription === undefined
                                ? 'Unlinked payments use the clinic currency.'
                                : 'Linked payments use the subscription currency.'}
                            </small>
                          </label>
                          <label>
                            <span>Method</span>
                            <MaterialSelect
                              value={paymentDraft.method}
                              onChange={(event) => {
                                setPaymentDraft({
                                  ...paymentDraft,
                                  method: event.target.value as PaymentMethod,
                                });
                              }}
                            >
                              {paymentMethodValues.map((method) => (
                                <option key={method} value={method}>
                                  {paymentMethodLabels[method]}
                                </option>
                              ))}
                            </MaterialSelect>
                          </label>
                          <label>
                            <span>Paid at</span>
                            <MaterialInput
                              required
                              type="datetime-local"
                              value={paymentDraft.paidAt}
                              onChange={(event) => {
                                setPaymentDraft({
                                  ...paymentDraft,
                                  paidAt: event.target.value,
                                });
                              }}
                            />
                          </label>
                          <label className="platform-date-field">
                            <span>Period from</span>
                            <MaterialInput
                              required
                              type="date"
                              value={paymentDraft.periodFrom}
                              onChange={(event) => {
                                setPaymentDraft({
                                  ...paymentDraft,
                                  periodFrom: event.target.value,
                                });
                              }}
                            />
                          </label>
                          <label className="platform-date-field">
                            <span>Period to</span>
                            <MaterialInput
                              required
                              min={paymentDraft.periodFrom}
                              type="date"
                              value={paymentDraft.periodTo}
                              onChange={(event) => {
                                setPaymentDraft({
                                  ...paymentDraft,
                                  periodTo: event.target.value,
                                });
                              }}
                            />
                          </label>
                          <label>
                            <span>Reference</span>
                            <MaterialInput
                              maxLength={160}
                              placeholder="UTR, cheque number, receipt…"
                              value={paymentDraft.reference}
                              onChange={(event) => {
                                setPaymentDraft({
                                  ...paymentDraft,
                                  reference: event.target.value,
                                });
                              }}
                            />
                          </label>
                          <label>
                            <span>Notes</span>
                            <MaterialTextarea
                              maxLength={2000}
                              rows={3}
                              value={paymentDraft.notes}
                              onChange={(event) => {
                                setPaymentDraft({
                                  ...paymentDraft,
                                  notes: event.target.value,
                                });
                              }}
                            />
                          </label>
                        </div>
                      </div>

                      <footer className="desktop-drawer-footer">
                        <MaterialButton
                          variant="outlined"
                          color="secondary"
                          className="secondary-action-button"
                          disabled={savingPayment}
                          type="button"
                          onClick={() => {
                            setShowPaymentForm(false);
                          }}
                        >
                          Cancel
                        </MaterialButton>
                        <MaterialButton
                          variant="contained"
                          color="primary"
                          className="primary-action-button settings-save"
                          disabled={savingPayment}
                          type="submit"
                        >
                          {savingPayment ? (
                            <LoaderCircle className="spin" size={17} />
                          ) : (
                            <ReceiptText size={17} />
                          )}
                          {savingPayment ? 'Recording…' : 'Record payment'}
                        </MaterialButton>
                      </footer>
                    </form>
                  </ModalSurface>
                )}

                <PaymentHistory
                  loading={paymentsLoading}
                  onLoadMore={() => {
                    if (paymentCursor !== null) {
                      loadPayments(selectedClinicId, paymentCursor, true);
                    }
                  }}
                  payments={selectedPayments}
                  truncated={paymentsTruncated}
                />
              </MaterialPanel>
            </>
          )}
        </MaterialPanel>
      </div>

      {pendingClinicId !== null && (
        <SettingsConfirmDialog
          confirmLabel="Discard changes"
          description="You have unsaved billing changes. Discard them and switch clinics?"
          onCancel={() => {
            setPendingClinicId(null);
          }}
          onConfirm={() => {
            const nextClinicId = pendingClinicId;
            setPendingClinicId(null);
            setSelectedClinicId(nextClinicId);
            loadPayments(nextClinicId);
          }}
          pending={false}
          title="Discard billing changes?"
        />
      )}
    </div>
  );
}

function SubscriptionBadge({
  subscription,
}: {
  subscription: ClinicSubscription | undefined;
}) {
  if (subscription === undefined) {
    return (
      <span className="clinic-connection-status attention">
        No subscription
      </span>
    );
  }
  const healthy = subscription.status === 'ACTIVE';
  const warning = ['PAYMENT_DUE', 'GRACE_PERIOD'].includes(subscription.status);
  return (
    <span
      className={`clinic-connection-status ${
        healthy ? 'ready' : warning ? 'pending' : 'attention'
      }`}
    >
      {healthy ? <CheckCircle2 size={16} /> : <CircleAlert size={16} />}
      {subscriptionStatusLabels[subscription.status]}
    </span>
  );
}

function BillingFact({
  icon: Icon,
  label,
  value,
  warning = false,
}: {
  icon: typeof Building2;
  label: string;
  value: string;
  warning?: boolean;
}) {
  return (
    <div className="clinic-fact">
      <Icon aria-hidden="true" size={18} />
      <span>
        <small>{label}</small>
        <strong>{value}</strong>
        {warning && <small>Over limit</small>}
      </span>
    </div>
  );
}

function PaymentHistory({
  loading,
  onLoadMore,
  payments,
  truncated,
}: {
  loading: boolean;
  onLoadMore: () => void;
  payments: OfflinePayment[];
  truncated: boolean;
}) {
  if (payments.length === 0) {
    return (
      <div className="clinic-directory-empty">
        <ReceiptText size={26} />
        <strong>No payments recorded</strong>
        <p>Recorded offline payments for this clinic will appear here.</p>
      </div>
    );
  }
  return (
    <div className="clinic-directory-list" aria-label="Payment history">
      {payments.map((payment) => (
        <div className="clinic-fact" key={payment.id}>
          <ReceiptText aria-hidden="true" size={18} />
          <span>
            <strong>
              {formatMoney(payment.amountMinor, payment.currency)}
            </strong>
            <small>
              {paymentMethodLabels[payment.method]} ·{' '}
              {formatDate(payment.paidAt)} · {payment.periodFrom} →{' '}
              {payment.periodTo}
            </small>
            <small>
              {payment.subscription === null
                ? 'Unlinked payment'
                : payment.subscription.plan.name}
              {payment.reference === null ? '' : ` · ${payment.reference}`}
            </small>
          </span>
        </div>
      ))}
      {truncated && (
        <MaterialButton
          variant="outlined"
          color="secondary"
          className="secondary-action-button"
          disabled={loading}
          onClick={onLoadMore}
          type="button"
        >
          {loading ? 'Loading payments…' : 'Load older payments'}
        </MaterialButton>
      )}
    </div>
  );
}

function subscriptionDraftFor(
  clinic: PlatformClinic,
  subscription: ClinicSubscription | undefined,
  activePlans: PlatformPlan[],
): SubscriptionDraft {
  if (subscription !== undefined) {
    return {
      agreedPriceMinor: String(subscription.agreedPriceMinor),
      currency: subscription.currency,
      doctorLimitOverride:
        subscription.doctorLimitOverride === null
          ? ''
          : String(subscription.doctorLimitOverride),
      endsOn: isoDate(subscription.endsAt),
      planId: subscription.plan.id,
      receptionistLimitOverride:
        subscription.receptionistLimitOverride === null
          ? ''
          : String(subscription.receptionistLimitOverride),
      startsOn: isoDate(subscription.startsAt),
      status: subscription.status,
    };
  }
  const plan = activePlans[0];
  const startsOn = todayDate();
  return {
    agreedPriceMinor: plan === undefined ? '0' : String(plan.priceMinor),
    currency: plan?.currency ?? clinic.currency,
    doctorLimitOverride: '',
    endsOn: defaultEndDate(startsOn, plan?.billingPeriod ?? 'MONTHLY'),
    planId: plan?.id ?? '',
    receptionistLimitOverride: '',
    startsOn,
    status: 'ACTIVE',
  };
}

function paymentDraftFor(
  clinic: PlatformClinic,
  subscription: ClinicSubscription | undefined,
): PaymentDraft {
  const today = todayDate();
  return {
    amountMinor:
      subscription === undefined ? '' : String(subscription.agreedPriceMinor),
    currency: subscription?.currency ?? clinic.currency,
    idempotencyKey: crypto.randomUUID(),
    method: 'UPI',
    notes: '',
    paidAt: localDateTimeNow(),
    periodFrom:
      subscription === undefined ? today : isoDate(subscription.startsAt),
    periodTo: subscription === undefined ? today : isoDate(subscription.endsAt),
    reference: '',
  };
}

function humanizeFeature(feature: string): string {
  return feature.replaceAll('_', ' ');
}

function sameSubscriptionDraft(
  left: SubscriptionDraft,
  right: SubscriptionDraft,
): boolean {
  return (
    left.agreedPriceMinor === right.agreedPriceMinor &&
    left.currency === right.currency &&
    left.doctorLimitOverride === right.doctorLimitOverride &&
    left.endsOn === right.endsOn &&
    left.planId === right.planId &&
    left.receptionistLimitOverride === right.receptionistLimitOverride &&
    left.startsOn === right.startsOn &&
    left.status === right.status
  );
}

function parseWholeNumber(value: string): number | null {
  const parsed = Number(value);
  return Number.isInteger(parsed) && parsed >= 0 ? parsed : null;
}

function parsePositiveWholeNumber(value: string): number | null {
  const parsed = Number(value);
  return Number.isInteger(parsed) && parsed > 0 ? parsed : null;
}

function parseOptionalWholeNumber(value: string): number | null | undefined {
  if (value.trim() === '') return null;
  const parsed = parseWholeNumber(value);
  return parsed ?? undefined;
}

function nullableTrimmed(value: string): string | null {
  const trimmed = value.trim();
  return trimmed === '' ? null : trimmed;
}

function isoDate(value: string): string {
  return value.slice(0, 10);
}

function startOfDayIso(date: string): string {
  return `${date}T00:00:00.000Z`;
}

function endOfDayIso(date: string): string {
  return `${date}T23:59:59.999Z`;
}

function todayDate(): string {
  return new Date().toISOString().slice(0, 10);
}

function defaultEndDate(
  startsOn: string,
  billingPeriod: 'MONTHLY' | 'YEARLY',
): string {
  const date = new Date(`${startsOn}T00:00:00.000Z`);
  if (billingPeriod === 'YEARLY') {
    date.setUTCFullYear(date.getUTCFullYear() + 1);
  } else {
    date.setUTCMonth(date.getUTCMonth() + 1);
  }
  return date.toISOString().slice(0, 10);
}

function localDateTimeNow(): string {
  const now = new Date();
  const local = new Date(now.getTime() - now.getTimezoneOffset() * 60_000);
  return local.toISOString().slice(0, 16);
}

function localDateTimeToIso(value: string): string {
  return new Date(value).toISOString();
}

function formatMoney(amountMinor: number, currency: string): string {
  return new Intl.NumberFormat('en-IN', {
    currency,
    style: 'currency',
  }).format(amountMinor / 100);
}

function pricePreview(value: string, currency: string): string {
  const amount = Number(value);
  return Number.isInteger(amount) && amount >= 0
    ? `Current amount: ${formatMoney(amount, currency)}`
    : 'Enter a whole number in the currency minor unit.';
}

function formatDate(value: string): string {
  return new Intl.DateTimeFormat('en-IN', {
    dateStyle: 'medium',
    timeStyle: 'short',
  }).format(new Date(value));
}
