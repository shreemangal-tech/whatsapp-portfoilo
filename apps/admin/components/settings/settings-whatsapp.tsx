'use client';

import { MaterialButton } from '../ui/material-controls';
import { useEffect, useState } from 'react';
import {
  CheckCircle2,
  CircleAlert,
  FlaskConical,
  LoaderCircle,
  MessageSquareText,
  RefreshCw,
} from 'lucide-react';

import {
  whatsappConnectionSchema,
  type WhatsappConnection,
} from '@clinic/contracts';

import { WhatsAppEmbeddedSignup } from '../whatsapp-embedded-signup';
import { SettingsBusinessTemplates } from './settings-business-templates';
import { apiRequest, errorMessage } from '../../lib/api-client';
import {
  formatSettingsTimestamp,
  whatsappOwnerState,
} from './settings-runtime';
import {
  SettingsCard,
  SettingsConfirmDialog,
  SettingsField,
  SettingsForm,
  SettingsNotice,
  SettingsSectionHeader,
} from './settings-ui';

export function SettingsWhatsapp({
  access,
  connection,
  onSaved,
  portfolio = false,
  canConfigureBusinessTemplates = false,
  readOnly = false,
}: {
  access: { clinicId: string; token: string };
  connection: WhatsappConnection | null;
  onSaved: () => void;
  portfolio?: boolean;
  canConfigureBusinessTemplates?: boolean;
  readOnly?: boolean;
}) {
  const summary = whatsappOwnerState(connection, portfolio);
  const isDevelopment = process.env.NODE_ENV !== 'production';
  const [pendingAction, setPendingAction] = useState<
    'check' | 'disconnect' | 'subscribe' | null
  >(null);
  const [actionError, setActionError] = useState('');
  const [actionMessage, setActionMessage] = useState('');
  const [confirmDisconnect, setConfirmDisconnect] = useState(false);

  async function runAction(
    action: 'check' | 'disconnect' | 'subscribe',
    request: () => Promise<unknown>,
    success: string,
  ): Promise<boolean> {
    setPendingAction(action);
    setActionError('');
    setActionMessage('');
    try {
      await request();
      setActionMessage(success);
      onSaved();
      return true;
    } catch (reason: unknown) {
      setActionError(friendlyWhatsappActionError(reason));
      return false;
    } finally {
      setPendingAction(null);
    }
  }

  return (
    <div className="settings-v2-section">
      <SettingsSectionHeader
        action={
          !readOnly && connection?.configured === true ? (
            <MaterialButton
              variant="outlined"
              color="secondary"
              className="secondary-button"
              disabled={pendingAction !== null}
              onClick={() =>
                void runAction(
                  'check',
                  () =>
                    apiRequest(
                      '/whatsapp/connection/validate',
                      whatsappConnectionSchema,
                      { ...access, method: 'POST' },
                    ),
                  'The WhatsApp connection was checked.',
                )
              }
              type="button"
            >
              {pendingAction === 'check' ? (
                <LoaderCircle aria-hidden="true" className="spin" size={16} />
              ) : (
                <RefreshCw aria-hidden="true" size={16} />
              )}
              {pendingAction === 'check' ? 'Checking…' : 'Check connection'}
            </MaterialButton>
          ) : undefined
        }
        description={
          portfolio
            ? 'Check your business number. You can read and reply to messages in Inbox.'
            : 'See whether the clinic WhatsApp number is ready. Receptionists send messages from Inbox, not from this page.'
        }
        eyebrow={portfolio ? 'Customer messaging' : 'Patient messaging'}
        title="WhatsApp"
      />

      <section className={`settings-v2-whatsapp-hero ${summary.key}`}>
        <span className="settings-v2-whatsapp-hero-icon">
          {summary.key === 'connected' ? (
            <CheckCircle2 aria-hidden="true" size={26} />
          ) : (
            <CircleAlert aria-hidden="true" size={26} />
          )}
        </span>
        <div>
          <span>WhatsApp status</span>
          <h3>{summary.title}</h3>
          <p>{summary.description}</p>
          {connection?.displayPhoneNumber != null && (
            <strong>{connection.displayPhoneNumber}</strong>
          )}
        </div>
      </section>

      {summary.key === 'needs_attention' && (
        <SettingsNotice title="What to do next" tone="attention">
          <p>
            {friendlyConnectionError(
              connection?.lastErrorCode ?? null,
              isDevelopment,
            )}
          </p>
          {!isDevelopment && (
            <p>
              Contact your setup provider if the problem continues after
              checking the connection.
            </p>
          )}
        </SettingsNotice>
      )}

      {summary.key === 'setting_up' && (
        <SettingsNotice title="Setup is not finished yet">
          <p>
            The WhatsApp number has been added, but one or more connection steps
            are still incomplete. Your setup provider can finish the remaining
            Meta setup.
          </p>
        </SettingsNotice>
      )}

      {summary.key === 'not_connected' && (
        <SettingsNotice title="WhatsApp has not been connected yet">
          <p>
            {portfolio
              ? 'Connect your WhatsApp Business number through Meta, or ask your setup provider for help.'
              : 'Your setup provider needs to connect your WhatsApp Business number.'}
            {!portfolio &&
              ' Clinic staff do not need to enter Meta IDs or access tokens.'}
          </p>
        </SettingsNotice>
      )}

      {connection !== null && connection.configured && (
        <SettingsCard
          description="A quick view of the connection and recent messaging activity."
          title="Connection health"
        >
          <div className="settings-v2-health-grid">
            <HealthItem
              status={
                connection.hasRecentWebhook
                  ? 'Recent activity'
                  : connection.ready
                    ? 'Ready'
                    : 'Not ready'
              }
              tone={connection.ready ? 'success' : 'attention'}
              label={
                portfolio
                  ? 'Receive customer messages'
                  : 'Receive patient messages'
              }
              text={
                connection.hasRecentWebhook
                  ? `Recent message activity · ${formatSettingsTimestamp(connection.lastWebhookAt)}`
                  : connection.ready
                    ? 'The connection is ready. No incoming message has been received in the last 24 hours.'
                    : 'Incoming messages are not ready yet.'
              }
            />
            <HealthItem
              status={
                connection.hasSuccessfulOutbound
                  ? 'Confirmed'
                  : connection.ready
                    ? 'Ready'
                    : 'Not ready'
              }
              tone={connection.ready ? 'success' : 'attention'}
              label={portfolio ? 'Send messages' : 'Send clinic messages'}
              text={
                connection.hasSuccessfulOutbound
                  ? `Successful send recorded · ${formatSettingsTimestamp(connection.lastSuccessfulOutboundAt)}`
                  : connection.ready
                    ? 'The connection is ready. No successful outbound message has been recorded yet.'
                    : 'Outbound messaging is not ready yet.'
              }
            />
            <HealthItem
              status={
                connection.approvedTemplateCount > 0
                  ? 'Available'
                  : 'None approved'
              }
              tone={
                connection.approvedTemplateCount > 0 ? 'success' : 'neutral'
              }
              label="Approved starting messages"
              text={`${String(connection.approvedTemplateCount)} approved · ${String(connection.templateCount)} total`}
            />
          </div>
        </SettingsCard>
      )}

      {actionError !== '' && (
        <SettingsNotice title="WhatsApp could not be updated" tone="attention">
          <p>{actionError}</p>
        </SettingsNotice>
      )}
      {actionMessage !== '' && (
        <SettingsNotice title="Done" tone="success">
          <p>{actionMessage}</p>
        </SettingsNotice>
      )}

      {canConfigureBusinessTemplates && !readOnly && !connection?.ready && (
        <WhatsAppEmbeddedSignup
          businessOwner
          clinic={{
            id: access.clinicId,
            whatsappStatus: connection?.connectionStatus ?? null,
          }}
          onStatusRefresh={onSaved}
          token={access.token}
        />
      )}
      {canConfigureBusinessTemplates && connection?.ready && (
        <SettingsBusinessTemplates key={access.clinicId} access={access} />
      )}

      {isDevelopment && !portfolio && (
        <DeveloperWhatsappTools
          access={access}
          connection={connection}
          onSaved={onSaved}
          onRequestDisconnect={() => {
            setConfirmDisconnect(true);
          }}
          pendingAction={pendingAction}
          runAction={runAction}
        />
      )}

      {confirmDisconnect && (
        <SettingsConfirmDialog
          confirmLabel="Disable WhatsApp"
          danger
          description="This pauses sending and receiving WhatsApp messages until you reconnect. Existing conversations are kept."
          onCancel={() => {
            setConfirmDisconnect(false);
          }}
          onConfirm={() => {
            void runAction(
              'disconnect',
              () =>
                apiRequest('/whatsapp/connection', whatsappConnectionSchema, {
                  ...access,
                  method: 'DELETE',
                }),
              'The WhatsApp connection was disabled.',
            ).then((saved) => {
              if (saved) setConfirmDisconnect(false);
            });
          }}
          pending={pendingAction === 'disconnect'}
          title="Disable this WhatsApp connection?"
        />
      )}
    </div>
  );
}

