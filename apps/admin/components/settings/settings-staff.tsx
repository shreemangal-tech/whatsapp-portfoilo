'use client';
import { DeletedRecordsButton } from '../record-deletion/record-deletion-controls';

import {
  MaterialButton,
  MaterialSelect,
  MaterialTable,
  MaterialTableBody,
  MaterialTableCell,
  MaterialTableHead,
  MaterialTableRow,
} from '../ui/material-controls';
import { useState } from 'react';
import {
  CheckCircle2,
  Clipboard,
  KeyRound,
  LoaderCircle,
  Plus,
  ShieldCheck,
  UserRound,
  X,
} from 'lucide-react';

import {
  resetStaffPasswordResponseSchema,
  teamMemberSchema,
  type Doctor,
  type TeamMember,
} from '@clinic/contracts';

import { apiRequest, errorMessage } from '../../lib/api-client';
import {
  clinicRoleLabel,
  clinicRoleUpdate,
  delegatedClinicRoleOptions,
  type DelegatedClinicRole,
} from '../../lib/clinic-role';
import { ModalSurface } from '../ui/modal-surface';
import { generateTemporaryPassword } from './settings-runtime';
import {
  SettingsCard,
  SettingsConfirmDialog,
  SettingsField,
  SettingsNotice,
  SettingsSectionHeader,
  SettingsSelect,
} from './settings-ui';

