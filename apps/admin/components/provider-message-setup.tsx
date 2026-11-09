'use client';

import {
  MaterialButton,
  MaterialCard,
  MaterialInput,
} from './ui/material-controls';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  CalendarClock,
  CheckCircle2,
  CircleAlert,
  Clock3,
  LoaderCircle,
  LockKeyhole,
  MessageCircleReply,
  MessageSquareText,
  RefreshCw,
  ShieldCheck,
} from 'lucide-react';

import {
  messageTemplateSchema,
  providerMessageOptionSchema,
  providerMessageRefreshSchema,
  type MessageTemplate,
  type PlatformClinic,
  type ProviderMessageOption,
} from '@clinic/contracts';

import { apiRequest, errorMessage } from '../lib/api-client';
import {
  connectionSetupState,
  messageSetupState,
  type MessageSetupState,
  type MessageSetupTone,
} from '../lib/provider-message-setup-state';
import { ModalSurface } from './ui/modal-surface';

type MessagePurpose =
  'APPOINTMENT_CONFIRMATION' | 'APPOINTMENT_REMINDER' | 'PATIENT_CONTACT';
type ProviderTemplateEvidence = Pick<
  MessageTemplate,
  | 'approvalStatus'
  | 'category'
  | 'id'
  | 'isActive'
  | 'languageCode'
  | 'provider'
  | 'providerTemplateName'
  | 'purpose'
  | 'updatedAt'
>;

const providerTemplateEvidenceSchema = messageTemplateSchema.pick({
  approvalStatus: true,
  category: true,
  id: true,
  isActive: true,
  languageCode: true,
  provider: true,
  providerTemplateName: true,
  purpose: true,
  updatedAt: true,
});

