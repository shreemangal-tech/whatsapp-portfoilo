'use client';
import { DeletedRecordsButton } from './record-deletion/record-deletion-controls';

import {
  MaterialButton,
  MaterialCard,
  MaterialInput,
  MaterialSelect,
} from './ui/material-controls';
import { useEffect, useState } from 'react';
import {
  CheckCircle2,
  CircleAlert,
  Plus,
  Search,
  Stethoscope,
  X,
} from 'lucide-react';

import {
  doctorSchema,
  serviceSchema,
  type Doctor,
  type Service,
} from '@clinic/contracts';

import { ApiRequestError, apiRequest, errorMessage } from '../lib/api-client';
import { AddDoctorDrawer } from './doctors/add-doctor-drawer';
import { DoctorDrawer } from './doctors/doctor-drawer';
import {
  activeAssignedServiceCount,
  doctorReadiness,
} from './doctors/doctor-helpers';
import type { DoctorAccess, DoctorTab } from './doctors/doctor-types';

type DoctorState =
  | { status: 'loading' }
  | { status: 'error'; message: string }
  | { status: 'ready'; doctors: Doctor[]; services: Service[] };

type DoctorFilter = 'all' | 'active' | 'needs-setup' | 'inactive';

export function DoctorsWorkspace({
  access,
  canManage,
  canReadServices = true,
  canReadSchedule = true,
  canManageSchedule = canManage,
  canManageServices = canManage,
  clinicTimezone,
  onUnauthorized,
  onDirtyChange,
  onOpenClinicHours,
  onOpenServices,
}: {
  access: DoctorAccess;
  canManage: boolean;
  canReadServices?: boolean;
  canReadSchedule?: boolean;
  canManageSchedule?: boolean;
  canManageServices?: boolean;
  clinicTimezone: string;
  onUnauthorized: () => void;
  onDirtyChange?: (dirty: boolean) => void;
  onOpenClinicHours?: () => void;
  onOpenServices?: () => void;
}) {
  const [state, setState] = useState<DoctorState>({ status: 'loading' });
  const [reload, setReload] = useState(0);
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState<DoctorFilter>('all');
  const [selectedDoctorId, setSelectedDoctorId] = useState('');
  const [selectedInitialTab, setSelectedInitialTab] =
    useState<DoctorTab>('overview');
  const [createOpen, setCreateOpen] = useState(false);
  const [notice, setNotice] = useState('');

  useEffect(() => {
    const controller = new AbortController();
    setState((current) =>
      current.status === 'ready' ? current : { status: 'loading' },
    );
    const requestAccess = { ...access, signal: controller.signal };
    void Promise.all([
      apiRequest('/doctors', doctorSchema.array(), requestAccess),
      canReadServices
        ? apiRequest('/services', serviceSchema.array(), requestAccess)
        : Promise.resolve([] as Service[]),
    ])
      .then(([doctors, services]) => {
        setState({ doctors, services, status: 'ready' });
      })
      .catch((reason: unknown) => {
        if (controller.signal.aborted) return;
        if (reason instanceof ApiRequestError && reason.status === 401) {
          onUnauthorized();
          return;
        }
        setState({ message: errorMessage(reason), status: 'error' });
      });
    return () => {
      controller.abort();
    };
  }, [access.clinicId, access.token, canReadServices, onUnauthorized, reload]);

  if (state.status === 'loading') return <DoctorsLoading />;

  if (state.status === 'error') {
    return (
      <div className="workspace-content doctors-page-v2">
        <section className="collection-state error-collection">
          <CircleAlert size={28} />
          <h2>Doctors could not be loaded</h2>
          <p>{state.message}</p>
          <MaterialButton
            variant="outlined"
            color="secondary"
            className="secondary-button"
            type="button"
            onClick={() => {
              setReload((value) => value + 1);
            }}
          >
            Try again
          </MaterialButton>
        </section>
      </div>
    );
  }

  const normalizedQuery = query.trim().toLowerCase();
  const visibleDoctors = state.doctors.filter((doctor) => {
    const matchesQuery =
      normalizedQuery === '' ||
      doctor.name.toLowerCase().includes(normalizedQuery) ||
      (doctor.specialization ?? '').toLowerCase().includes(normalizedQuery);
    if (!matchesQuery) return false;
    const readiness = doctorReadiness(doctor, state.services);
    if (filter === 'active') return doctor.isActive;
    if (filter === 'inactive') return !doctor.isActive;
    if (filter === 'needs-setup') return doctor.isActive && !readiness.ready;
    return true;
  });

  const selectedDoctor = state.doctors.find(
    ({ id }) => id === selectedDoctorId,
  );

  function refresh(message?: string): void {
    if (message !== undefined) setNotice(message);
    setReload((value) => value + 1);
  }

  return (
    <div className="workspace-content doctors-page-v2">
      <section className="page-heading doctors-heading-v2">
        <div>
          <p className="section-kicker">Clinic setup</p>
          <h1>Doctors</h1>
          <p>
            Configure clinicians, bookable services, working hours, breaks, and
            date exceptions from one focused workspace.
          </p>
        </div>
        {canManage && (
          <div className="record-management-heading-actions">
            <DeletedRecordsButton
              access={access}
              resource="doctors"
              onChanged={() => {
                setReload((value) => value + 1);
              }}
            />
            <MaterialButton
              variant="contained"
              color="primary"
              className="primary-action-button"
              type="button"
              onClick={() => {
                setNotice('');
                setCreateOpen(true);
              }}
            >
              <Plus size={17} /> Add doctor
            </MaterialButton>
          </div>
        )}
      </section>

      <section className="doctors-toolbar-v2" aria-label="Doctor filters">
        <label className="doctor-toolbar-field-v2">
          <span>Search</span>
          <span className="doctor-search-v2 clinic-field-frame">
            <Search aria-hidden="true" size={18} />
            <MaterialInput
              placeholder="Doctor or specialization"
              value={query}
              onChange={(event) => {
                setQuery(event.target.value);
              }}
            />
            {query !== '' && (
              <MaterialButton
                aria-label="Clear doctor search"
                type="button"
                onClick={() => {
                  setQuery('');
                }}
              >
                <X size={16} />
              </MaterialButton>
            )}
          </span>
        </label>
        <label className="doctor-filter-v2">
          <span>Status</span>
          <MaterialSelect
            value={filter}
            onChange={(event) => {
              setFilter(event.target.value as DoctorFilter);
            }}
          >
            <option value="all">All doctors</option>
            <option value="active">Active</option>
            <option value="needs-setup">Needs setup</option>
            <option value="inactive">Inactive</option>
          </MaterialSelect>
        </label>
        <span className="doctor-result-count-v2">
          {visibleDoctors.length} of {state.doctors.length}
        </span>
      </section>

      {notice !== '' && (
        <div aria-live="polite" className="success-banner doctors-success-v2">
          {notice}
        </div>
      )}

      {state.doctors.length === 0 ? (
        <DoctorEmpty
          canManage={canManage}
          onAdd={() => {
            setCreateOpen(true);
          }}
        />
      ) : visibleDoctors.length === 0 ? (
        <section className="collection-state">
          <Search size={27} />
          <h2>No doctors match these filters</h2>
          <p>Try another name, specialization, or status.</p>
          <MaterialButton
            variant="outlined"
            color="secondary"
            className="secondary-button"
            type="button"
            onClick={() => {
              setQuery('');
              setFilter('all');
            }}
          >
            Clear filters
          </MaterialButton>
        </section>
      ) : (
        <section aria-label="Doctors" className="doctor-directory-grid-v2">
          {visibleDoctors.map((doctor) => (
            <DoctorCard
              canManage={canManage}
              doctor={doctor}
              key={doctor.id}
              services={state.services}
              onOpen={() => {
                setSelectedInitialTab('overview');
                setSelectedDoctorId(doctor.id);
              }}
            />
          ))}
        </section>
      )}

      {selectedDoctor !== undefined && (
        <DoctorDrawer
          canReadServices={canReadServices}
          canReadSchedule={canReadSchedule}
          canManageSchedule={canManageSchedule}
          key={`${selectedDoctor.id}-${selectedInitialTab}`}
          access={access}
          canManage={canManage}
          clinicTimezone={clinicTimezone}
          doctor={selectedDoctor}
          initialTab={selectedInitialTab}
          onClose={() => {
            setSelectedDoctorId('');
          }}
          onDirtyChange={onDirtyChange ?? ignoreDirtyChange}
          onOpenServices={onOpenServices ?? ignoreDirtyChange}
          onSaved={refresh}
          onUnauthorized={onUnauthorized}
          services={state.services}
        />
      )}

      {createOpen && (
        <AddDoctorDrawer
          access={access}
          canManageSchedule={canManageSchedule}
          canManageServices={canManageServices}
          services={state.services}
          onDirtyChange={onDirtyChange ?? ignoreDirtyChange}
          onOpenClinicHours={onOpenClinicHours ?? ignoreDirtyChange}
          onOpenServices={onOpenServices ?? ignoreDirtyChange}
          onClose={() => {
            setCreateOpen(false);
          }}
          onCreated={(doctor) => {
            setCreateOpen(false);
            if (doctor.bookingReady) {
              setSelectedDoctorId('');
              refresh(`${doctor.name} added and ready for bookings.`);
              return;
            }
            setSelectedInitialTab(
              doctor.scheduleMode === 'CUSTOM' ? 'working-hours' : 'overview',
            );
            setSelectedDoctorId(doctor.id);
            refresh(
              doctor.scheduleMode === 'CUSTOM'
                ? 'Doctor added. Set custom working hours to finish booking setup.'
                : (doctor.setupIssues[0]?.label ??
                    'Doctor added. Review booking setup.'),
            );
          }}
          onUnauthorized={onUnauthorized}
        />
      )}
    </div>
  );
}

