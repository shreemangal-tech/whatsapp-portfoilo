'use client';

import { useEffect, useId, useRef, useState } from 'react';
import {
  deletionRecordSchema,
  type DeletionRecord,
  type DeletionResource,
} from '@clinic/contracts';
import { apiRequest, errorMessage } from '../../lib/api-client';
import { MaterialButton, MaterialSelect } from '../ui/material-controls';
import { ModalSurface } from '../ui/modal-surface';
import {
  deletionPath,
  RecordDeletionDialog,
  type DeletionAccess,
} from './record-deletion-dialog';

const names: Record<DeletionResource, string> = {
  patients: 'Patients',
  doctors: 'Doctors',
  services: 'Services',
  staff: 'Staff access',
  clinics: 'Clinics',
  plans: 'Plans',
};
export function RecordDeletionPanel({
  access,
  resources,
  initialResource,
  onClose,
  onChanged,
}: {
  access: DeletionAccess;
  resources: readonly DeletionResource[];
  initialResource: DeletionResource;
  onClose: () => void;
  onChanged: () => void;
}) {
  const titleId = useId();
  const [resource, setResource] = useState(initialResource);
  const [archived, setArchived] = useState(true);
  const [records, setRecords] = useState<DeletionRecord[]>([]);
  const [clinics, setClinics] = useState<DeletionRecord[]>([]);
  const [clinicId, setClinicId] = useState(access.clinicId ?? '');
  const [loading, setLoading] = useState(true);
  const [hasMore, setHasMore] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [reload, setReload] = useState(0);
  const [action, setAction] = useState<{
    id: string;
    operation: 'archive' | 'restore' | 'permanent';
  } | null>(null);
  const scopedAccess: DeletionAccess = {
    token: access.token,
    ...(access.platform ? { platform: true } : {}),
    ...(clinicId ? { clinicId } : {}),
  };
  const requiresClinic = resource !== 'clinics' && resource !== 'plans';
  const listScope = `${resource}:${String(archived)}:${clinicId}:${String(reload)}`;
  const currentScope = useRef(listScope);
  currentScope.current = listScope;

  useEffect(() => {
    if (!access.platform) return;
    const controller = new AbortController();
    async function clinicPages(deleted: boolean): Promise<DeletionRecord[]> {
      const rows: DeletionRecord[] = [];
      let after = '';
      while (!controller.signal.aborted) {
        const page = await apiRequest(
          `/platform/record-deletion/clinics?archived=${String(deleted)}${after ? '&after=' + after : ''}`,
          deletionRecordSchema.array(),
          { token: access.token, signal: controller.signal },
        );
        rows.push(...page);
        const last = page.at(-1);
        if (page.length < 250 || !last) break;
        after = last.id;
      }
      return rows;
    }
    void Promise.all([clinicPages(false), clinicPages(true)])
      .then(([current, deleted]) => {
        if (!controller.signal.aborted) setClinics([...current, ...deleted]);
      })
      .catch((reason: unknown) => {
        if (!controller.signal.aborted) setError(errorMessage(reason));
      });
    return () => {
      controller.abort();
    };
  }, [access.platform, access.token, reload]);

  useEffect(() => {
    const controller = new AbortController();
    if (requiresClinic && clinicId === '') {
      setLoading(false);
      setRecords([]);
      return;
    }
    setLoading(true);
    setError('');
    const base = deletionPath(scopedAccess, resource);
    void apiRequest(
      `${base}${base.includes('?') ? '&' : '?'}archived=${String(archived)}`,
      deletionRecordSchema.array(),
      {
        token: access.token,
        ...(clinicId ? { clinicId } : {}),
        signal: controller.signal,
      },
    )
      .then((rows) => {
        setRecords(rows);
        setHasMore(rows.length === 250);
      })
      .catch((reason: unknown) => {
        if (!controller.signal.aborted) setError(errorMessage(reason));
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => {
      controller.abort();
    };
  }, [
    resource,
    archived,
    clinicId,
    access.token,
    access.platform,
    reload,
    requiresClinic,
  ]);

  async function loadMore(): Promise<void> {
    const last = records.at(-1);
    if (!last) return;
    const requestScope = listScope;
    setLoadingMore(true);
    setError('');
    const base = deletionPath(scopedAccess, resource);
    try {
      const rows = await apiRequest(
        `${base}${base.includes('?') ? '&' : '?'}archived=${String(archived)}&after=${last.id}`,
        deletionRecordSchema.array(),
        { token: access.token, ...(clinicId ? { clinicId } : {}) },
      );
      if (currentScope.current !== requestScope) return;
      setRecords((current) => [...current, ...rows]);
      setHasMore(rows.length === 250);
    } catch (reason: unknown) {
      setError(errorMessage(reason));
    } finally {
      setLoadingMore(false);
    }
  }
  function completed(): void {
    const operation = action?.operation;
    setAction(null);
    setNotice(
      operation === 'permanent'
        ? 'Record permanently deleted.'
        : operation === 'restore'
          ? 'Record restored.'
          : 'Record reversibly deleted.',
    );
    setReload((value) => value + 1);
    onChanged();
  }
  return (
    <ModalSurface
      ariaLabelledBy={titleId}
      className="desktop-drawer desktop-drawer-wide"
      onClose={onClose}
    >
      <header className="desktop-drawer-header">
        <div>
          <p className="section-kicker">Record management</p>
          <h2 id={titleId}>Delete and restore records</h2>
        </div>
        <MaterialButton type="button" variant="outlined" onClick={onClose}>
          Close
        </MaterialButton>
      </header>
      <div className="desktop-drawer-body record-deletion-panel">
        <p>
          Clinic deletion is reversible.{' '}
          {access.platform &&
            'Permanent deletion requires your current password and a related-record check.'}
        </p>
        <div className="record-deletion-filters">
          <label>
            Record type
            <MaterialSelect
              value={resource}
              onChange={(event) => {
                setResource(event.target.value as DeletionResource);
                setNotice('');
              }}
            >
              {resources.map((kind) => (
                <option value={kind} key={kind}>
                  {names[kind]}
                </option>
              ))}
            </MaterialSelect>
          </label>
          <label>
            Show
            <MaterialSelect
              value={String(archived)}
              onChange={(event) => {
                setArchived(event.target.value === 'true');
                setNotice('');
              }}
            >
              <option value="true">Deleted / inactive records</option>
              <option value="false">Current records</option>
            </MaterialSelect>
          </label>
          {access.platform && requiresClinic && (
            <label>
              Clinic
              <MaterialSelect
                value={clinicId}
                onChange={(event) => {
                  setClinicId(event.target.value);
                }}
              >
                <option value="">Choose a clinic</option>
                {clinics.map((clinic) => (
                  <option key={clinic.id} value={clinic.id}>
                    {clinic.name}
                    {clinic.archived ? ' (deleted)' : ''}
                  </option>
                ))}
              </MaterialSelect>
            </label>
          )}
        </div>
        {notice && <p role="status">{notice}</p>}
        {error && (
          <div role="alert">
            <p className="error-copy">{error}</p>
            <MaterialButton
              type="button"
              variant="outlined"
              onClick={() => {
                setReload((value) => value + 1);
              }}
            >
              Retry
            </MaterialButton>
          </div>
        )}
        {loading ? (
          <p role="status">Loading records…</p>
        ) : requiresClinic && clinicId === '' ? (
          <p>Choose a clinic to review its records.</p>
        ) : !error && records.length === 0 ? (
          <p>No {archived ? 'deleted' : 'current'} records found.</p>
        ) : (
          <ul className="record-deletion-list">
            {records.map((record) => (
              <li key={record.id}>
                <strong>{record.name}</strong>
                <div className="record-deletion-actions">
                  {record.archived ? (
                    <>
                      {resource !== 'plans' && (
                        <MaterialButton
                          type="button"
                          variant="outlined"
                          onClick={() => {
                            setAction({ id: record.id, operation: 'restore' });
                          }}
                        >
                          Restore
                        </MaterialButton>
                      )}
                      {access.platform && (
                        <MaterialButton
                          type="button"
                          color="error"
                          variant="outlined"
                          onClick={() => {
                            setAction({
                              id: record.id,
                              operation: 'permanent',
                            });
                          }}
                        >
                          Delete permanently
                        </MaterialButton>
                      )}
                    </>
                  ) : (
                    <MaterialButton
                      type="button"
                      color="error"
                      variant="outlined"
                      onClick={() => {
                        setAction({ id: record.id, operation: 'archive' });
                      }}
                    >
                      Delete
                    </MaterialButton>
                  )}
                </div>
              </li>
            ))}
          </ul>
        )}
        {hasMore && !loading && (
          <MaterialButton
            type="button"
            variant="outlined"
            disabled={loadingMore}
            onClick={() => void loadMore()}
          >
            {loadingMore ? 'Loading…' : 'Load more records'}
          </MaterialButton>
        )}
        {resource === 'staff' && (
          <p>
            Owner access is protected. Removing staff access retains their
            account in other clinics.
          </p>
        )}
        {resource === 'plans' && (
          <p>
            Assigned plans preserve subscription history. Archived versions can
            be permanently removed only when unassigned.
          </p>
        )}
      </div>
      {action && (
        <RecordDeletionDialog
          access={scopedAccess}
          resource={resource}
          id={action.id}
          operation={action.operation}
          onClose={() => {
            setAction(null);
          }}
          onComplete={completed}
        />
      )}
    </ModalSurface>
  );
}