export function ProviderMessageSetup({
  clinic,
  onConnectionStatusChanged,
  token,
}: {
  clinic: PlatformClinic;
  onConnectionStatusChanged?: () => void;
  token: string;
}) {
  const [options, setOptions] = useState<ProviderMessageOption[]>([]);
  const [templateEvidence, setTemplateEvidence] = useState<
    ProviderTemplateEvidence[]
  >([]);
  const [selected, setSelected] = useState<Record<MessagePurpose, string>>({
    APPOINTMENT_CONFIRMATION: '',
    APPOINTMENT_REMINDER: '',
    PATIENT_CONTACT: '',
  });
  const [confirmPurpose, setConfirmPurpose] = useState<MessagePurpose | null>(
    null,
  );
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState<MessagePurpose | null>(null);
  const [syncing, setSyncing] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [modalError, setModalError] = useState('');
  const loadControllerRef = useRef<AbortController | null>(null);
  const syncControllerRef = useRef<AbortController | null>(null);

  const applyOptions = useCallback((items: ProviderMessageOption[]): void => {
    setOptions(items);
    setSelected((current) => {
      const next = { ...current };
      for (const purpose of [
        'APPOINTMENT_CONFIRMATION',
        'APPOINTMENT_REMINDER',
        'PATIENT_CONTACT',
      ] as const) {
        const available = items.filter(
          (item) => item.purpose === purpose && item.status === 'NOT_SETUP',
        );
        if (!available.some(({ id }) => id === next[purpose])) {
          next[purpose] = '';
        }
      }
      return next;
    });
  }, []);

  const loadOptions = useCallback((): void => {
    loadControllerRef.current?.abort();
    const controller = new AbortController();
    loadControllerRef.current = controller;
    setLoading(true);
    setError('');
    void Promise.all([
      apiRequest(
        `/platform/clinics/${clinic.id}/whatsapp/message-options`,
        providerMessageOptionSchema.array(),
        { signal: controller.signal, token },
      ),
      apiRequest(
        `/platform/clinics/${clinic.id}/whatsapp/templates`,
        providerTemplateEvidenceSchema.array(),
        { signal: controller.signal, token },
      ),
    ])
      .then(([items, evidence]) => {
        if (controller.signal.aborted) return;
        applyOptions(items);
        setTemplateEvidence(evidence);
      })
      .catch((reason: unknown) => {
        if (controller.signal.aborted) return;
        setError(errorMessage(reason));
      })
      .finally(() => {
        if (loadControllerRef.current !== controller) return;
        loadControllerRef.current = null;
        if (!controller.signal.aborted) setLoading(false);
      });
  }, [applyOptions, clinic.id, token]);

  useEffect(() => {
    setSyncing(false);
    setNotice('');
    setModalError('');
    setConfirmPurpose(null);
    loadOptions();
    return () => {
      loadControllerRef.current?.abort();
      syncControllerRef.current?.abort();
    };
  }, [loadOptions]);

  const grouped = useMemo(
    () => ({
      APPOINTMENT_CONFIRMATION: options.filter(
        ({ purpose }) => purpose === 'APPOINTMENT_CONFIRMATION',
      ),
      APPOINTMENT_REMINDER: options.filter(
        ({ purpose }) => purpose === 'APPOINTMENT_REMINDER',
      ),
      PATIENT_CONTACT: options.filter(
        ({ purpose }) => purpose === 'PATIENT_CONTACT',
      ),
    }),
    [options],
  );

  const connection = useMemo(
    () => connectionSetupState(clinic.whatsappStatus),
    [clinic.whatsappStatus],
  );
  const appointmentReminder = useMemo(
    () => messageSetupState(grouped.APPOINTMENT_REMINDER, connection.ready),
    [connection.ready, grouped.APPOINTMENT_REMINDER],
  );
  const appointmentConfirmation = useMemo(
    () => messageSetupState(grouped.APPOINTMENT_CONFIRMATION, connection.ready),
    [connection.ready, grouped.APPOINTMENT_CONFIRMATION],
  );
  const staffFollowUp = useMemo(
    () => messageSetupState(grouped.PATIENT_CONTACT, connection.ready),
    [connection.ready, grouped.PATIENT_CONTACT],
  );
  const evidenceByPurpose = useMemo(
    () => ({
      APPOINTMENT_CONFIRMATION: selectActiveEvidence(
        templateEvidence,
        appointmentConfirmation.active,
      ),
      APPOINTMENT_REMINDER: selectActiveEvidence(
        templateEvidence,
        appointmentReminder.active,
      ),
      PATIENT_CONTACT: selectActiveEvidence(
        templateEvidence,
        staffFollowUp.active,
      ),
    }),
    [
      appointmentConfirmation.active,
      appointmentReminder.active,
      staffFollowUp.active,
      templateEvidence,
    ],
  );
  const confirmationOption = useMemo(() => {
    if (confirmPurpose === null) return null;
    const selectedId = selected[confirmPurpose];
    return (
      grouped[confirmPurpose].find(
        (option) => option.id === selectedId && option.status === 'NOT_SETUP',
      ) ?? null
    );
  }, [confirmPurpose, grouped, selected]);

  async function setup(purpose: MessagePurpose): Promise<void> {
    const optionId = selected[purpose];
    if (optionId === '') return;
    setSubmitting(purpose);
    setModalError('');
    setError('');
    setNotice('');
    try {
      const option = await apiRequest(
        `/platform/clinics/${clinic.id}/whatsapp/message-options/${optionId}/setup`,
        providerMessageOptionSchema,
        { method: 'POST', token },
      );
      setConfirmPurpose(null);
      setNotice(
        option.status === 'READY'
          ? `${option.title} is approved and ready to use.`
          : `${option.title} was sent to Meta. We will show Ready here after Meta approves it.`,
      );
      loadOptions();
    } catch (reason: unknown) {
      setModalError(errorMessage(reason));
    } finally {
      setSubmitting(null);
    }
  }

  function refreshStatus(): void {
    syncControllerRef.current?.abort();
    const controller = new AbortController();
    syncControllerRef.current = controller;
    const previousStatuses = new Map(
      options.map((option) => [option.id, option.status] as const),
    );
    setSyncing(true);
    setError('');
    setNotice('');
    void apiRequest(
      `/platform/clinics/${clinic.id}/whatsapp/message-options/refresh`,
      providerMessageRefreshSchema,
      { method: 'POST', signal: controller.signal, token },
    )
      .then((refreshed) => {
        if (controller.signal.aborted) return;
        applyOptions(refreshed.options);
        setTemplateEvidence(refreshed.templates);
        const statusChanged = refreshed.options.some(
          (option) => previousStatuses.get(option.id) !== option.status,
        );
        setNotice(
          statusChanged
            ? 'Meta status changed. The latest provider status is shown.'
            : 'Meta was checked successfully. There is no status change yet.',
        );
      })
      .catch((reason: unknown) => {
        if (controller.signal.aborted) return;
        setError(errorMessage(reason));
        onConnectionStatusChanged?.();
      })
      .finally(() => {
        if (syncControllerRef.current !== controller) return;
        syncControllerRef.current = null;
        if (!controller.signal.aborted) setSyncing(false);
      });
  }

  return (
    <>
      <section className="provider-message-setup clinic-detail-section">
        <div className="patient-message-heading">
          <div className="patient-message-title">
            <span className="detail-icon">
              <MessageSquareText aria-hidden="true" size={20} />
            </span>
            <div>
              <p className="section-kicker">WhatsApp messages</p>
              <h2>Patient messaging setup</h2>
              <p>
                Set up the messages this clinic can send. We will guide you one
                step at a time.
              </p>
            </div>
          </div>
          <MaterialButton
            variant="outlined"
            color="secondary"
            className="secondary-button message-status-refresh"
            disabled={loading || syncing || !connection.ready}
            onClick={refreshStatus}
            type="button"
          >
            <RefreshCw
              aria-hidden="true"
              className={syncing ? 'spin' : ''}
              size={16}
            />
            {syncing ? 'Checking…' : 'Check status'}
          </MaterialButton>
        </div>

        <SetupOverview
          appointmentConfirmation={appointmentConfirmation}
          appointmentReminder={appointmentReminder}
          connectionDescription={connection.description}
          connectionLabel={connection.label}
          connectionTone={connection.tone}
          loading={loading && connection.ready}
          staffFollowUp={staffFollowUp}
        />

        {!connection.ready && (
          <div
            className={`message-setup-blocker tone-${connection.tone}`}
            role="status"
          >
            <span className="message-setup-blocker-icon">
              {connection.tone === 'waiting' ? (
                <Clock3 aria-hidden="true" size={21} />
              ) : connection.tone === 'locked' ? (
                <LockKeyhole aria-hidden="true" size={21} />
              ) : (
                <CircleAlert aria-hidden="true" size={21} />
              )}
            </span>
            <div>
              <strong>WhatsApp must be ready first</strong>
              <p>{connection.description}</p>
              <p className="next-step-copy">
                <strong>Next step:</strong> Open the clinic&apos;s WhatsApp
                setup, fix or finish the connection, then return here. Message
                setup will unlock automatically when the status is Connected.
              </p>
            </div>
          </div>
        )}

        {connection.ready && loading && (
          <div className="message-setup-loading" role="status">
            <LoaderCircle aria-hidden="true" className="spin" size={18} />
            <span>Checking message setup…</span>
          </div>
        )}

        {connection.ready && !loading && (
          <div className="message-purpose-groups">
            <MessagePurposeCard
              description="Sends the secure appointment link after booking, including when the normal reply window has closed."
              evidence={evidenceByPurpose.APPOINTMENT_CONFIRMATION}
              icon="confirmation"
              options={grouped.APPOINTMENT_CONFIRMATION}
              selectedId={selected.APPOINTMENT_CONFIRMATION}
              state={appointmentConfirmation}
              submitting={submitting === 'APPOINTMENT_CONFIRMATION'}
              title="Appointment confirmations"
              onSelect={(id) => {
                setSelected((current) => ({
                  ...current,
                  APPOINTMENT_CONFIRMATION: id,
                }));
              }}
              onSetup={() => {
                setModalError('');
                setConfirmPurpose('APPOINTMENT_CONFIRMATION');
              }}
            />
            <MessagePurposeCard
              description="Optional reminders sent before an appointment."
              evidence={evidenceByPurpose.APPOINTMENT_REMINDER}
              icon="reminder"
              options={grouped.APPOINTMENT_REMINDER}
              selectedId={selected.APPOINTMENT_REMINDER}
              state={appointmentReminder}
              submitting={submitting === 'APPOINTMENT_REMINDER'}
              title="Appointment reminders"
              onSelect={(id) => {
                setSelected((current) => ({
                  ...current,
                  APPOINTMENT_REMINDER: id,
                }));
              }}
              onSetup={() => {
                setModalError('');
                setConfirmPurpose('APPOINTMENT_REMINDER');
              }}
            />
            <MessagePurposeCard
              description="Lets staff start a WhatsApp conversation again when a normal reply is no longer available."
              evidence={evidenceByPurpose.PATIENT_CONTACT}
              icon="follow-up"
              options={grouped.PATIENT_CONTACT}
              selectedId={selected.PATIENT_CONTACT}
              state={staffFollowUp}
              submitting={submitting === 'PATIENT_CONTACT'}
              title="Staff follow-up"
              onSelect={(id) => {
                setSelected((current) => ({ ...current, PATIENT_CONTACT: id }));
              }}
              onSetup={() => {
                setModalError('');
                setConfirmPurpose('PATIENT_CONTACT');
              }}
            />
          </div>
        )}

        {error !== '' && (
          <div className="inline-error patient-message-feedback" role="alert">
            <CircleAlert aria-hidden="true" size={17} />
            <span>
              <strong>We could not update message setup.</strong>
              {error}
            </span>
          </div>
        )}
        {notice !== '' && (
          <div
            className="success-banner patient-message-feedback"
            role="status"
          >
            <CheckCircle2 aria-hidden="true" size={17} />
            <span>{notice}</span>
          </div>
        )}
      </section>

      {confirmPurpose !== null && confirmationOption !== null && (
        <ModalSurface
          ariaLabelledBy="meta-message-confirm-title"
          className="message-approval-dialog"
          onClose={() => {
            if (submitting === null) {
              setModalError('');
              setConfirmPurpose(null);
            }
          }}
        >
          <div className="message-approval-dialog-header">
            <span className="message-approval-dialog-icon">
              <MessageSquareText aria-hidden="true" size={20} />
            </span>
            <div>
              <p className="section-kicker">Confirm submission</p>
              <h2 id="meta-message-confirm-title">
                Send this message to Meta?
              </h2>
              <p>
                Meta must approve this message before the clinic can use it.
                Check the preview before you continue.
              </p>
            </div>
          </div>
          <div className="message-approval-preview">
            <div>
              <strong>{confirmationOption.title}</strong>
              <span>{confirmationOption.languageLabel}</span>
            </div>
            <q>{confirmationOption.preview}</q>
          </div>
          <div className="message-approval-warning">
            <CircleAlert aria-hidden="true" size={17} />
            <span>
              After submission, this message is managed through Meta approval.
              Cancel now if you want to choose a different message.
            </span>
          </div>
          {modalError !== '' && (
            <div className="inline-error message-approval-error" role="alert">
              <CircleAlert aria-hidden="true" size={17} />
              <span>
                <strong>Could not send this message to Meta.</strong>
                {modalError}
              </span>
            </div>
          )}
          <footer className="message-approval-dialog-actions">
            <MaterialButton
              variant="outlined"
              color="secondary"
              className="secondary-button"
              disabled={submitting !== null}
              onClick={() => {
                setModalError('');
                setConfirmPurpose(null);
              }}
              type="button"
            >
              Cancel
            </MaterialButton>
            <MaterialButton
              variant="contained"
              color="primary"
              className="primary-action-button"
              disabled={submitting !== null}
              onClick={() => {
                void setup(confirmPurpose);
              }}
              type="button"
            >
              {submitting !== null ? (
                <LoaderCircle aria-hidden="true" className="spin" size={17} />
              ) : (
                <MessageSquareText aria-hidden="true" size={17} />
              )}
              {submitting !== null
                ? 'Sending…'
                : modalError !== ''
                  ? 'Try again'
                  : 'Send to Meta'}
            </MaterialButton>
          </footer>
        </ModalSurface>
      )}
    </>
  );
}

