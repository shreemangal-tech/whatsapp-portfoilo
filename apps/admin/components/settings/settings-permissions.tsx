'use client';

import {
  MaterialButton,
  MaterialInput,
  MaterialSelect,
} from '../ui/material-controls';
import { LoaderCircle, RotateCcw, Save, ShieldCheck } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';

import {
  staffPermissionSetSchema,
  type GrantableClinicPermission,
  type StaffPermissionSet,
  type TeamMember,
} from '@clinic/contracts';

import { apiRequest, errorMessage } from '../../lib/api-client';
import { SettingsCard, SettingsNotice } from './settings-ui';

const permissionOptions = [
  {
    key: 'CLINIC_READ',
    label: 'View clinic setup',
    text: 'Read basic clinic configuration used by operational screens.',
  },
  {
    key: 'CLINIC_UPDATE',
    label: 'Edit clinic settings',
    text: 'Change clinic profile and operational settings.',
  },
  {
    key: 'TEAM_MANAGE',
    label: 'Manage staff accounts',
    text: 'Add, deactivate, reactivate and reset staff accounts. Permission grants remain Owner-only.',
  },
  {
    key: 'WHATSAPP_MANAGE',
    label: 'Manage WhatsApp connection',
    text: 'View and change the clinic WhatsApp connection and onboarding state.',
  },
  {
    key: 'DOCTOR_READ',
    label: 'View all doctors',
    text: 'Read clinic-wide doctor profiles.',
  },
  {
    key: 'DOCTOR_WRITE',
    label: 'Manage all doctors',
    text: 'Create or edit clinic-wide doctor profiles.',
  },
  {
    key: 'SERVICE_READ',
    label: 'View services',
    text: 'Read the clinic service catalogue.',
  },
  {
    key: 'SERVICE_WRITE',
    label: 'Manage services',
    text: 'Create and edit clinic services and doctor assignments.',
  },
  {
    key: 'SCHEDULE_READ',
    label: 'View all schedules',
    text: 'Read schedules across the clinic.',
  },
  {
    key: 'SCHEDULE_WRITE',
    label: 'Manage all schedules',
    text: 'Change schedules across the clinic.',
  },
  {
    key: 'APPOINTMENT_READ',
    label: 'View all appointments',
    text: 'Read appointments for every doctor in the clinic.',
  },
  {
    key: 'APPOINTMENT_WRITE',
    label: 'Manage all appointments',
    text: 'Create, edit, cancel and operate clinic-wide appointments.',
  },
  {
    key: 'TOKEN_QUEUE_READ',
    label: 'View all token queues',
    text: 'Read token-queue sessions across the clinic.',
  },
  {
    key: 'TOKEN_QUEUE_WRITE',
    label: 'Manage all token queues',
    text: 'Operate token queues across the clinic.',
  },
  {
    key: 'PATIENT_READ',
    label: 'View patients',
    text: 'Read patient operational records.',
  },
  {
    key: 'PATIENT_WRITE',
    label: 'Manage patients',
    text: 'Create and update patient operational records.',
  },
  {
    key: 'CONVERSATION_READ',
    label: 'View inbox conversations',
    text: 'Read clinic WhatsApp conversations.',
  },
  {
    key: 'CONVERSATION_WRITE',
    label: 'Manage inbox conversations',
    text: 'Take over, assign and send approved clinic messages.',
  },
  {
    key: 'DASHBOARD_READ',
    label: 'View dashboard and reports',
    text: 'See clinic-wide operational dashboard information.',
  },
  {
    key: 'AUDIT_READ',
    label: 'View audit history',
    text: 'Read clinic audit events and access history.',
  },
] as const satisfies readonly {
  key: GrantableClinicPermission;
  label: string;
  text: string;
}[];

type PermissionState =
  | { status: 'idle' }
  | { status: 'loading' }
  | { message: string; status: 'error' }
  | {
      desired: Set<GrantableClinicPermission>;
      saved: StaffPermissionSet;
      status: 'ready';
    };

