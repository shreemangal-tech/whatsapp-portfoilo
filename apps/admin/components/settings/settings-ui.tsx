'use client';

import { MaterialPanel } from '../ui/material-controls';
import {
  MaterialButton,
  MaterialInput,
  MaterialSelect,
} from '../ui/material-controls';
import type { ReactNode, SyntheticEvent } from 'react';
import { createContext, useContext, useEffect, useState } from 'react';
import { CheckCircle2, CircleAlert, LoaderCircle, X } from 'lucide-react';

import { errorMessage } from '../../lib/api-client';
import { ModalSurface } from '../ui/modal-surface';

const SettingsDirtyContext = createContext<((dirty: boolean) => void) | null>(
  null,
);

export function SettingsDirtyProvider({
  children,
  onDirtyChange,
}: {
  children: ReactNode;
  onDirtyChange: (dirty: boolean) => void;
}) {
  return (
    <SettingsDirtyContext.Provider value={onDirtyChange}>
      {children}
    </SettingsDirtyContext.Provider>
  );
}

export function SettingsSectionHeader({
  eyebrow,
  title,
  description,
  action,
}: {
  action?: ReactNode;
  description: string;
  eyebrow: string;
  title: string;
}) {
  return (
    <header className="settings-v2-section-header">
      <div>
        <p className="section-kicker">{eyebrow}</p>
        <h2>{title}</h2>
        <p>{description}</p>
      </div>
      {action}
    </header>
  );
}

export function SettingsCard({
  children,
  description,
  title,
}: {
  children: ReactNode;
  description?: string;
  title?: string;
}) {
  return (
    <MaterialPanel className="settings-v2-card">
      {title !== undefined && (
        <div className="settings-v2-card-heading">
          <h3>{title}</h3>
          {description !== undefined && <p>{description}</p>}
        </div>
      )}
      {children}
    </MaterialPanel>
  );
}

export function SettingsForm({
  children,
  cleanLabel = 'Everything is up to date.',
  dirty,
  error: validationError,
  onReset,
  onSubmit,
  saveLabel = 'Save changes',
  successLabel = 'Changes saved.',
  noValidate = false,
}: {
  children: ReactNode;
  cleanLabel?: string;
  dirty: boolean;
  error?: string | null;
  onReset?: () => void;
  onSubmit: () => Promise<void> | Promise<boolean | undefined>;
  saveLabel?: string;
  successLabel?: string;
  noValidate?: boolean;
}) {
  const reportDirty = useContext(SettingsDirtyContext);
  const [pending, setPending] = useState(false);
  const [requestError, setRequestError] = useState('');
  const [saved, setSaved] = useState(false);
  const hasValidationError =
    validationError !== null && validationError !== undefined;

  useEffect(() => {
    reportDirty?.(dirty);
    return () => {
      reportDirty?.(false);
    };
  }, [dirty, reportDirty]);

  async function submit(event: SyntheticEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!dirty || hasValidationError) return;
    setPending(true);
    setRequestError('');
    setSaved(false);
    try {
      const result = await onSubmit();
      if (result !== false) setSaved(true);
    } catch (reason: unknown) {
      setRequestError(errorMessage(reason));
    } finally {
      setPending(false);
    }
  }

  return (
    <form
      className="settings-v2-form"
      data-dirty={dirty}
      noValidate={noValidate}
      onSubmit={(event) => void submit(event)}
    >
      {children}
      {hasValidationError && (
        <div className="settings-v2-feedback error" role="alert">
          <CircleAlert aria-hidden="true" size={17} />
          <span>{validationError}</span>
        </div>
      )}
      {requestError !== '' && (
        <div className="settings-v2-feedback error" role="alert">
          <CircleAlert aria-hidden="true" size={17} />
          <span>{requestError}</span>
        </div>
      )}
      {saved && !dirty && (
        <div className="settings-v2-feedback success" role="status">
          <CheckCircle2 aria-hidden="true" size={17} />
          <span>{successLabel}</span>
        </div>
      )}
      <div className="settings-v2-savebar">
        <span>
          {pending
            ? 'Saving…'
            : dirty
              ? 'You have unsaved changes.'
              : cleanLabel}
        </span>
        <div>
          {onReset !== undefined && dirty && (
            <MaterialButton
              variant="outlined"
              color="secondary"
              size="small"
              className="secondary-button compact"
              disabled={pending}
              onClick={onReset}
              type="button"
            >
              Discard
            </MaterialButton>
          )}
          <MaterialButton
            variant="contained"
            color="primary"
            className="primary-action-button"
            disabled={pending || !dirty || hasValidationError}
            type="submit"
          >
            {pending && (
              <LoaderCircle aria-hidden="true" className="spin" size={16} />
            )}
            {pending ? 'Saving…' : saveLabel}
          </MaterialButton>
        </div>
      </div>
    </form>
  );
}

