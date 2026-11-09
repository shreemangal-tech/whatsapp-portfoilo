'use client';

import { useEffect, useId, useState } from 'react';
import {
  deletionPreviewSchema,
  deletionResultSchema,
  type DeletionPreview,
  type DeletionResource,
} from '@clinic/contracts';
import { apiRequest, errorMessage } from '../../lib/api-client';
import { MaterialButton, MaterialInput } from '../ui/material-controls';
import { ModalSurface } from '../ui/modal-surface';

export interface DeletionAccess {
  token: string;
  clinicId?: string;
  platform?: boolean;
}
export function deletionPath(
  access: DeletionAccess,
  resource: DeletionResource,
  suffix = '',
): string {
  const path = `${access.platform ? '/platform' : ''}/record-deletion/${resource}${suffix}`;
  return access.platform && access.clinicId
    ? `${path}?clinicId=${encodeURIComponent(access.clinicId)}`
    : path;
}

export function RecordDeletionDialog({
  access,
  resource,
  id,
  operation,
  onClose,
  onComplete,
}: {
  access: DeletionAccess;
  resource: DeletionResource;
  id: string;
  operation: 'archive' | 'restore' | 'permanent';
  onClose: () => void;
  onComplete: () => void;
}) {
  const titleId = useId();
  const [preview, setPreview] = useState<DeletionPreview | null>(null);
  const [error, setError] = useState('');
  const [pending, setPending] = useState(false);
  const [password, setPassword] = useState('');
  const [confirmation, setConfirmation] = useState('');
  const [retry, setRetry] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    setPreview(null);
    setError('');
    void apiRequest(
      deletionPath(access, resource, `/${id}/preview`),
      deletionPreviewSchema,
      {
        token: access.token,
        ...(access.clinicId ? { clinicId: access.clinicId } : {}),
        signal: controller.signal,
      },
    )
      .then(setPreview)
      .catch((reason: unknown) => {
        if (!controller.signal.aborted) setError(errorMessage(reason));
      });
    return () => {
      controller.abort();
    };
  }, [access.token, access.clinicId, access.platform, resource, id, retry]);

  const permanent = operation === 'permanent';
  const blocked =
    preview === null ||
    (permanent && !preview.permanentAllowed) ||
    (operation === 'archive' &&
      (resource === 'patients' || resource === 'clinics') &&
      ((preview.relatedRecords.activeAppointments ?? 0) > 0 ||
        (preview.relatedRecords.pendingMessages ?? 0) > 0));

  async function submit(): Promise<void> {
    if (blocked || pending) return;
    setPending(true);
    setError('');
    try {
      await apiRequest(
        deletionPath(access, resource, `/${id}/${operation}`),
        deletionResultSchema,
        {
          token: access.token,
          ...(access.clinicId ? { clinicId: access.clinicId } : {}),
          method: 'POST',
          ...(permanent ? { body: { password, confirmation } } : {}),
        },
      );
      setPassword('');
      setConfirmation('');
      onComplete();
    } catch (reason: unknown) {
      setError(errorMessage(reason));
    } finally {
      setPassword('');
      setPending(false);
    }
  }
  const title = permanent
    ? 'Permanently delete record'
    : operation === 'restore'
      ? 'Restore record'
      : 'Delete record';
  return (
    <ModalSurface
      ariaLabelledBy={titleId}
      className="confirm-dialog record-deletion-dialog"
      onClose={() => {
        if (!pending) onClose();
      }}
    >
      <h2 id={titleId}>{title}</h2>
      {preview === null && !error && (
        <p role="status">Checking related records…</p>
      )}
      {preview && (
        <>
          <p>
            <strong>{preview.name}</strong>
          </p>
          <p>
            {permanent
              ? resource === 'patients' || resource === 'clinics'
                ? 'This cannot be undone. Related appointments, conversations, messages and portal access are removed. Security audit trails and delivery identifiers remain.'
                : resource === 'staff'
                  ? 'This permanently removes access to this clinic. Their account and access to other clinics remain. Security audit trails remain.'
                  : 'This permanently removes the unused record. Security audit trails remain.'
              : operation === 'restore'
                ? resource === 'clinics'
                  ? 'The clinic returns to the directory as inactive. Review it before activating access.'
                  : 'The record returns to the clinic. Existing history is preserved.'
                : 'This is reversible. The record is removed from active use and can be restored. Existing history is preserved.'}
          </p>
          {Object.keys(preview.relatedRecords).length > 0 && (
            <dl className="record-deletion-counts">
              {Object.entries(preview.relatedRecords).map(([name, count]) => (
                <div key={name}>
                  <dt>{name.replace(/([A-Z])/g, ' $1').toLowerCase()}</dt>
                  <dd>{count}</dd>
                </div>
              ))}
            </dl>
          )}
          {permanent && preview.blockers.length > 0 && (
            <div role="alert">
              {preview.blockers.map((message) => (
                <p key={message}>{message}</p>
              ))}
            </div>
          )}
          {operation === 'archive' && blocked && (
            <p role="alert">
              Cancel or complete active appointments and finish pending messages
              before deleting this record.
            </p>
          )}
          {permanent && !blocked && (
            <>
              <label className="record-deletion-field">
                Your current password
                <MaterialInput
                  autoComplete="current-password"
                  disabled={pending}
                  maxLength={256}
                  type="password"
                  value={password}
                  onChange={(event) => {
                    setPassword(event.target.value);
                  }}
                />
              </label>
              <label className="record-deletion-field">
                Type DELETE PERMANENTLY
                <MaterialInput
                  autoComplete="off"
                  disabled={pending}
                  value={confirmation}
                  onChange={(event) => {
                    setConfirmation(event.target.value);
                  }}
                />
              </label>
            </>
          )}
        </>
      )}
      {error && (
        <p role="alert" className="error-copy">
          {error}
        </p>
      )}
      {error && preview === null && (
        <MaterialButton
          type="button"
          variant="outlined"
          onClick={() => {
            setRetry((value) => value + 1);
          }}
        >
          Retry check
        </MaterialButton>
      )}
      <div className="record-deletion-actions">
        <MaterialButton
          disabled={pending}
          type="button"
          variant="outlined"
          onClick={onClose}
        >
          Cancel
        </MaterialButton>
        <MaterialButton
          type="button"
          color={operation === 'restore' ? 'primary' : 'error'}
          variant="contained"
          disabled={
            blocked ||
            pending ||
            (permanent &&
              (password === '' || confirmation !== 'DELETE PERMANENTLY'))
          }
          onClick={() => {
            void submit();
          }}
        >
          {pending
            ? 'Working…'
            : permanent
              ? 'Delete permanently'
              : operation === 'restore'
                ? 'Restore'
                : 'Delete'}
        </MaterialButton>
      </div>
    </ModalSurface>
  );
}