function HealthItem({
  label,
  status,
  text,
  tone,
}: {
  label: string;
  status: string;
  text: string;
  tone: 'attention' | 'neutral' | 'success';
}) {
  return (
    <div className={`settings-v2-health-item ${tone}`}>
      {tone === 'success' ? (
        <CheckCircle2 aria-hidden="true" size={19} />
      ) : (
        <CircleAlert aria-hidden="true" size={19} />
      )}
      <span>
        <strong>{label}</strong>
        <small>{text}</small>
      </span>
      <b>{status}</b>
    </div>
  );
}

function DeveloperWhatsappTools({
  access,
  connection,
  onRequestDisconnect,
  onSaved,
  pendingAction,
  runAction,
}: {
  access: { clinicId: string; token: string };
  connection: WhatsappConnection | null;
  onRequestDisconnect: () => void;
  onSaved: () => void;
  pendingAction: 'check' | 'disconnect' | 'subscribe' | null;
  runAction: (
    action: 'check' | 'disconnect' | 'subscribe',
    request: () => Promise<unknown>,
    success: string,
  ) => Promise<boolean>;
}) {
  const [form, setForm] = useState({
    accessToken: '',
    businessAccountName: connection?.businessAccountName ?? '',
    displayPhoneNumber: connection?.displayPhoneNumber ?? '',
    phoneNumberId: connection?.phoneNumberId ?? '',
    verifyToken: '',
    wabaId: connection?.wabaId ?? '',
  });

  useEffect(() => {
    setForm((current) => ({
      ...current,
      businessAccountName: connection?.businessAccountName ?? '',
      displayPhoneNumber: connection?.displayPhoneNumber ?? '',
      phoneNumberId: connection?.phoneNumberId ?? '',
      wabaId: connection?.wabaId ?? '',
    }));
  }, [connection]);

  return (
    <details className="settings-v2-advanced">
      <summary>
        <FlaskConical aria-hidden="true" size={18} />
        <span>
          <strong>Developer connection tools</strong>
          <small>
            Local development only. Clinic staff should not use these controls.
          </small>
        </span>
      </summary>
      <div className="settings-v2-advanced-body">
        {connection?.configured === true ? (
          <SettingsForm
            dirty={form.accessToken.trim() !== ''}
            onSubmit={async () => {
              await apiRequest(
                '/whatsapp/connection/access-token',
                whatsappConnectionSchema,
                {
                  ...access,
                  body: { accessToken: form.accessToken.trim() },
                  method: 'POST',
                },
              );
              setForm((current) => ({ ...current, accessToken: '' }));
              onSaved();
            }}
            saveLabel="Save and check token"
          >
            <SettingsCard
              description="Use this only when the current Meta access token has expired or been replaced."
              title="Replace access token"
            >
              <SettingsField
                required
                autoComplete="off"
                label="New Meta access token"
                type="password"
                value={form.accessToken}
                onChange={(accessToken) => {
                  setForm((current) => ({ ...current, accessToken }));
                }}
              />
            </SettingsCard>
          </SettingsForm>
        ) : (
          <SettingsForm
            dirty={
              form.wabaId.trim() !== '' ||
              form.phoneNumberId.trim() !== '' ||
              form.displayPhoneNumber.trim() !== '' ||
              form.accessToken.trim() !== '' ||
              form.verifyToken.trim() !== ''
            }
            error={connectionFormError(form)}
            onSubmit={async () => {
              await apiRequest(
                '/whatsapp/connection',
                whatsappConnectionSchema,
                {
                  ...access,
                  body: {
                    accessToken: form.accessToken.trim(),
                    businessAccountName:
                      form.businessAccountName.trim() || null,
                    displayPhoneNumber: form.displayPhoneNumber.trim(),
                    phoneNumberId: form.phoneNumberId.trim(),
                    verifyToken: form.verifyToken.trim(),
                    wabaId: form.wabaId.trim(),
                  },
                  method: 'POST',
                },
              );
              setForm((current) => ({
                ...current,
                accessToken: '',
                verifyToken: '',
              }));
              onSaved();
            }}
            saveLabel="Save developer credentials"
          >
            <SettingsCard
              description="This validates credentials and phone assets only. Register the phone through Provider Workspace Embedded Signup."
              title="Initial Meta connection"
            >
              <div className="settings-v2-grid two-columns">
                <SettingsField
                  required
                  label="WABA ID"
                  value={form.wabaId}
                  onChange={(wabaId) => {
                    setForm((current) => ({ ...current, wabaId }));
                  }}
                />
                <SettingsField
                  required
                  label="Phone number ID"
                  value={form.phoneNumberId}
                  onChange={(phoneNumberId) => {
                    setForm((current) => ({ ...current, phoneNumberId }));
                  }}
                />
                <SettingsField
                  required
                  label="Display phone number"
                  value={form.displayPhoneNumber}
                  onChange={(displayPhoneNumber) => {
                    setForm((current) => ({ ...current, displayPhoneNumber }));
                  }}
                />
                <SettingsField
                  label="Business account name"
                  value={form.businessAccountName}
                  onChange={(businessAccountName) => {
                    setForm((current) => ({ ...current, businessAccountName }));
                  }}
                />
                <SettingsField
                  required
                  autoComplete="off"
                  label="Access token"
                  type="password"
                  value={form.accessToken}
                  onChange={(accessToken) => {
                    setForm((current) => ({ ...current, accessToken }));
                  }}
                />
                <SettingsField
                  required
                  autoComplete="off"
                  label="Webhook verify token"
                  type="password"
                  value={form.verifyToken}
                  onChange={(verifyToken) => {
                    setForm((current) => ({ ...current, verifyToken }));
                  }}
                />
              </div>
            </SettingsCard>
          </SettingsForm>
        )}

        {connection?.configured === true && (
          <SettingsCard title="Connection maintenance">
            <div className="settings-v2-maintenance-actions">
              <MaterialButton
                variant="outlined"
                color="secondary"
                className="secondary-button"
                disabled={pendingAction !== null}
                onClick={() =>
                  void runAction(
                    'check',
                    () =>
                      apiRequest(
                        '/whatsapp/connection/validate',
                        whatsappConnectionSchema,
                        { ...access, method: 'POST' },
                      ),
                    'Meta credentials and phone assets were checked.',
                  )
                }
                type="button"
              >
                Check credentials and phone
              </MaterialButton>
              {connection.phoneRegistrationStatus === 'REGISTERED' ? (
                <MaterialButton
                  variant="outlined"
                  color="secondary"
                  className="secondary-button"
                  disabled={
                    pendingAction !== null ||
                    connection.credentialsStatus !== 'VALIDATED' ||
                    connection.assetsStatus !== 'VALIDATED'
                  }
                  onClick={() =>
                    void runAction(
                      'subscribe',
                      () =>
                        apiRequest(
                          '/whatsapp/connection/subscribe',
                          whatsappConnectionSchema,
                          { ...access, method: 'POST' },
                        ),
                      'Incoming WhatsApp messages were connected.',
                    )
                  }
                  type="button"
                >
                  <MessageSquareText aria-hidden="true" size={16} /> Connect
                  incoming messages
                </MaterialButton>
              ) : (
                <SettingsNotice title="Meta phone registration required">
                  <p>
                    Manual credentials cannot register a phone with Meta. Use
                    Provider Workspace Embedded Signup before connecting
                    incoming messages.
                  </p>
                </SettingsNotice>
              )}
              <MaterialButton
                variant="contained"
                color="error"
                className="danger-button"
                disabled={pendingAction !== null}
                onClick={onRequestDisconnect}
                type="button"
              >
                Disable connection
              </MaterialButton>
            </div>
          </SettingsCard>
        )}
      </div>
    </details>
  );
}