export function SettingsField({
  autoComplete,
  help,
  label,
  labelNote,
  max,
  maxLength,
  min,
  onChange,
  placeholder,
  required = false,
  type = 'text',
  value,
}: {
  autoComplete?: string;
  help?: string;
  label: string;
  labelNote?: string;
  max?: number;
  maxLength?: number;
  min?: number;
  onChange: (value: string) => void;
  placeholder?: string;
  required?: boolean;
  type?: 'email' | 'number' | 'password' | 'tel' | 'text';
  value: string;
}) {
  return (
    <label className="settings-v2-field">
      <span>
        {label}
        {!required && <small>{labelNote ?? 'Optional'}</small>}
      </span>
      <MaterialInput
        autoComplete={autoComplete}
        max={max}
        maxLength={maxLength}
        min={min}
        placeholder={placeholder}
        required={required}
        type={type}
        value={value}
        onChange={(event) => {
          onChange(event.target.value);
        }}
      />
      {help !== undefined && (
        <small className="settings-v2-field-help">{help}</small>
      )}
    </label>
  );
}

export function SettingsSelect({
  children,
  help,
  label,
  onChange,
  value,
}: {
  children: ReactNode;
  help?: string;
  label: string;
  onChange: (value: string) => void;
  value: string;
}) {
  return (
    <label className="settings-v2-field">
      <span>{label}</span>
      <MaterialSelect
        value={value}
        onChange={(event) => {
          onChange(event.target.value);
        }}
      >
        {children}
      </MaterialSelect>
      {help !== undefined && (
        <small className="settings-v2-field-help">{help}</small>
      )}
    </label>
  );
}

export function SettingsNotice({
  children,
  title,
  tone = 'info',
}: {
  children: ReactNode;
  title: string;
  tone?: 'attention' | 'info' | 'success';
}) {
  return (
    <div
      className={`settings-v2-notice ${tone}`}
      role={tone === 'attention' ? 'alert' : 'status'}
    >
      {tone === 'success' ? (
        <CheckCircle2 aria-hidden="true" size={19} />
      ) : (
        <CircleAlert aria-hidden="true" size={19} />
      )}
      <div>
        <strong>{title}</strong>
        <div>{children}</div>
      </div>
    </div>
  );
}

export function SettingsToggle({
  checked,
  description,
  disabled = false,
  label,
  onChange,
  status,
}: {
  checked: boolean;
  description: string;
  disabled?: boolean;
  label: string;
  onChange: (checked: boolean) => void;
  status?: string;
}) {
  return (
    <label className={`settings-v2-toggle-row${disabled ? ' disabled' : ''}`}>
      <span>
        <strong>{label}</strong>
        <small>{description}</small>
      </span>
      {status !== undefined && <b>{status}</b>}
      <MaterialInput
        checked={checked}
        disabled={disabled}
        type="checkbox"
        onChange={(event) => {
          onChange(event.target.checked);
        }}
      />
    </label>
  );
}

export function SettingsConfirmDialog({
  cancelLabel = 'Cancel',
  confirmLabel,
  danger = false,
  description,
  onCancel,
  onConfirm,
  pending,
  title,
}: {
  cancelLabel?: string;
  confirmLabel: string;
  danger?: boolean;
  description: string;
  onCancel: () => void;
  onConfirm: () => void;
  pending: boolean;
  title: string;
}) {
  const titleId = 'settings-confirm-dialog-title';
  return (
    <ModalSurface
      ariaLabelledBy={titleId}
      className="settings-v2-confirm-dialog"
      onClose={pending ? () => undefined : onCancel}
    >
      <MaterialButton
        aria-label="Close"
        className="settings-v2-dialog-close"
        disabled={pending}
        onClick={onCancel}
        type="button"
      >
        <X aria-hidden="true" size={18} />
      </MaterialButton>
      <CircleAlert aria-hidden="true" size={26} />
      <h2 id={titleId}>{title}</h2>
      <p>{description}</p>
      <div className="settings-v2-dialog-actions">
        <MaterialButton
          variant="outlined"
          color="secondary"
          className="secondary-button"
          disabled={pending}
          onClick={onCancel}
          type="button"
        >
          {cancelLabel}
        </MaterialButton>
        <MaterialButton
          className={danger ? 'danger-button' : 'primary-action-button'}
          disabled={pending}
          onClick={onConfirm}
          type="button"
        >
          {pending ? 'Saving…' : confirmLabel}
        </MaterialButton>
      </div>
    </ModalSurface>
  );
}
