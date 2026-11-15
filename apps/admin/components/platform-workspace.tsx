'use client';
import { DeletedRecordsButton } from './record-deletion/record-deletion-controls';

import { MaterialPanel } from './ui/material-controls';
import { MaterialButton, MaterialInput } from './ui/material-controls';
import type { SyntheticEvent } from 'react';
import { useEffect, useMemo, useState } from 'react';
import {
  Building2,
  CheckCircle2,
  ChevronRight,
  CircleAlert,
  CirclePlus,
  Clock3,
  Coins,
  LoaderCircle,
  MapPin,
  Mail,
  MessageSquareText,
  Search,
  UsersRound,
  X,
} from 'lucide-react';

import {
  businessSubscriptionSchema,
  type BusinessSubscription,
  platformClinicSchema,
  ownerInvitationSchema,
  provisionedClinicSchema,
  type PlatformClinic,
} from '@clinic/contracts';

import { apiRequest, errorMessage } from '../lib/api-client';
import {
  clinicSlug,
  INDIA_CURRENCY,
  INDIA_TIMEZONE,
} from '../lib/clinic-form-options';
import { CurrencySelect, TimezoneSelect } from './timezone-select';
import { ProviderMessageSetup } from './provider-message-setup';
import { WhatsAppEmbeddedSignup } from './whatsapp-embedded-signup';
import { SettingsConfirmDialog } from './settings/settings-ui';

const emptyForm = (portfolio = false) => ({
  clinicName: '',
  ownerEmail: '',
  ownerName: '',
  timezone: portfolio ? '' : INDIA_TIMEZONE,
  currency: portfolio ? '' : INDIA_CURRENCY,
});