function connectionFormError(form: {
  accessToken: string;
  displayPhoneNumber: string;
  phoneNumberId: string;
  verifyToken: string;
  wabaId: string;
}): string | null {
  if (!/^\d{1,32}$/.test(form.wabaId.trim()))
    return 'Enter a valid numeric WABA ID.';
  if (!/^\d{1,32}$/.test(form.phoneNumberId.trim()))
    return 'Enter a valid numeric phone number ID.';
  if (form.displayPhoneNumber.trim().length < 7)
    return 'Enter the WhatsApp display phone number.';
  if (form.accessToken.trim().length < 16)
    return 'Enter a valid Meta access token.';
  if (form.verifyToken.trim().length < 16)
    return 'Enter a webhook verify token with at least 16 characters.';
  return null;
}

function friendlyConnectionError(
  code: string | null,
  development: boolean,
): string {
  if (code === 'PROVIDER_AUTHENTICATION_FAILED') {
    return development
      ? 'The Meta access token is expired or invalid. Replace it in Developer connection tools.'
      : 'The saved Meta connection is no longer authorized.';
  }
  if (code === 'PROVIDER_REQUEST_INVALID') {
    return development
      ? 'Meta rejected the last request. Check the phone asset, test recipient and approved message setup.'
      : 'Meta rejected the last WhatsApp request.';
  }
  if (code === 'PROVIDER_RATE_LIMITED') {
    return 'Meta temporarily limited message sending. Wait a few minutes and check again.';
  }
  if (code === 'OUTBOUND_RETRY_EXHAUSTED') {
    return 'The last WhatsApp message could not be delivered after several attempts.';
  }
  return 'The connection is not fully healthy right now.';
}

function friendlyWhatsappActionError(reason: unknown): string {
  const message = errorMessage(reason);
  if (message.includes('Meta could not validate')) {
    return 'Meta could not confirm the saved WhatsApp connection. Check the connection details or ask your setup provider.';
  }
  if (message.includes('Save the WhatsApp connection')) {
    return 'Connect the clinic WhatsApp number first.';
  }
  return message;
}
