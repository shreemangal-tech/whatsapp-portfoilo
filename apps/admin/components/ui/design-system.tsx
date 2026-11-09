'use client';

import { MaterialButton } from './material-controls';
import Alert from '@mui/material/Alert';
import Chip from '@mui/material/Chip';
import Typography from '@mui/material/Typography';
import type {
  ButtonHTMLAttributes,
  HTMLAttributes,
  ReactElement,
  ReactNode,
} from 'react';
import { cloneElement, useId, useRef } from 'react';

type ButtonVariant = 'primary' | 'secondary' | 'quiet' | 'danger';
type StatusTone = 'neutral' | 'success' | 'warning' | 'danger' | 'info';

function classes(...values: (string | false | null | undefined)[]): string {
  return values.filter(Boolean).join(' ');
}

export function Button({
  className,
  type = 'button',
  variant = 'secondary',
  ...props
}: Omit<ButtonHTMLAttributes<HTMLButtonElement>, 'color'> & {
  variant?: ButtonVariant;
}) {
  return (
    <MaterialButton
      className={classes('ds-button', `ds-button-${variant}`, className)}
      color={variant === 'danger' ? 'error' : 'primary'}
      variant={
        variant === 'primary' || variant === 'danger'
          ? 'contained'
          : variant === 'quiet'
            ? 'text'
            : 'outlined'
      }
      type={type}
      {...props}
    />
  );
}

export function PageHeader({
  actions,
  description,
  eyebrow,
  title,
}: {
  actions?: ReactNode;
  description?: ReactNode;
  eyebrow?: string;
  title: string;
}) {
  return (
    <header className="ds-page-header">
      <div>
        {eyebrow ? <p className="ds-eyebrow">{eyebrow}</p> : null}
        <Typography component="h1" variant="h4">
          {title}
        </Typography>
        {description ? (
          <p className="ds-page-description">{description}</p>
        ) : null}
      </div>
      {actions ? <div className="ds-page-actions">{actions}</div> : null}
    </header>
  );
}

export function Field({
  children,
  className,
  error,
  help,
  htmlFor,
  label,
  required = false,
}: {
  children: ReactElement<{
    'aria-describedby'?: string;
    'aria-invalid'?: boolean;
  }>;
  className?: string;
  error?: string;
  help?: string;
  htmlFor: string;
  label: string;
  required?: boolean;
}) {
  const generatedId = useId();
  const helpId = help ? `${generatedId}-help` : undefined;
  const errorId = error ? `${generatedId}-error` : undefined;

  return (
    <div
      className={classes('ds-field', error && 'ds-field-invalid', className)}
    >
      <label htmlFor={htmlFor}>
        {label}
        {required ? <span aria-hidden="true"> *</span> : null}
      </label>
      {cloneElement(children, {
        ...(helpId || errorId
          ? { 'aria-describedby': classes(helpId, errorId) }
          : {}),
        ...(error ? { 'aria-invalid': true } : {}),
      })}
      {help ? (
        <small className="ds-field-help" id={helpId}>
          {help}
        </small>
      ) : null}
      {error ? (
        <small className="ds-field-error" id={errorId} role="alert">
          {error}
        </small>
      ) : null}
    </div>
  );
}

export function StatusBadge({
  children,
  tone = 'neutral',
}: {
  children: ReactNode;
  tone?: StatusTone;
}) {
  return (
    <Chip
      component="span"
      className={`ds-status ds-status-${tone}`}
      label={children}
    />
  );
}

export function StatePanel({
  action,
  description,
  icon,
  title,
  tone = 'neutral',
}: {
  action?: ReactNode;
  description: ReactNode;
  icon?: ReactNode;
  title: string;
  tone?: 'neutral' | 'error' | 'loading';
}) {
  return (
    <Alert
      component="section"
      className={`ds-state ds-state-${tone}`}
      icon={false}
      severity={tone === 'error' ? 'error' : 'info'}
      role={tone === 'error' ? 'alert' : 'status'}
    >
      {icon ? <span className="ds-state-icon">{icon}</span> : null}
      <h2>{title}</h2>
      <p>{description}</p>
      {action ? <div className="ds-state-action">{action}</div> : null}
    </Alert>
  );
}

export interface TabItem {
  id: string;
  label: ReactNode;
  panel: ReactNode;
}

export function Tabs({
  activeTab,
  ariaLabel,
  items,
  onChange,
}: {
  activeTab: string;
  ariaLabel: string;
  items: readonly TabItem[];
  onChange: (tabId: string) => void;
}) {
  const baseId = useId();
  const tabRefs = useRef<(HTMLButtonElement | null)[]>([]);

  function selectAt(index: number): void {
    const normalized = (index + items.length) % items.length;
    const item = items[normalized];
    if (!item) return;
    onChange(item.id);
    tabRefs.current[normalized]?.focus();
  }

  return (
    <div className="ds-tabs">
      <div aria-label={ariaLabel} className="ds-tab-list" role="tablist">
        {items.map((item, index) => (
          <MaterialButton
            aria-controls={`${baseId}-${item.id}-panel`}
            aria-selected={item.id === activeTab}
            className="ds-tab"
            id={`${baseId}-${item.id}-tab`}
            key={item.id}
            ref={(element) => {
              tabRefs.current[index] = element;
            }}
            role="tab"
            tabIndex={item.id === activeTab ? 0 : -1}
            type="button"
            onClick={() => {
              onChange(item.id);
            }}
            onKeyDown={(event) => {
              if (event.key === 'ArrowRight') selectAt(index + 1);
              else if (event.key === 'ArrowLeft') selectAt(index - 1);
              else if (event.key === 'Home') selectAt(0);
              else if (event.key === 'End') selectAt(items.length - 1);
              else return;
              event.preventDefault();
            }}
          >
            {item.label}
          </MaterialButton>
        ))}
      </div>
      {items.map((item) => (
        <div
          aria-labelledby={`${baseId}-${item.id}-tab`}
          className="ds-tab-panel"
          hidden={item.id !== activeTab}
          id={`${baseId}-${item.id}-panel`}
          key={item.id}
          role="tabpanel"
          tabIndex={0}
        >
          {item.panel}
        </div>
      ))}
    </div>
  );
}

export function PreviewSection({
  children,
  title,
  ...props
}: HTMLAttributes<HTMLElement> & { children: ReactNode; title: string }) {
  return (
    <section className="ds-preview-section" {...props}>
      <h2>{title}</h2>
      {children}
    </section>
  );
}