export function PlatformWorkspace({
  onOpenClinic,
  onOpenBilling,
  portfolio = false,
  token,
}: {
  onOpenClinic: (clinic: PlatformClinic) => void;
  onOpenBilling?: (businessId: string) => void;
  portfolio?: boolean;
  token: string;
}) {
  const [clinics, setClinics] = useState<PlatformClinic[]>([]);
  const [businessSubscriptions, setBusinessSubscriptions] = useState<
    BusinessSubscription[] | null
  >(null);
  const [selectedClinicId, setSelectedClinicId] = useState('');
  const [showCreate, setShowCreate] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [lifecycleSubmitting, setLifecycleSubmitting] = useState(false);
  const [invitationSubmitting, setInvitationSubmitting] = useState(false);
  const [editingInvitationEmail, setEditingInvitationEmail] = useState(false);
  const [invitationEmail, setInvitationEmail] = useState('');
  const [search, setSearch] = useState('');
  const [pendingLifecycleStatus, setPendingLifecycleStatus] = useState<
    PlatformClinic['status'] | null
  >(null);
  const [form, setForm] = useState(() => emptyForm(portfolio));

  function load(): void {
    setLoading(true);
    setError('');
    void apiRequest('/platform/clinics', platformClinicSchema.array(), {
      token,
    })
      .then((items) => {
        const visible = portfolio
          ? items.filter((item) => item.portfolioWorkspace === true)
          : items;
        setClinics(visible);
        setSelectedClinicId((current) =>
          visible.some(({ id }) => id === current)
            ? current
            : (visible[0]?.id ?? ''),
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
  useEffect(() => {
    if (!portfolio) return;
    const controller = new AbortController();
    void apiRequest(
      '/platform/business-subscriptions',
      businessSubscriptionSchema.array(),
      {
        token,
        signal: controller.signal,
      },
    )
      .then((items) => {
        if (!controller.signal.aborted) setBusinessSubscriptions(items);
      })
      .catch(() => {
        if (!controller.signal.aborted) setBusinessSubscriptions(null);
      });
    return () => {
      controller.abort();
    };
  }, [portfolio, token]);

  const selectedClinic = useMemo(
    () => clinics.find(({ id }) => id === selectedClinicId),
    [clinics, selectedClinicId],
  );
  const selectedSubscription = businessSubscriptions?.find(
    (item) => item.business.id === selectedClinicId,
  );
  const nextBusinessStep = !selectedClinic
    ? null
    : selectedClinic.status !== 'ACTIVE'
      ? 'Restore account access'
      : selectedClinic.ownerStatus !== 'ACTIVE'
        ? 'Verify business owner'
        : businessSubscriptions === null
          ? 'Check subscription status'
          : !selectedSubscription
            ? 'Assign a business plan'
            : selectedSubscription.status !== 'ACTIVE'
              ? 'Resolve subscription status'
              : selectedClinic.whatsappStatus !== 'CONNECTED'
                ? 'Connect WhatsApp'
                : null;
  const filteredClinics = useMemo(() => {
    const query = search.trim().toLocaleLowerCase();
    if (query === '') return clinics;
    return clinics.filter((clinic) =>
      [clinic.name, clinic.slug, clinic.ownerEmail ?? ''].some((value) =>
        value.toLocaleLowerCase().includes(query),
      ),
    );
  }, [clinics, search]);

  useEffect(() => {
    setEditingInvitationEmail(false);
    setInvitationEmail(selectedClinic?.ownerEmail ?? '');
  }, [selectedClinic?.id, selectedClinic?.ownerEmail]);

  function updateLifecycleStatus(status: PlatformClinic['status']): void {
    if (selectedClinic === undefined) return;
    setLifecycleSubmitting(true);
    setError('');
    setNotice('');
    void apiRequest(
      `/platform/clinics/${selectedClinic.id}/status`,
      platformClinicSchema,
      { body: { status }, method: 'PATCH', token },
    )
      .then((updated) => {
        setClinics((current) =>
          current.map((clinic) =>
            clinic.id === updated.id ? updated : clinic,
          ),
        );
        setPendingLifecycleStatus(null);
        const verb =
          status === 'ACTIVE'
            ? 'reactivated'
            : status === 'SUSPENDED'
              ? 'suspended'
              : 'marked inactive';
        setNotice(`${updated.name} ${verb}.`);
      })
      .catch((reason: unknown) => {
        setError(errorMessage(reason));
      })
      .finally(() => {
        setLifecycleSubmitting(false);
      });
  }

  function submit(event: SyntheticEvent<HTMLFormElement>): void {
    event.preventDefault();
    setSubmitting(true);
    setError('');
    setNotice('');
    void apiRequest(
      portfolio ? '/platform/businesses' : '/platform/clinics',
      provisionedClinicSchema,
      {
        body: {
          clinic: {
            currency: form.currency,
            name: form.clinicName,
            ...(portfolio ? {} : { slug: clinicSlug(form.clinicName) }),
            timezone: form.timezone,
          },
          owner: {
            email: form.ownerEmail,
            name: form.ownerName,
          },
        },
        method: 'POST',
        token,
      },
    )
      .then((created) => {
        setNotice(
          created.activationEmailSent
            ? `${created.clinicName} was created and its owner activation email was sent.`
            : created.activationEmailStatus === 'NOT_REQUIRED'
              ? `${created.clinicName} was created and linked to its verified owner. They can sign in now.`
              : created.activationEmailStatus === 'PENDING'
                ? `${created.clinicName} was created; activation email is being processed. You can retry from owner setup.`
                : `${created.clinicName} was created, but activation email delivery failed. Ask the owner to retry activation.`,
        );
        setSelectedClinicId(created.clinicId);
        setForm(emptyForm(portfolio));
        setShowCreate(false);
        load();
      })
      .catch((reason: unknown) => {
        setError(errorMessage(reason));
      })
      .finally(() => {
        setSubmitting(false);
      });
  }

  function resendInvitation(): void {
    if (selectedClinic === undefined) return;
    setInvitationSubmitting(true);
    setError('');
    setNotice('');
    void apiRequest(
      `/platform/clinics/${selectedClinic.id}/owner-invitation/resend`,
      ownerInvitationSchema,
      { method: 'POST', token },
    )
      .then((result) => {
        setClinics((current) =>
          current.map((clinic) =>
            clinic.id === result.clinicId
              ? {
                  ...clinic,
                  invitationLastAttemptAt: result.attemptedAt,
                  invitationStatus: result.status,
                }
              : clinic,
          ),
        );
        setNotice(
          result.status === 'SENT'
            ? `Invitation sent to ${result.ownerEmail}.`
            : result.status === 'PENDING'
              ? `Invitation delivery to ${result.ownerEmail} is already in progress.`
              : `Invitation delivery to ${result.ownerEmail} failed. You can retry after checking mail configuration.`,
        );
      })
      .catch((reason: unknown) => {
        setError(errorMessage(reason));
      })
      .finally(() => {
        setInvitationSubmitting(false);
      });
  }

  function updateInvitationEmail(event: SyntheticEvent<HTMLFormElement>): void {
    event.preventDefault();
    if (selectedClinic === undefined) return;
    setInvitationSubmitting(true);
    setError('');
    setNotice('');
    void apiRequest(
      `/platform/clinics/${selectedClinic.id}/owner-invitation`,
      ownerInvitationSchema,
      {
        body: { email: invitationEmail.trim() },
        method: 'PATCH',
        token,
      },
    )
      .then((result) => {
        setClinics((current) =>
          current.map((clinic) =>
            clinic.id === result.clinicId
              ? {
                  ...clinic,
                  invitationLastAttemptAt: result.attemptedAt,
                  invitationStatus: result.status,
                  ownerEmail: result.ownerEmail,
                }
              : clinic,
          ),
        );
        setEditingInvitationEmail(false);
        setNotice(
          result.status === 'SENT'
            ? `Owner email updated and invitation sent to ${result.ownerEmail}.`
            : result.status === 'PENDING'
              ? `Owner email updated to ${result.ownerEmail}. Invitation delivery is already in progress.`
              : `Owner email updated to ${result.ownerEmail}, but delivery failed. Check mail configuration and retry.`,
        );
      })
      .catch((reason: unknown) => {
        setError(errorMessage(reason));
      })
      .finally(() => {
        setInvitationSubmitting(false);
      });
  }

  return (
    <div className="workspace-content platform-workspace">
      <section className="page-heading platform-heading">
        <div>
          <p className="section-kicker">Provider workspace</p>
          <h1>{portfolio ? 'Businesses' : 'Clinics'}</h1>
          <p>
            {portfolio
              ? 'Manage business workspaces, owner access and WhatsApp setup.'
              : 'Select a clinic to review setup or open its full operations workspace.'}
          </p>
        </div>
        <div className="record-management-heading-actions">
          {!portfolio && (
            <DeletedRecordsButton
              access={{ platform: true, token, clinicId: selectedClinicId }}
              resource="clinics"
              onChanged={load}
              resources={[
                'patients',
                'doctors',
                'services',
                'staff',
                'clinics',
                'plans',
              ]}
            />
          )}
          <MaterialButton
            variant="contained"
            color="primary"
            className="primary-action-button"
            onClick={() => {
              setShowCreate((current) => !current);
              setError('');
              setNotice('');
            }}
            type="button"
          >
            {showCreate ? <X size={18} /> : <CirclePlus size={18} />}
            {showCreate ? 'Close' : portfolio ? 'Add business' : 'Add clinic'}
          </MaterialButton>
        </div>
      </section>

      {showCreate && (
        <form className="create-clinic-panel" onSubmit={submit}>
          <div className="clinic-detail-section-heading">
            <div>
              <span className="detail-icon">
                <Building2 aria-hidden="true" size={20} />
              </span>
              <div>
                <h2>{portfolio ? 'Add a business' : 'Add a clinic'}</h2>
                <p>Create the workspace and its owner login together.</p>
              </div>
            </div>
          </div>
          <div className="form-grid">
            <label>
              <span>{portfolio ? 'Business name' : 'Clinic name'}</span>
              <MaterialInput
                required
                value={form.clinicName}
                onChange={(event) => {
                  setForm({ ...form, clinicName: event.target.value });
                }}
              />
            </label>
            <label>
              <span>Owner name</span>
              <MaterialInput
                required
                autoComplete="name"
                value={form.ownerName}
                onChange={(event) => {
                  setForm({ ...form, ownerName: event.target.value });
                }}
              />
            </label>
            <TimezoneSelect
              {...(portfolio
                ? {
                    label: 'Business timezone',
                    helpText: 'Meetings use this timezone.',
                  }
                : {})}
              value={form.timezone}
              onChange={(timezone) => {
                setForm({ ...form, timezone });
              }}
            />
            <CurrencySelect
              {...(portfolio
                ? {
                    label: 'Business currency',
                    helpText: 'Choose the currency for this business.',
                  }
                : {})}
              value={form.currency}
              onChange={(currency) => {
                setForm({ ...form, currency });
              }}
            />
            <label>
              <span>Owner email</span>
              <MaterialInput
                required
                autoComplete="email"
                type="email"
                value={form.ownerEmail}
                onChange={(event) => {
                  setForm({ ...form, ownerEmail: event.target.value });
                }}
              />
            </label>
            <p className="field-help">
              The owner will receive a one-time email link to verify their
              address and create their own password.
            </p>
          </div>
          <MaterialButton
            variant="contained"
            color="primary"
            className="primary-action-button settings-save"
            disabled={submitting}
            type="submit"
          >
            {submitting ? (
              <LoaderCircle className="spin" size={17} />
            ) : (
              <CirclePlus size={17} />
            )}{' '}
            {submitting
              ? 'Creating…'
              : portfolio
                ? 'Create business'
                : 'Create clinic'}
          </MaterialButton>
        </form>
      )}

      {error !== '' && (
        <div className="inline-error" role="alert">
          <CircleAlert size={17} /> {error}
        </div>
      )}
      {notice !== '' && <div className="success-banner">{notice}</div>}

      <div className="provider-clinic-layout">
        <section
          className="clinic-directory"
          aria-label={portfolio ? 'Businesses' : 'Clinics'}
        >
          <div className="clinic-directory-heading">
            <div>
              <h2>{portfolio ? 'Your businesses' : 'Your clinics'}</h2>
              <p>{clinics.length} total</p>
            </div>
          </div>
          <label className="platform-clinic-search clinic-field-frame">
            <span className="sr-only">
              {portfolio ? 'Search businesses' : 'Search clinics'}
            </span>
            <Search aria-hidden="true" size={17} />
            <MaterialInput
              onChange={(event) => {
                setSearch(event.target.value);
              }}
              placeholder={portfolio ? 'Search businesses' : 'Search clinics'}
              type="search"
              value={search}
            />
          </label>
          {loading ? (
            <p className="muted-copy">
              <LoaderCircle className="spin" size={17} /> Loading{' '}
              {portfolio ? 'businesses' : 'clinics'}…
            </p>
          ) : clinics.length === 0 ? (
            <div className="clinic-directory-empty">
              <Building2 size={26} />
              <strong>
                {portfolio ? 'No businesses yet' : 'No clinics yet'}
              </strong>
              <p>
                {portfolio
                  ? 'Use Add business to create the first business workspace.'
                  : 'Use Add clinic to create the first clinic workspace.'}
              </p>
            </div>
          ) : filteredClinics.length === 0 ? (
            <div className="clinic-directory-empty">
              <Search aria-hidden="true" size={26} />
              <strong>
                {portfolio ? 'No matching businesses' : 'No matching clinics'}
              </strong>
              <p>
                {portfolio
                  ? 'Try a business name or owner email.'
                  : 'Try a clinic name, slug or owner email.'}
              </p>
            </div>
          ) : (
            <div className="clinic-directory-list">
              {filteredClinics.map((clinic) => (
                <MaterialButton
                  aria-current={
                    clinic.id === selectedClinicId ? 'page' : undefined
                  }
                  className={clinic.id === selectedClinicId ? 'active' : ''}
                  key={clinic.id}
                  onClick={() => {
                    setSelectedClinicId(clinic.id);
                    setError('');
                    setNotice('');
                  }}
                  type="button"
                >
                  <span className="clinic-avatar">
                    {clinic.name.slice(0, 2).toUpperCase()}
                  </span>
                  <span>
                    <strong>{clinic.name}</strong>
                    <small>
                      {clinicStatusLabel(clinic.status)} ·{' '}
                      {connectionLabel(clinic.whatsappStatus)}
                    </small>
                  </span>
                  <ChevronRight aria-hidden="true" size={18} />
                </MaterialButton>
              ))}
            </div>
          )}
        </section>

        <MaterialPanel className="clinic-detail-panel">
          {selectedClinic === undefined ? (
            <div className="clinic-detail-empty">
              <Building2 size={30} />
              <h2>{portfolio ? 'Select a business' : 'Select a clinic'}</h2>
              <p>
                {portfolio
                  ? 'Choose a business to manage its setup.'
                  : 'Choose a clinic from the list to manage its setup.'}
              </p>
            </div>
          ) : (
            <>
              <div className="clinic-detail-header">
                <div>
                  <span className="clinic-avatar large">
                    {selectedClinic.name.slice(0, 2).toUpperCase()}
                  </span>
                  <div>
                    <p className="section-kicker">
                      {portfolio ? 'Business workspace' : 'Clinic workspace'}
                    </p>
                    <h2>{selectedClinic.name}</h2>
                  </div>
                </div>
                <div className="platform-clinic-header-actions">
                  <ConnectionStatus status={selectedClinic.whatsappStatus} />
                  <MaterialButton
                    variant="contained"
                    color="primary"
                    className="primary-action-button"
                    disabled={selectedClinic.status !== 'ACTIVE'}
                    type="button"
                    onClick={() => {
                      onOpenClinic(selectedClinic);
                    }}
                  >
                    Open workspace
                    <ChevronRight aria-hidden="true" size={17} />
                  </MaterialButton>
                </div>
              </div>
              <details className="clinic-detail-section">
                <summary>
                  {portfolio ? 'Business actions' : 'Clinic actions'} · account
                  access
                </summary>
                <p className="field-help">
                  Suspended blocks access temporarily; inactive marks this{' '}
                  {portfolio ? 'business' : 'clinic'} as no longer operating.
                  Both can be restored. These controls do not cancel
                  subscriptions or disconnect WhatsApp automatically.
                </p>
                <div className="platform-invitation-buttons">
                  {selectedClinic.status === 'ACTIVE' ? (
                    <>
                      <MaterialButton
                        variant="outlined"
                        color="secondary"
                        className="secondary-action-button"
                        disabled={lifecycleSubmitting}
                        onClick={() => {
                          setPendingLifecycleStatus('SUSPENDED');
                        }}
                        type="button"
                      >
                        {portfolio ? 'Suspend business' : 'Suspend clinic'}
                      </MaterialButton>
                      <MaterialButton
                        variant="outlined"
                        color="secondary"
                        className="secondary-action-button"
                        disabled={lifecycleSubmitting}
                        onClick={() => {
                          setPendingLifecycleStatus('INACTIVE');
                        }}
                        type="button"
                      >
                        Mark inactive
                      </MaterialButton>
                    </>
                  ) : (
                    <MaterialButton
                      variant="outlined"
                      color="secondary"
                      className="secondary-action-button"
                      disabled={lifecycleSubmitting}
                      onClick={() => {
                        setPendingLifecycleStatus('ACTIVE');
                      }}
                      type="button"
                    >
                      {portfolio ? 'Reactivate business' : 'Reactivate clinic'}
                    </MaterialButton>
                  )}
                </div>
              </details>
              <div className="clinic-fact-grid">
                <ClinicFact
                  icon={Building2}
                  label={portfolio ? 'Business status' : 'Clinic status'}
                  value={clinicStatusLabel(selectedClinic.status)}
                />
                <ClinicFact
                  icon={MapPin}
                  label="Timezone"
                  value={selectedClinic.timezone}
                />
                <ClinicFact
                  icon={Coins}
                  label="Currency"
                  value={selectedClinic.currency}
                />
                <ClinicFact
                  icon={UsersRound}
                  label={portfolio ? 'Business owners' : 'Clinic owners'}
                  value={String(selectedClinic.ownerCount)}
                />
                <ClinicFact
                  icon={Mail}
                  label="Owner invitation"
                  value={invitationLabel(selectedClinic)}
                />
                <ClinicFact
                  icon={MessageSquareText}
                  label="WhatsApp"
                  value={connectionLabel(selectedClinic.whatsappStatus)}
                />
              </div>
              {portfolio && (
                <section
                  className="settings-v2-notice info"
                  role="status"
                  aria-label="Business readiness"
                >
                  <strong>
                    {nextBusinessStep
                      ? `Next step: ${nextBusinessStep}`
                      : 'Business setup prerequisites are ready'}
                  </strong>
                  <p>
                    Account: {clinicStatusLabel(selectedClinic.status)} (access
                    only) · Owner: {invitationLabel(selectedClinic)} ·
                    Subscription:{' '}
                    {businessSubscriptions === null
                      ? 'Unable to verify'
                      : selectedSubscription
                        ? selectedSubscription.status.replace(/_/g, ' ')
                        : 'Not assigned'}{' '}
                    · WhatsApp: {connectionLabel(selectedClinic.whatsappStatus)}
                    .
                  </p>
                  {onOpenBilling &&
                    (nextBusinessStep === 'Assign a business plan' ||
                      nextBusinessStep === 'Resolve subscription status' ||
                      nextBusinessStep === 'Check subscription status') && (
                      <MaterialButton
                        type="button"
                        variant="contained"
                        color="primary"
                        onClick={() => {
                          onOpenBilling(selectedClinic.id);
                        }}
                      >
                        Open billing for this business
                      </MaterialButton>
                    )}
                  {nextBusinessStep === 'Connect WhatsApp' && (
                    <p>
                      Complete the WhatsApp connection below before customer
                      messages can arrive.
                    </p>
                  )}
                  <p>
                    To review booking and saved answers, open the owner's
                    read-only workspace.
                  </p>
                  {nextBusinessStep === 'Verify business owner' && (
                    <p>
                      Check the invitation controls below to resend or update
                      the owner's verification email.
                    </p>
                  )}
                </section>
              )}
              {selectedClinic.ownerStatus === 'PENDING_VERIFICATION' && (
                <div className="platform-invitation-actions">
                  {editingInvitationEmail ? (
                    <form
                      className="platform-invitation-email-form"
                      onSubmit={updateInvitationEmail}
                    >
                      <label htmlFor="pending-owner-email">
                        <span>Owner email</span>
                        <MaterialInput
                          autoComplete="email"
                          autoFocus
                          disabled={invitationSubmitting}
                          id="pending-owner-email"
                          onChange={(event) => {
                            setInvitationEmail(event.target.value);
                          }}
                          required
                          type="email"
                          value={invitationEmail}
                        />
                      </label>
                      <p className="field-help">
                        Saving invalidates older activation links and sends a
                        fresh invitation to this address.
                      </p>
                      <div className="platform-invitation-buttons">
                        <MaterialButton
                          variant="outlined"
                          color="secondary"
                          className="secondary-action-button"
                          disabled={invitationSubmitting}
                          onClick={() => {
                            setEditingInvitationEmail(false);
                            setInvitationEmail(selectedClinic.ownerEmail ?? '');
                          }}
                          type="button"
                        >
                          Cancel
                        </MaterialButton>
                        <MaterialButton
                          variant="contained"
                          color="primary"
                          className="primary-action-button"
                          disabled={
                            invitationSubmitting ||
                            invitationEmail.trim() === ''
                          }
                          type="submit"
                        >
                          {invitationSubmitting && (
                            <LoaderCircle className="spin" size={17} />
                          )}
                          {invitationSubmitting
                            ? 'Saving and sending…'
                            : 'Save and send invitation'}
                        </MaterialButton>
                      </div>
                    </form>
                  ) : (
                    <>
                      <div>
                        <strong>{selectedClinic.ownerEmail}</strong>
                        <p className="muted-copy">
                          {invitationDetail(selectedClinic)}
                        </p>
                      </div>
                      <div className="platform-invitation-buttons">
                        <MaterialButton
                          variant="outlined"
                          color="secondary"
                          className="secondary-action-button"
                          disabled={invitationSubmitting}
                          onClick={() => {
                            setInvitationEmail(selectedClinic.ownerEmail ?? '');
                            setEditingInvitationEmail(true);
                            setError('');
                            setNotice('');
                          }}
                          type="button"
                        >
                          Edit email
                        </MaterialButton>
                        <MaterialButton
                          variant="outlined"
                          color="secondary"
                          className="secondary-action-button"
                          disabled={invitationSubmitting}
                          onClick={resendInvitation}
                          type="button"
                        >
                          {invitationSubmitting && (
                            <LoaderCircle className="spin" size={17} />
                          )}
                          {invitationSubmitting
                            ? 'Sending…'
                            : 'Retry invitation'}
                        </MaterialButton>
                      </div>
                    </>
                  )}
                </div>
              )}
              <WhatsAppEmbeddedSignup
                clinic={selectedClinic}
                portfolio={portfolio}
                onStatusRefresh={load}
                token={token}
              />
              {!portfolio && (
                <ProviderMessageSetup
                  clinic={selectedClinic}
                  onConnectionStatusChanged={load}
                  token={token}
                />
              )}
            </>
          )}
        </MaterialPanel>
      </div>
      {selectedClinic !== undefined && pendingLifecycleStatus !== null && (
        <SettingsConfirmDialog
          confirmLabel={lifecycleAction(pendingLifecycleStatus, portfolio)}
          danger={pendingLifecycleStatus !== 'ACTIVE'}
          description={`${lifecycleAction(pendingLifecycleStatus, portfolio)} ${selectedClinic.name} and ${lifecycleConsequence(pendingLifecycleStatus, portfolio)}?`}
          onCancel={() => {
            setPendingLifecycleStatus(null);
          }}
          onConfirm={() => {
            updateLifecycleStatus(pendingLifecycleStatus);
          }}
          pending={lifecycleSubmitting}
          title={lifecycleTitle(pendingLifecycleStatus, portfolio)}
        />
      )}
    </div>
  );
}

function lifecycleAction(
  status: PlatformClinic['status'],
  portfolio: boolean,
): string {
  const noun = portfolio ? 'business' : 'clinic';
  return status === 'ACTIVE'
    ? `Reactivate ${noun}`
    : status === 'SUSPENDED'
      ? `Suspend ${noun}`
      : `Mark ${noun} inactive`;
}

function lifecycleConsequence(
  status: PlatformClinic['status'],
  portfolio: boolean,
): string {
  const noun = portfolio ? 'business' : 'clinic';
  return status === 'ACTIVE'
    ? `restore ${noun} access`
    : `block ${noun} access until it is reactivated`;
}

function lifecycleTitle(
  status: PlatformClinic['status'],
  portfolio: boolean,
): string {
  const noun = portfolio ? 'business' : 'clinic';
  return status === 'ACTIVE'
    ? `Reactivate this ${noun}?`
    : status === 'SUSPENDED'
      ? `Suspend this ${noun}?`
      : `Mark this ${noun} inactive?`;
}

function ClinicFact({
  icon: Icon,
  label,
  value,
}: {
  icon: typeof MapPin;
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

function ConnectionStatus({ status }: { status: string | null }) {
  const ready = status === 'CONNECTED';
  const pending = status === 'PENDING';
  return (
    <span
      className={`clinic-connection-status ${
        ready ? 'ready' : pending ? 'pending' : 'attention'
      }`}
    >
      {ready ? (
        <CheckCircle2 size={16} />
      ) : pending ? (
        <Clock3 size={16} />
      ) : (
        <CircleAlert size={16} />
      )}
      {connectionLabel(status)}
    </span>
  );
}

function connectionLabel(status: string | null): string {
  if (status === 'CONNECTED') return 'WhatsApp connected';
  if (status === 'PENDING') return 'WhatsApp setup in progress';
  if (status === 'ERROR') return 'WhatsApp needs attention';
  if (status === 'DISABLED') return 'WhatsApp disabled';
  return 'WhatsApp not connected';
}

function clinicStatusLabel(status: PlatformClinic['status']): string {
  if (status === 'ACTIVE') return 'Active';
  if (status === 'SUSPENDED') return 'Suspended';
  return 'Inactive';
}

function invitationLabel(clinic: PlatformClinic): string {
  if (clinic.ownerStatus === 'ACTIVE') return 'Owner activated';
  if (clinic.invitationStatus === 'SENT') return 'Invitation sent';
  if (clinic.invitationStatus === 'FAILED') return 'Invitation failed';
  if (clinic.invitationStatus === 'PENDING') return 'Invitation pending';
  return 'Not sent';
}

function invitationDetail(clinic: PlatformClinic): string {
  const attempt = clinic.invitationLastAttemptAt;
  const timing =
    attempt === null
      ? 'No delivery attempt recorded.'
      : `Last attempt ${new Intl.DateTimeFormat('en-IN', {
          dateStyle: 'medium',
          timeStyle: 'short',
        }).format(new Date(attempt))}.`;
  if (clinic.invitationStatus === 'FAILED') {
    return `Delivery failed. ${timing}`;
  }
  if (clinic.invitationStatus === 'SENT') {
    return `Waiting for owner activation. ${timing}`;
  }
  return timing;
}