function SetupOverview({
  appointmentConfirmation,
  appointmentReminder,
  connectionDescription,
  connectionLabel,
  connectionTone,
  loading,
  staffFollowUp,
}: {
  appointmentConfirmation: MessageSetupState;
  appointmentReminder: MessageSetupState;
  connectionDescription: string;
  connectionLabel: string;
  connectionTone: MessageSetupTone;
  loading: boolean;
  staffFollowUp: MessageSetupState;
}) {
  return (
    <section
      className="message-setup-overview"
      aria-labelledby="message-setup-overview-title"
    >
      <div className="message-setup-overview-heading">
        <div>
          <h3 id="message-setup-overview-title">Setup status</h3>
          <p>
            Read-only status summary. Use the message controls below to make
            changes.
          </p>
        </div>
      </div>
      <div className="message-setup-steps">
        <SetupStep
          description={connectionDescription}
          label={connectionLabel}
          number="1"
          title="WhatsApp connection"
          tone={connectionTone}
        />
        <SetupStep
          description={
            loading
              ? 'Checking current setup…'
              : appointmentConfirmation.description
          }
          label={loading ? 'Checking…' : appointmentConfirmation.label}
          number="2"
          title="Appointment confirmations"
          tone={loading ? 'neutral' : appointmentConfirmation.tone}
        />
        <SetupStep
          description={
            loading
              ? 'Checking current setup…'
              : appointmentReminder.description
          }
          label={loading ? 'Checking…' : appointmentReminder.label}
          number="3"
          optional
          title="Appointment reminders"
          tone={loading ? 'neutral' : appointmentReminder.tone}
        />
        <SetupStep
          description={
            loading ? 'Checking current setup…' : staffFollowUp.description
          }
          label={loading ? 'Checking…' : staffFollowUp.label}
          number="4"
          title="Staff follow-up"
          tone={loading ? 'neutral' : staffFollowUp.tone}
        />
      </div>
    </section>
  );
}