export function SettingsStaff({
  access,
  clinicSlug,
  doctors,
  onSaved,
  team,
}: {
  access: { clinicId: string; token: string };
  clinicSlug: string;
  doctors: Doctor[];
  onSaved: () => void;
  team: TeamMember[];
}) {
  const [addOpen, setAddOpen] = useState(false);
  const [pendingMemberId, setPendingMemberId] = useState('');
  const [actionError, setActionError] = useState('');
  const [confirmDeactivate, setConfirmDeactivate] = useState<TeamMember | null>(
    null,
  );
  const [resetMember, setResetMember] = useState<TeamMember | null>(null);
  const owners = team.filter(({ role }) => role === 'OWNER');
  const staff = team.filter(({ role }) => role !== 'OWNER');
  const activeCount = staff.filter(({ status }) => status === 'ACTIVE').length;
  const linkedDoctorIds = new Set(
    team.flatMap(({ doctorProfile }) =>
      doctorProfile === null ? [] : [doctorProfile.id],
    ),
  );
  const availableDoctors = doctors.filter(
    ({ id, isActive }) => isActive && !linkedDoctorIds.has(id),
  );

  async function updateMember(
    member: TeamMember,
    body: { role?: DelegatedClinicRole; status?: 'ACTIVE' | 'DISABLED' },
  ): Promise<boolean> {
    setPendingMemberId(member.id);
    setActionError('');
    try {
      await apiRequest(`/team/${member.id}`, teamMemberSchema, {
        ...access,
        body,
        method: 'PATCH',
      });
      onSaved();
      return true;
    } catch (reason: unknown) {
      setActionError(errorMessage(reason));
      return false;
    } finally {
      setPendingMemberId('');
    }
  }

  return (
    <div className="settings-v2-section">
      <SettingsSectionHeader
        action={
          <div className="record-management-heading-actions">
            <DeletedRecordsButton
              access={access}
              resource="staff"
              onChanged={onSaved}
            />
            <MaterialButton
              variant="contained"
              color="primary"
              className="primary-action-button"
              onClick={() => {
                setAddOpen(true);
              }}
              type="button"
            >
              <Plus aria-hidden="true" size={16} /> Add staff
            </MaterialButton>
          </div>
        }
        description="Give each person their own login and only the access they need."
        eyebrow="Access control"
        title="Staff access"
      />

      <div className="settings-v2-staff-summary">
        <span>
          <strong>{activeCount}</strong> active staff
        </span>
        <span>
          <strong>{owners.length}</strong> clinic{' '}
          {owners.length === 1 ? 'owner' : 'owners'}
        </span>
      </div>

      {owners.length > 0 && (
        <SettingsCard
          description="Ownership is protected and cannot be changed from the normal role selector."
          title="Clinic owner"
        >
          <div className="settings-v2-owner-list">
            {owners.map((owner) => (
              <div key={owner.id}>
                <span className="settings-v2-member-avatar">
                  <ShieldCheck aria-hidden="true" size={18} />
                </span>
                <span>
                  <strong>{owner.name}</strong>
                  <small>{owner.email}</small>
                </span>
                <b>{clinicRoleLabel(owner.role)}</b>
              </div>
            ))}
          </div>
        </SettingsCard>
      )}

      <SettingsCard
        description="Receptionists handle the front desk. Give senior staff additional authority through custom permissions without changing their role."
        title="Team members"
      >
        {staff.length === 0 ? (
          <div className="settings-v2-staff-empty">
            <UserRound aria-hidden="true" size={26} />
            <strong>No staff have been added yet</strong>
            <span>Add a receptionist or Doctor login when you are ready.</span>
            <MaterialButton
              variant="outlined"
              color="secondary"
              className="secondary-button"
              onClick={() => {
                setAddOpen(true);
              }}
              type="button"
            >
              Add first staff member
            </MaterialButton>
          </div>
        ) : (
          <div className="settings-v2-staff-table-wrap">
            <MaterialTable className="settings-v2-staff-table">
              <MaterialTableHead>
                <MaterialTableRow>
                  <MaterialTableCell component="th">Name</MaterialTableCell>
                  <MaterialTableCell component="th">Access</MaterialTableCell>
                  <MaterialTableCell component="th">Status</MaterialTableCell>
                  <MaterialTableCell component="th">
                    <span className="sr-only">Actions</span>
                  </MaterialTableCell>
                </MaterialTableRow>
              </MaterialTableHead>
              <MaterialTableBody>
                {staff.map((member) => {
                  const pending = pendingMemberId === member.id;
                  const identifier = member.loginId ?? member.email;
                  return (
                    <MaterialTableRow key={member.id}>
                      <MaterialTableCell>
                        <span className="settings-v2-member-name">
                          <span className="settings-v2-member-avatar">
                            {member.name.slice(0, 1).toUpperCase()}
                          </span>
                          <span>
                            <strong>{member.name}</strong>
                            <small>{identifier}</small>
                            {member.mustChangePassword && (
                              <small>
                                Temporary password — change required
                              </small>
                            )}
                          </span>
                        </span>
                      </MaterialTableCell>
                      <MaterialTableCell>
                        {member.role === 'DOCTOR' ? (
                          <span>
                            Doctor
                            {member.doctorProfile === null
                              ? ' · link unavailable'
                              : ` · ${member.doctorProfile.name}`}
                          </span>
                        ) : (
                          <MaterialSelect
                            aria-label={`${member.name} role`}
                            disabled={pending || member.status !== 'ACTIVE'}
                            value={member.role}
                            onChange={(event) =>
                              void updateMember(
                                member,
                                clinicRoleUpdate(
                                  event.target.value as DelegatedClinicRole,
                                ),
                              )
                            }
                          >
                            {delegatedClinicRoleOptions.map((option) => (
                              <option key={option.value} value={option.value}>
                                {option.label}
                              </option>
                            ))}
                          </MaterialSelect>
                        )}
                      </MaterialTableCell>
                      <MaterialTableCell>
                        <span
                          className={`settings-v2-member-status ${member.status.toLowerCase()}`}
                        >
                          {member.status === 'ACTIVE' ? 'Active' : 'Inactive'}
                        </span>
                      </MaterialTableCell>
                      <MaterialTableCell>
                        {pending ? (
                          <LoaderCircle
                            aria-label="Saving"
                            className="spin"
                            size={17}
                          />
                        ) : (
                          <span className="settings-v2-row-actions">
                            <MaterialButton
                              variant="outlined"
                              color="secondary"
                              size="small"
                              className="secondary-button compact"
                              onClick={() => {
                                setResetMember(member);
                              }}
                              type="button"
                            >
                              <KeyRound aria-hidden="true" size={15} /> Reset
                              password
                            </MaterialButton>
                            {member.status === 'ACTIVE' ? (
                              <MaterialButton
                                variant="outlined"
                                color="error"
                                size="small"
                                className="danger-outline-button compact"
                                onClick={() => {
                                  setConfirmDeactivate(member);
                                }}
                                type="button"
                              >
                                Deactivate
                              </MaterialButton>
                            ) : (
                              <MaterialButton
                                variant="outlined"
                                color="secondary"
                                size="small"
                                className="secondary-button compact"
                                onClick={() =>
                                  void updateMember(member, {
                                    status: 'ACTIVE',
                                  })
                                }
                                type="button"
                              >
                                Reactivate
                              </MaterialButton>
                            )}
                          </span>
                        )}
                      </MaterialTableCell>
                    </MaterialTableRow>
                  );
                })}
              </MaterialTableBody>
            </MaterialTable>
          </div>
        )}
      </SettingsCard>

      {actionError !== '' && (
        <SettingsNotice
          title="Staff access could not be updated"
          tone="attention"
        >
          <p>{actionError}</p>
        </SettingsNotice>
      )}

      {addOpen && (
        <AddStaffDrawer
          access={access}
          clinicSlug={clinicSlug}
          doctors={availableDoctors}
          onClose={() => {
            setAddOpen(false);
          }}
          onSaved={onSaved}
        />
      )}

      {confirmDeactivate !== null && (
        <SettingsConfirmDialog
          confirmLabel="Deactivate staff access"
          danger
          description={`${confirmDeactivate.name} will no longer be able to sign in to this clinic. Their past actions and records stay intact, and access can be reactivated later.`}
          onCancel={() => {
            setConfirmDeactivate(null);
          }}
          onConfirm={() => {
            const member = confirmDeactivate;
            void updateMember(member, { status: 'DISABLED' }).then((saved) => {
              if (saved) setConfirmDeactivate(null);
            });
          }}
          pending={pendingMemberId === confirmDeactivate.id}
          title={`Deactivate ${confirmDeactivate.name}?`}
        />
      )}

      {resetMember !== null && (
        <ResetStaffPasswordDrawer
          access={access}
          member={resetMember}
          onClose={() => {
            setResetMember(null);
          }}
          onSaved={onSaved}
        />
      )}
    </div>
  );
}