function ignoreDirtyChange(value?: unknown): void {
  void value;
}

function DoctorCard({
  canManage,
  doctor,
  onOpen,
  services,
}: {
  canManage: boolean;
  doctor: Doctor;
  onOpen: () => void;
  services: Service[];
}) {
  const activeServices = activeAssignedServiceCount(doctor, services);
  const readiness = doctorReadiness(doctor, services);
  return (
    <MaterialCard className="doctor-card-v2">
      <header>
        <div className="doctor-card-title-v2">
          <div className="doctor-avatar-v2" aria-hidden="true">
            <Stethoscope size={19} />
          </div>
          <div>
            <h2>{doctor.name}</h2>
            <p>{doctor.specialization ?? 'General practice'}</p>
          </div>
        </div>
        <span className={doctor.isActive ? 'active-pill' : 'muted-pill'}>
          {doctor.isActive ? 'Active' : 'Inactive'}
        </span>
      </header>

      <dl className="doctor-facts-v2">
        <div>
          <dt>Services</dt>
          <dd>{activeServices}</dd>
        </div>
        <div>
          <dt>Working hours</dt>
          <dd>
            {doctor.scheduleMode === 'INHERIT_CLINIC'
              ? 'Uses clinic hours'
              : 'Custom hours'}
          </dd>
        </div>
      </dl>

      <div
        className={
          readiness.ready
            ? 'doctor-readiness-v2 ready'
            : 'doctor-readiness-v2 needs-setup'
        }
      >
        {readiness.ready ? (
          <CheckCircle2 aria-hidden="true" size={18} />
        ) : (
          <CircleAlert aria-hidden="true" size={18} />
        )}
        <div>
          <strong>{readiness.title}</strong>
          <span>{readiness.message}</span>
        </div>
      </div>

      <MaterialButton
        variant="outlined"
        color="secondary"
        className="secondary-button doctor-manage-button-v2"
        type="button"
        onClick={onOpen}
      >
        {canManage ? 'Manage doctor' : 'View doctor'}
      </MaterialButton>
    </MaterialCard>
  );
}

function DoctorsLoading() {
  return (
    <div className="workspace-content doctors-page-v2">
      <section className="page-heading">
        <div>
          <p className="section-kicker">Clinic setup</p>
          <h1>Doctors</h1>
          <p>Loading clinicians and booking configuration…</p>
        </div>
      </section>
      <div className="doctor-loading-grid-v2" aria-label="Loading doctors">
        {[1, 2, 3].map((value) => (
          <div className="doctor-loading-card-v2" key={value}>
            <div className="skeleton skeleton-line-long" />
            <div className="skeleton skeleton-line-short" />
            <div className="skeleton skeleton-line-long" />
          </div>
        ))}
      </div>
    </div>
  );
}

function DoctorEmpty({
  canManage,
  onAdd,
}: {
  canManage: boolean;
  onAdd: () => void;
}) {
  return (
    <section className="collection-state">
      <Stethoscope size={28} />
      <h2>No doctors yet</h2>
      <p>
        Add the first doctor before configuring patient booking availability.
      </p>
      {canManage && (
        <MaterialButton
          variant="contained"
          color="primary"
          className="primary-action-button"
          type="button"
          onClick={onAdd}
        >
          <Plus size={17} /> Add doctor
        </MaterialButton>
      )}
    </section>
  );
}