function SetupStep({
  description,
  label,
  number,
  optional = false,
  title,
  tone,
}: {
  description: string;
  label: string;
  number: string;
  optional?: boolean;
  title: string;
  tone: MessageSetupTone;
}) {
  return (
    <MaterialCard className={`message-setup-step is-status tone-${tone}`}>
      <div className="message-setup-step-top">
        <span className="message-setup-number">{number}</span>
        <StatusPill label={label} tone={tone} />
      </div>
      <div>
        <h4>
          {title}
          {optional && <small>Optional</small>}
        </h4>
        <p>{description}</p>
      </div>
    </MaterialCard>
  );
}

function MessagePurposeCard({
  description,
  evidence,
  icon,
  onSelect,
  onSetup,
  options,
  selectedId,
  state,
  submitting,
  title,
}: {
  description: string;
  evidence: ProviderTemplateEvidence | null;
  icon: 'confirmation' | 'follow-up' | 'reminder';
  onSelect: (id: string) => void;
  onSetup: () => void;
  options: readonly ProviderMessageOption[];
  selectedId: string;
  state: MessageSetupState;
  submitting: boolean;
  title: string;
}) {
  const Icon =
    icon === 'reminder'
      ? CalendarClock
      : icon === 'confirmation'
        ? ShieldCheck
        : MessageCircleReply;

  return (
    <MaterialCard className={`message-purpose-card purpose-tone-${state.tone}`}>
      <header className="message-purpose-heading">
        <div className="message-purpose-title">
          <span className="message-purpose-icon">
            <Icon aria-hidden="true" size={19} />
          </span>
          <div>
            <h3>{title}</h3>
            <p>{description}</p>
          </div>
        </div>
        <StatusPill label={state.label} tone={state.tone} />
      </header>

      {state.active !== null ? (
        <ActiveMessage
          evidence={evidence}
          option={state.active}
          state={state}
        />
      ) : state.anotherMessageIsActive ? (
        <div className="message-simple-note tone-neutral" role="status">
          <CheckCircle2 aria-hidden="true" size={18} />
          <span>{state.description}</span>
        </div>
      ) : state.selectable.length === 0 ? (
        <div className="message-simple-note tone-attention" role="status">
          <CircleAlert aria-hidden="true" size={18} />
          <span>{state.description}</span>
        </div>
      ) : (
        <>
          <fieldset className="message-choice-fieldset">
            <legend>Choose one message</legend>
            <p className="message-choice-help">
              {options.length === 1
                ? 'One message is available. Preview it before sending it to Meta for approval.'
                : `${String(options.length)} messages are available. Preview each one before sending your choice to Meta for approval.`}
            </p>
            <div className="message-option-grid">
              {state.selectable.map((option) => (
                <label
                  className={`message-option ${
                    selectedId === option.id ? 'selected' : ''
                  }`}
                  key={option.id}
                >
                  <MaterialInput
                    checked={selectedId === option.id}
                    disabled={submitting}
                    name={`message-option-${option.purpose}`}
                    type="radio"
                    value={option.id}
                    onChange={() => {
                      onSelect(option.id);
                    }}
                  />
                  <span className="message-option-copy">
                    <span className="message-option-name-row">
                      <strong>{option.title}</strong>
                      <small>{option.languageLabel}</small>
                    </span>
                    <span className="message-option-description">
                      {option.description}
                    </span>
                    <q>{option.preview}</q>
                  </span>
                </label>
              ))}
            </div>
          </fieldset>
          <div className="message-purpose-action-row">
            <MaterialButton
              variant="contained"
              color="primary"
              className="primary-action-button message-option-action"
              disabled={selectedId === '' || submitting}
              onClick={onSetup}
              type="button"
            >
              <MessageSquareText aria-hidden="true" size={17} />
              Send to Meta for approval
            </MaterialButton>
            <small>
              You will review the selected message once more before it is
              submitted.
            </small>
          </div>
        </>
      )}
    </MaterialCard>
  );
}