function ResetStaffPasswordDrawer({
  access,
  member,
  onClose,
  onSaved,
}: {
  access: { clinicId: string; token: string };
  member: TeamMember;
  onClose: () => void;
  onSaved: () => void;
}) {
  const [temporaryPassword, setTemporaryPassword] = useState(() =>
    generateTemporaryPassword(),
  );
  const [pending, setPending] = useState(false);
  const [completed, setCompleted] = useState(false);
  const [error, setError] = useState('');
  const [copyMessage, setCopyMessage] = useState('');
  const titleId = 'settings-reset-staff-password-title';

  async function copyPassword(): Promise<void> {
    setCopyMessage('');
    try {
      await navigator.clipboard.writeText(temporaryPassword);
      setCopyMessage('Password copied.');
    } catch {
      setCopyMessage('Copy failed. Select and copy the password manually.');
    }
  }

  async function resetPassword(): Promise<void> {
    setPending(true);
    setError('');
    try {
      await apiRequest(
        `/team/${member.id}/reset-password`,
        resetStaffPasswordResponseSchema,
        {
          ...access,
          body: { temporaryPassword },
          method: 'POST',
        },
      );
      setCompleted(true);
      onSaved();
    } catch (reason: unknown) {
      setError(errorMessage(reason));
    } finally {
      setPending(false);
    }
  }

  return (
    <ModalSurface
      ariaLabelledBy={titleId}
      className="settings-v2-drawer"
      onClose={pending ? () => undefined : onClose}
    >
      <header className="settings-v2-drawer-header">
        <div>
          <p className="section-kicker">Staff security</p>
          <h2 id={titleId}>
            {completed
              ? 'Temporary password ready'
              : `Reset ${member.name}'s password`}
          </h2>
          <p>
            {completed
              ? 'Share it securely. The staff member must replace it at sign-in.'
              : 'Every current session will be signed out immediately.'}
          </p>
        </div>
        <MaterialButton
          aria-label="Close"
          className="quiet-button"
          disabled={pending}
          onClick={onClose}
          type="button"
        >
          <X aria-hidden="true" size={19} />
        </MaterialButton>
      </header>
      <div className="settings-v2-drawer-body">
        <SettingsCard
          description={
            completed
              ? 'This password is not stored or shown again in the Owner workspace.'
              : 'Generate a strong one-time credential. The staff member creates a private password after signing in.'
          }
          title="Temporary password"
        >
          <div className="settings-v2-password-box">
            <code>{temporaryPassword}</code>
            <MaterialButton
              variant="outlined"
              color="secondary"
              className="secondary-button"
              onClick={() => void copyPassword()}
              type="button"
            >
              <Clipboard aria-hidden="true" size={15} /> Copy
            </MaterialButton>
            {!completed && (
              <MaterialButton
                className="plain-button"
                onClick={() => {
                  setTemporaryPassword(generateTemporaryPassword());
                  setCopyMessage('');
                }}
                type="button"
              >
                Generate another
              </MaterialButton>
            )}
          </div>
          {copyMessage !== '' && (
            <small className="settings-v2-copy-message" role="status">
              {copyMessage}
            </small>
          )}
        </SettingsCard>
        {error !== '' && (
          <SettingsNotice title="Password could not be reset" tone="attention">
            <p>{error}</p>
          </SettingsNotice>
        )}
      </div>
      <footer className="settings-v2-drawer-footer">
        {completed ? (
          <MaterialButton
            variant="contained"
            color="primary"
            className="primary-action-button"
            onClick={onClose}
            type="button"
          >
            Done
          </MaterialButton>
        ) : (
          <>
            <MaterialButton
              variant="outlined"
              color="secondary"
              className="secondary-button"
              disabled={pending}
              onClick={onClose}
              type="button"
            >
              Cancel
            </MaterialButton>
            <MaterialButton
              variant="contained"
              color="primary"
              className="primary-action-button"
              disabled={pending || temporaryPassword.length < 12}
              onClick={() => void resetPassword()}
              type="button"
            >
              {pending && (
                <LoaderCircle aria-hidden="true" className="spin" size={16} />
              )}
              {pending ? 'Resetting…' : 'Reset password'}
            </MaterialButton>
          </>
        )}
      </footer>
    </ModalSurface>
  );
}

