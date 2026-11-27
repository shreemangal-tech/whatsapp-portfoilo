'use client';

import { useEffect, useState } from 'react';
import { messageTemplateSchema, type MessageTemplate } from '@clinic/contracts';

import { apiRequest, errorMessage } from '../../lib/api-client';
import { MaterialButton } from '../ui/material-controls';
import styles from './settings-business-templates.module.css';
import { SettingsCard } from './settings-ui';

const path = '/whatsapp/templates/business';
const templatesSchema = messageTemplateSchema.array();
const assignments = {
  'status-first': {
    purpose: 'BUSINESS_MEETING_STATUS',
    parameterMappings: ['MEETING_STATUS', 'MEETING_DATETIME'],
  },
  'time-first': {
    purpose: 'BUSINESS_MEETING_STATUS',
    parameterMappings: ['MEETING_DATETIME', 'MEETING_STATUS'],
  },
  'inquiry-follow-up': {
    purpose: 'BUSINESS_INQUIRY_FOLLOW_UP',
    parameterMappings: [],
  },
  reminder: {
    purpose: 'BUSINESS_MEETING_REMINDER',
    parameterMappings: ['MEETING_DATETIME'],
  },
} as const;

export function SettingsBusinessTemplates({
  access: { clinicId, token },
}: {
  access: { clinicId: string; token: string };
}) {
  const [templates, setTemplates] = useState<MessageTemplate[] | null>(null);
  const [selection, setSelection] = useState('');
  const [assignment, setAssignment] = useState('');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{
    text: string;
    error: boolean;
  } | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    void apiRequest(path, templatesSchema, {
      clinicId,
      token,
      signal: controller.signal,
    })
      .then((data) => {
        if (!controller.signal.aborted) setTemplates(data);
      })
      .catch((error: unknown) => {
        if (!controller.signal.aborted) {
          setTemplates([]);
          setMessage({ text: errorMessage(error), error: true });
        }
      });
    return () => {
      controller.abort();
    };
  }, [clinicId, token]);

  async function sync() {
    setBusy(true);
    setMessage(null);
    try {
      const data = await apiRequest(path + '/sync', templatesSchema, {
        clinicId,
        token,
        method: 'POST',
      });
      setTemplates(data);
      setSelection('');
      setAssignment('');
      setMessage({
        text: 'Template status refreshed from Meta.',
        error: false,
      });
    } catch (error) {
      setMessage({ text: errorMessage(error), error: true });
    } finally {
      setBusy(false);
    }
  }

  async function save() {
    if (!Object.hasOwn(assignments, assignment) || !selection) return;
    setBusy(true);
    setMessage(null);
    try {
      const template = await apiRequest(
        path + '/' + selection,
        messageTemplateSchema,
        {
          clinicId,
          token,
          method: 'PATCH',
          body: {
            ...assignments[assignment as keyof typeof assignments],
            isActive: true,
          },
        },
      );
      setTemplates(
        (current) =>
          current?.map((item) => (item.id === template.id ? template : item)) ??
          [],
      );
      setMessage({ text: 'Template assignment saved.', error: false });
    } catch (error) {
      setMessage({ text: errorMessage(error), error: true });
    } finally {
      setBusy(false);
    }
  }

  const approved =
    templates?.filter((template) => template.approvalStatus === 'APPROVED') ??
    [];
  const selected = approved.find((template) => template.id === selection);
  const body = selected?.components.find(
    (item): item is { text: string } =>
      typeof item === 'object' &&
      item !== null &&
      'type' in item &&
      typeof item.type === 'string' &&
      item.type.toUpperCase() === 'BODY' &&
      'text' in item &&
      typeof item.text === 'string',
  );

  return (
    <SettingsCard
      title="WhatsApp message templates"
      description="Use approved Meta utility templates when the 24-hour reply window is closed."
    >
      <p className={styles.intro}>
        Create the templates in WhatsApp Manager and request Meta approval.
        Refresh status here once they are approved.
      </p>
      <div className={styles.actions}>
        <MaterialButton
          type="button"
          variant="outlined"
          disabled={busy}
          onClick={() => void sync()}
        >
          Refresh from Meta
        </MaterialButton>
      </div>
      {message && (
        <p
          role={message.error ? 'alert' : 'status'}
          className={[
            'settings-v2-notice',
            message.error ? 'attention' : '',
            styles.notice ?? '',
          ]
            .filter(Boolean)
            .join(' ')}
        >
          {message.text}
        </p>
      )}
      {templates === null ? (
        <p role="status" className={styles.stateNote}>
          Loading templates…
        </p>
      ) : approved.length === 0 ? (
        <p className={styles.emptyState}>
          No approved business utility templates are available.
        </p>
      ) : (
        <form
          className={styles.form}
          onSubmit={(event) => {
            event.preventDefault();
            void save();
          }}
        >
          <label className="settings-v2-field">
            <span>Approved template</span>
            <select
              className="settings-v2-input"
              required
              disabled={busy}
              value={selection}
              onChange={(event) => {
                setSelection(event.target.value);
                setAssignment('');
              }}
            >
              <option value="">Choose a template</option>
              {approved.map((template) => (
                <option key={template.id} value={template.id}>
                  {template.providerTemplateName} ({template.languageCode})
                  {template.purpose !== 'UNASSIGNED' ? ' · assigned' : ''}
                </option>
              ))}
            </select>
          </label>
          {body && <p className={styles.preview}>{body.text}</p>}
          <label className="settings-v2-field">
            <span>Purpose and placeholder order</span>
            <select
              className="settings-v2-input"
              required
              disabled={busy || !selected}
              value={assignment}
              onChange={(event) => {
                setAssignment(event.target.value);
              }}
            >
              <option value="">Choose the matching order</option>
              <option value="status-first">
                Status update · status, then date and time
              </option>
              <option value="time-first">
                Status update · date and time, then status
              </option>
              <option value="reminder">Reminder · date and time</option>
              <option value="inquiry-follow-up">
                Inquiry follow-up · no placeholders
              </option>
            </select>
          </label>
          <div className={styles.submitRow}>
            <MaterialButton
              type="submit"
              variant="contained"
              color="primary"
              disabled={busy || !selected || !assignment}
            >
              Save template assignment
            </MaterialButton>
          </div>
        </form>
      )}
    </SettingsCard>
  );
}