function ActiveMessage({
  evidence,
  option,
  state,
}: {
  evidence: ProviderTemplateEvidence | null;
  option: ProviderMessageOption;
  state: MessageSetupState;
}) {
  return (
    <div className="active-message-layout">
      <section className="active-message-summary" aria-label="Current message">
        <div className="active-message-heading">
          <span>Current message</span>
          <small>{option.languageLabel}</small>
        </div>
        <strong>{option.title}</strong>
        <q>{option.preview}</q>
      </section>

      <div className={`message-simple-note tone-${state.tone}`} role="status">
        {state.tone === 'ready' ? (
          <CheckCircle2 aria-hidden="true" size={18} />
        ) : state.tone === 'waiting' ? (
          <Clock3 aria-hidden="true" size={18} />
        ) : (
          <CircleAlert aria-hidden="true" size={18} />
        )}
        <span>{state.description}</span>
      </div>

      {evidence !== null && (
        <MetaReviewDetails evidence={evidence} preview={option.preview} />
      )}
    </div>
  );
}

function MetaReviewDetails({
  evidence,
  preview,
}: {
  evidence: ProviderTemplateEvidence;
  preview: string;
}) {
  return (
    <details className="meta-review-details">
      <summary>
        <span>
          <ShieldCheck aria-hidden="true" size={17} />
          Meta review details
        </span>
        <small>For provider verification</small>
      </summary>
      <div className="meta-review-details-body">
        <p className="meta-review-help">
          These details come from the clinic&apos;s synchronized Meta template
          record. Clinic staff do not need to manage them.
        </p>
        <div className="meta-verification-badges">
          <span>Meta</span>
          <span>{evidence.category ?? 'Category unavailable'}</span>
          <span
            className={
              evidence.approvalStatus === 'APPROVED' ? 'approved' : undefined
            }
          >
            {evidence.approvalStatus}
          </span>
          <span>{evidence.isActive ? 'Active' : 'Inactive'}</span>
        </div>
        <dl>
          <div>
            <dt>Template name</dt>
            <dd>
              <code>{evidence.providerTemplateName}</code>
            </dd>
          </div>
          <div>
            <dt>Language</dt>
            <dd>{evidence.languageCode}</dd>
          </div>
          <div>
            <dt>Last synced</dt>
            <dd>{formatEvidenceTime(evidence.updatedAt)}</dd>
          </div>
        </dl>
        <div className="meta-verification-preview">
          <span>Message preview</span>
          <q>{preview}</q>
        </div>
      </div>
    </details>
  );
}

function StatusPill({
  label,
  tone,
}: {
  label: string;
  tone: MessageSetupTone;
}) {
  return <span className={`message-status-pill tone-${tone}`}>{label}</span>;
}

function selectActiveEvidence(
  evidence: readonly ProviderTemplateEvidence[],
  option: ProviderMessageOption | null,
): ProviderTemplateEvidence | null {
  if (option?.configuredTemplateId == null) return null;
  return (
    evidence.find(
      (template) =>
        template.provider === 'META' &&
        template.id === option.configuredTemplateId &&
        template.languageCode === option.languageCode,
    ) ?? null
  );
}

function formatEvidenceTime(value: string): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return 'Unavailable';
  return new Intl.DateTimeFormat(undefined, {
    dateStyle: 'medium',
    timeStyle: 'short',
  }).format(date);
}