function suggestedDoctorLogin(name: string, clinicSlug: string): string {
  const local = name
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/\bdr\.?\s*/g, '')
    .replace(/[^a-z0-9]+/g, '.')
    .replace(/^\.+|\.+$/g, '')
    .slice(0, 48);
  return `${local || 'doctor'}@${clinicSlug.toLowerCase()}`;
}

function AddStaffDrawer({
  access,
  clinicSlug,
  doctors,
  onClose,
  onSaved,
}: {
  access: { clinicId: string; token: string };
  clinicSlug: string;
  doctors: Doctor[];
  onClose: () => void;
  onSaved: () => void;
}) {
  const [form, setForm] = useState({
    doctorId: '',
    email: '',
    loginId: '',
    name: '',
    role: 'RECEPTIONIST' as DelegatedClinicRole | 'DOCTOR',
  });
  const [initialPassword, setInitialPassword] = useState(() =>
    generateTemporaryPassword(),
  );
  const [pending, setPending] = useState(false);
  const [error, setError] = useState('');
  const [copyMessage, setCopyMessage] = useState('');
  const [created, setCreated] = useState<{
    identifier: string;
    name: string;
    password: string | null;
    role: DelegatedClinicRole | 'DOCTOR' | 'ADMIN';
  } | null>(null);
  const valid =
    initialPassword.length >= 12 &&
    (form.role === 'DOCTOR'
      ? form.doctorId !== '' &&
        /^[a-z0-9][a-z0-9._-]*@[a-z0-9][a-z0-9-]*$/.test(
          form.loginId.trim().toLowerCase(),
        )
      : form.name.trim() !== '' && /^\S+@\S+\.\S+$/.test(form.email.trim()));
  const titleId = 'settings-add-staff-title';

  async function copyPassword(password: string): Promise<void> {
    setCopyMessage('');
    try {
      await navigator.clipboard.writeText(password);
      setCopyMessage('Password copied.');
    } catch {
      setCopyMessage('Copy failed. Select and copy the password manually.');
    }
  }

  async function createStaff(): Promise<void> {
    if (!valid) return;
    setPending(true);
    setError('');
    setCopyMessage('');
    const password = initialPassword;
    try {
      const result = await apiRequest('/team', teamMemberSchema, {
        ...access,
        body:
          form.role === 'DOCTOR'
            ? {
                doctorId: form.doctorId,
                initialPassword: password,
                loginId: form.loginId.trim().toLowerCase(),
                role: 'DOCTOR',
              }
            : {
                email: form.email.trim().toLowerCase(),
                initialPassword: password,
                name: form.name.trim(),
                role: form.role,
              },
        method: 'POST',
      });
      setCreated({
        identifier:
          result.loginId ?? result.email ?? form.email.trim().toLowerCase(),
        name: result.name,
        password: result.initialPasswordApplied === true ? password : null,
        role:
          result.role === 'ADMIN'
            ? 'ADMIN'
            : result.role === 'DOCTOR'
              ? 'DOCTOR'
              : 'RECEPTIONIST',
      });
      setForm({
        doctorId: '',
        email: '',
        loginId: '',
        name: '',
        role: 'RECEPTIONIST',
      });
      setInitialPassword('');
      onSaved();
    } catch (reason: unknown) {
      setError(errorMessage(reason));
    } finally {
      setPending(false);
    }
  }

  return (
    <ModalSurface
      ariaLabelledBy={titleId}
      className="settings-v2-drawer"
      onClose={pending ? () => undefined : onClose}
    >
      <header className="settings-v2-drawer-header">
        <div>
          <p className="section-kicker">Staff access</p>
          <h2 id={titleId}>
            {created === null ? 'Add staff member' : 'Staff member added'}
          </h2>
          <p>
            {created === null
              ? 'Create a separate clinic login and choose the right level of access.'
              : 'The clinic access is ready. Follow the sign-in instruction below.'}
          </p>
        </div>
        <MaterialButton
          aria-label="Close"
          className="quiet-button"
          disabled={pending}
          onClick={onClose}
          type="button"
        >
          <X aria-hidden="true" size={19} />
        </MaterialButton>
      </header>

      {created === null ? (
        <div className="settings-v2-drawer-body">
          <SettingsCard title="Staff details">
            <div className="settings-v2-grid">
              <SettingsSelect
                help={
                  form.role === 'RECEPTIONIST'
                    ? 'Best for front-desk staff. They handle appointments, Inbox and patients.'
                    : 'Links this login to exactly one active Doctor profile.'
                }
                label="Access"
                value={form.role}
                onChange={(role) => {
                  const nextRole = role as DelegatedClinicRole | 'DOCTOR';
                  const firstDoctor = doctors.at(0);
                  setForm((current) => ({
                    ...current,
                    doctorId:
                      nextRole === 'DOCTOR' ? (firstDoctor?.id ?? '') : '',
                    loginId:
                      nextRole === 'DOCTOR' && firstDoctor !== undefined
                        ? suggestedDoctorLogin(firstDoctor.name, clinicSlug)
                        : '',
                    role: nextRole,
                  }));
                }}
              >
                {delegatedClinicRoleOptions.map((option) => (
                  <option key={option.value} value={option.value}>
                    {option.label}
                  </option>
                ))}
                <option value="DOCTOR">Doctor</option>
              </SettingsSelect>
              {form.role === 'DOCTOR' ? (
                <>
                  <SettingsSelect
                    help={
                      doctors.length === 0
                        ? 'Create or reactivate an unlinked Doctor profile first.'
                        : 'The account is bound to this profile and cannot select another Doctor.'
                    }
                    label="Doctor profile"
                    value={form.doctorId}
                    onChange={(doctorId) => {
                      const doctor = doctors.find(({ id }) => id === doctorId);
                      setForm((current) => ({
                        ...current,
                        doctorId,
                        loginId:
                          doctor === undefined
                            ? ''
                            : suggestedDoctorLogin(doctor.name, clinicSlug),
                      }));
                    }}
                  >
                    {doctors.length === 0 ? (
                      <option value="">No unlinked profiles</option>
                    ) : (
                      doctors.map((doctor) => (
                        <option key={doctor.id} value={doctor.id}>
                          {doctor.name}
                        </option>
                      ))
                    )}
                  </SettingsSelect>
                  <SettingsField
                    required
                    autoComplete="username"
                    help="This is a sign-in identifier, not a deliverable email address."
                    label="Login ID"
                    maxLength={254}
                    value={form.loginId}
                    onChange={(loginId) => {
                      setForm((current) => ({ ...current, loginId }));
                    }}
                  />
                </>
              ) : (
                <>
                  <SettingsField
                    required
                    autoComplete="name"
                    label="Full name"
                    maxLength={120}
                    value={form.name}
                    onChange={(name) => {
                      setForm((current) => ({ ...current, name }));
                    }}
                  />
                  <SettingsField
                    required
                    autoComplete="email"
                    label="Email"
                    maxLength={254}
                    type="email"
                    value={form.email}
                    onChange={(email) => {
                      setForm((current) => ({ ...current, email }));
                    }}
                  />
                </>
              )}
            </div>
          </SettingsCard>

          <SettingsCard
            description={
              form.role === 'DOCTOR'
                ? 'The Doctor must replace this temporary password at first sign-in.'
                : 'Used only if this email does not already have a Clinic Reception account. Existing users keep their current password.'
            }
            title="Initial password for a new account"
          >
            <div className="settings-v2-password-box">
              <code>{initialPassword}</code>
              <MaterialButton
                variant="outlined"
                color="secondary"
                className="secondary-button"
                onClick={() => void copyPassword(initialPassword)}
                type="button"
              >
                <Clipboard aria-hidden="true" size={15} /> Copy
              </MaterialButton>
              <MaterialButton
                className="plain-button"
                onClick={() => {
                  setInitialPassword(generateTemporaryPassword());
                  setCopyMessage('');
                }}
                type="button"
              >
                Generate another
              </MaterialButton>
            </div>
            {copyMessage !== '' && (
              <small className="settings-v2-copy-message" role="status">
                {copyMessage}
              </small>
            )}
          </SettingsCard>

          {error !== '' && (
            <SettingsNotice
              title="Staff member could not be added"
              tone="attention"
            >
              <p>{error}</p>
            </SettingsNotice>
          )}
        </div>
      ) : (
        <div className="settings-v2-drawer-body">
          <div className="settings-v2-created-staff">
            <CheckCircle2 aria-hidden="true" size={32} />
            <h3>{created.name} can now access this clinic</h3>
            <p>
              {created.identifier} · {clinicRoleLabel(created.role)}
            </p>
          </div>
          {created.password === null ? (
            <SettingsNotice
              title="This person already has an account"
              tone="success"
            >
              <p>
                They should sign in with their existing Clinic Reception
                password. No password was changed when this clinic access was
                added.
              </p>
            </SettingsNotice>
          ) : (
            <SettingsCard
              description="Copy this once and share it securely. The staff member must replace it at first sign-in; it will not be shown here again."
              title="Initial password"
            >
              <div className="settings-v2-password-box final">
                <code>{created.password}</code>
                <MaterialButton
                  variant="outlined"
                  color="secondary"
                  className="secondary-button"
                  onClick={() => void copyPassword(created.password ?? '')}
                  type="button"
                >
                  <Clipboard aria-hidden="true" size={15} /> Copy password
                </MaterialButton>
              </div>
              {copyMessage !== '' && (
                <small className="settings-v2-copy-message" role="status">
                  {copyMessage}
                </small>
              )}
            </SettingsCard>
          )}
        </div>
      )}

      <footer className="settings-v2-drawer-footer">
        {created === null ? (
          <>
            <MaterialButton
              variant="outlined"
              color="secondary"
              className="secondary-button"
              disabled={pending}
              onClick={onClose}
              type="button"
            >
              Cancel
            </MaterialButton>
            <MaterialButton
              variant="contained"
              color="primary"
              className="primary-action-button"
              disabled={!valid || pending}
              onClick={() => void createStaff()}
              type="button"
            >
              {pending && (
                <LoaderCircle aria-hidden="true" className="spin" size={16} />
              )}
              {pending ? 'Adding…' : 'Add staff member'}
            </MaterialButton>
          </>
        ) : (
          <MaterialButton
            variant="contained"
            color="primary"
            className="primary-action-button"
            onClick={onClose}
            type="button"
          >
            Done
          </MaterialButton>
        )}
      </footer>
    </ModalSurface>
  );
}
