'use client';
import { useState } from 'react';
import type { DeletionResource } from '@clinic/contracts';
import { MaterialButton } from '../ui/material-controls';
import {
  RecordDeletionDialog,
  type DeletionAccess,
} from './record-deletion-dialog';
import { RecordDeletionPanel } from './record-deletion-panel';

export function DeleteRecordButton({
  access,
  resource,
  id,
  archived = false,
  disabled = false,
  onChanged,
}: {
  access: DeletionAccess;
  resource: DeletionResource;
  id: string;
  archived?: boolean;
  disabled?: boolean;
  onChanged: () => void;
}) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <MaterialButton
        type="button"
        color="error"
        variant="outlined"
        disabled={disabled}
        onClick={() => {
          setOpen(true);
        }}
      >
        {archived ? 'Restore record' : 'Delete record'}
      </MaterialButton>
      {open && (
        <RecordDeletionDialog
          access={access}
          resource={resource}
          id={id}
          operation={archived ? 'restore' : 'archive'}
          onClose={() => {
            setOpen(false);
          }}
          onComplete={() => {
            setOpen(false);
            onChanged();
          }}
        />
      )}
    </>
  );
}
export function DeletedRecordsButton({
  access,
  resource,
  resources = [resource],
  onChanged,
}: {
  access: DeletionAccess;
  resource: DeletionResource;
  resources?: readonly DeletionResource[];
  onChanged: () => void;
}) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <MaterialButton
        type="button"
        variant="outlined"
        onClick={() => {
          setOpen(true);
        }}
      >
        {resources.length > 1
          ? 'Delete and restore records'
          : 'Deleted records'}
      </MaterialButton>
      {open && (
        <RecordDeletionPanel
          access={access}
          resources={resources}
          initialResource={resource}
          onClose={() => {
            setOpen(false);
          }}
          onChanged={onChanged}
        />
      )}
    </>
  );
}