export function SettingsPermissions({
  access,
  team,
}: {
  access: { clinicId: string; token: string };
  team: TeamMember[];
}) {
  const staff = useMemo(
    () => team.filter(({ role }) => role !== 'OWNER'),
    [team],
  );
  const [membershipId, setMembershipId] = useState('');
  const [state, setState] = useState<PermissionState>({ status: 'idle' });
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState('');

  useEffect(() => {
    if (staff.length === 0) {
      setMembershipId('');
      setState({ status: 'idle' });
      return;
    }
    if (!staff.some(({ id }) => id === membershipId)) {
      setMembershipId(staff[0]?.id ?? '');
    }
  }, [membershipId, staff]);

  useEffect(() => {
    if (membershipId === '') return;
    const controller = new AbortController();
    setState({ status: 'loading' });
    setSaveError('');
    void apiRequest(
      `/team/${membershipId}/permissions`,
      staffPermissionSetSchema,
      { ...access, signal: controller.signal },
    )
      .then((permissions) => {
        if (controller.signal.aborted) return;
        setState({
          desired: new Set(permissions.effectivePermissions),
          saved: permissions,
          status: 'ready',
        });
      })
      .catch((reason: unknown) => {
        if (controller.signal.aborted) return;
        setState({ message: errorMessage(reason), status: 'error' });
      });
    return () => {
      controller.abort();
    };
  }, [access.clinicId, access.token, membershipId]);

  const selectedMember = staff.find(({ id }) => id === membershipId);

  function toggle(permission: GrantableClinicPermission): void {
    if (state.status !== 'ready') return;
    const desired = new Set(state.desired);
    if (desired.has(permission)) desired.delete(permission);
    else desired.add(permission);
    setState({ ...state, desired });
    setSaveError('');
  }

  async function save(): Promise<void> {
    if (state.status !== 'ready') return;
    setSaving(true);
    setSaveError('');
    try {
      const permissions = permissionOptions.flatMap(({ key }) =>
        state.desired.has(key) ? [key] : [],
      );
      const saved = await apiRequest(
        `/team/${state.saved.membershipId}/permissions`,
        staffPermissionSetSchema,
        {
          ...access,
          body: { permissions },
          method: 'PUT',
        },
      );
      setState({
        desired: new Set(saved.effectivePermissions),
        saved,
        status: 'ready',
      });
    } catch (reason: unknown) {
      setSaveError(errorMessage(reason));
    } finally {
      setSaving(false);
    }
  }

  if (staff.length === 0) return null;

  return (
    <div className="settings-v2-section">
      <SettingsCard
        description="The role identifies the person. These controls decide what clinic-wide actions that account can perform. Only the Clinic Owner can change this list."
        title="Custom permissions"
      >
        <label>
          <span>Team member</span>
          <MaterialSelect
            value={membershipId}
            onChange={(event) => {
              setMembershipId(event.target.value);
            }}
          >
            {staff.map((member) => (
              <option key={member.id} value={member.id}>
                {member.name} ·{' '}
                {member.role === 'DOCTOR' ? 'Doctor' : 'Receptionist'}
              </option>
            ))}
          </MaterialSelect>
        </label>

        {selectedMember?.role === 'DOCTOR' && (
          <SettingsNotice title="Doctor own-scope stays protected" tone="info">
            <p>
              The linked Doctor workspace still resolves the Doctor ID on the
              server. The permissions below only add or remove clinic-wide
              access; a browser cannot switch a Doctor to another Doctor
              profile.
            </p>
          </SettingsNotice>
        )}

        {state.status === 'loading' && (
          <div className="collection-state" role="status">
            <LoaderCircle aria-hidden="true" className="spin" size={20} />
            <p>Loading effective permissions…</p>
          </div>
        )}

        {state.status === 'error' && (
          <SettingsNotice
            title="Permissions could not be loaded"
            tone="attention"
          >
            <p>{state.message}</p>
          </SettingsNotice>
        )}

        {state.status === 'ready' && (
          <>
            <div>
              {permissionOptions.map(({ key, label, text }) => (
                <label
                  key={key}
                  style={{
                    alignItems: 'flex-start',
                    display: 'flex',
                    gap: '0.75rem',
                    padding: '0.7rem 0',
                  }}
                >
                  <MaterialInput
                    checked={state.desired.has(key)}
                    disabled={saving}
                    onChange={() => {
                      toggle(key);
                    }}
                    type="checkbox"
                  />
                  <span>
                    <strong>{label}</strong>
                    <small style={{ display: 'block' }}>{text}</small>
                  </span>
                </label>
              ))}
            </div>

            {saveError !== '' && (
              <SettingsNotice
                title="Permissions were not saved"
                tone="attention"
              >
                <p>{saveError}</p>
              </SettingsNotice>
            )}

            <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.75rem' }}>
              <MaterialButton
                variant="outlined"
                color="secondary"
                className="secondary-button"
                disabled={saving}
                onClick={() => {
                  setState({
                    ...state,
                    desired: new Set(state.saved.defaultPermissions),
                  });
                  setSaveError('');
                }}
                type="button"
              >
                <RotateCcw aria-hidden="true" size={16} /> Use role defaults
              </MaterialButton>
              <MaterialButton
                variant="contained"
                color="primary"
                className="primary-action-button"
                disabled={saving}
                onClick={() => void save()}
                type="button"
              >
                {saving ? (
                  <LoaderCircle aria-hidden="true" className="spin" size={16} />
                ) : (
                  <Save aria-hidden="true" size={16} />
                )}
                {saving ? 'Saving…' : 'Save permissions'}
              </MaterialButton>
            </div>

            <p className="muted-copy">
              <ShieldCheck aria-hidden="true" size={15} /> Overrides are stored
              per clinic membership and are enforced by the API on every
              protected request.
            </p>
          </>
        )}
      </SettingsCard>
    </div>
  );
}
