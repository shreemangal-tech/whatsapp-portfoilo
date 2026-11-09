'use client';
import { DeletedRecordsButton } from './record-deletion/record-deletion-controls';

import {
  MaterialButton,
  MaterialInput,
  MaterialSelect,
  MaterialTable,
  MaterialTableBody,
  MaterialTableCell,
  MaterialTableHead,
  MaterialTableRow,
} from './ui/material-controls';
import { useEffect, useMemo, useState } from 'react';
import {
  CircleAlert,
  Clock3,
  ChevronRight,
  LoaderCircle,
  Plus,
  RefreshCw,
  Search,
  Stethoscope,
} from 'lucide-react';

import {
  doctorSchema,
  serviceSchema,
  type Doctor,
  type Service,
} from '@clinic/contracts';

import { ApiRequestError, apiRequest, errorMessage } from '../lib/api-client';
import { formatClinicMoney } from '../lib/clinic-format';
import { AddServiceDrawer } from './services/add-service-drawer';
import { ServiceDrawer } from './services/service-drawer';
import {
  activeAssignedDoctorCount,
  bookingReadyAssignedDoctorCount,
  serviceReadiness,
  sortServices,
} from './services/service-runtime';

type ServiceCollection =
  | { status: 'loading' }
  | { status: 'error'; message: string }
  | { status: 'ready'; services: Service[]; doctors: Doctor[] };

type ServiceFilter = 'all' | 'ready' | 'needs-setup' | 'inactive';
interface SelectedService {
  service: Service;
  initialTab: 'details' | 'doctors';
}

export function ServicesWorkspace({
  access,
  canManage,
  canReadDoctors = true,
  clinicCurrency,
  onDirtyChange,
  onUnauthorized,
}: {
  access: { clinicId: string; token: string };
  canManage: boolean;
  canReadDoctors?: boolean;
  clinicCurrency: string;
  onDirtyChange?: (dirty: boolean) => void;
  onUnauthorized: () => void;
}) {
  const [collection, setCollection] = useState<ServiceCollection>({
    status: 'loading',
  });
  const [reload, setReload] = useState(0);
  const [search, setSearch] = useState('');
  const [filter, setFilter] = useState<ServiceFilter>('all');
  const [addOpen, setAddOpen] = useState(false);
  const [selected, setSelected] = useState<SelectedService | null>(null);
  const [surfaceDirty, setSurfaceDirty] = useState(false);

  useEffect(() => {
    onDirtyChange?.(surfaceDirty);
  }, [onDirtyChange, surfaceDirty]);

  useEffect(
    () => () => {
      onDirtyChange?.(false);
    },
    [onDirtyChange],
  );

  useEffect(() => {
    const controller = new AbortController();
    setCollection((current) =>
      current.status === 'ready' ? current : { status: 'loading' },
    );
    const requestAccess = { ...access, signal: controller.signal };
    void Promise.all([
      apiRequest('/services', serviceSchema.array(), requestAccess),
      canReadDoctors
        ? apiRequest('/doctors', doctorSchema.array(), requestAccess)
        : Promise.resolve([] as Doctor[]),
    ])
      .then(([services, doctors]) => {
        if (controller.signal.aborted) return;
        const sortedServices = sortServices(services);
        setCollection({ doctors, services: sortedServices, status: 'ready' });
        setSelected((current) => {
          if (current === null) return null;
          const refreshed = sortedServices.find(
            ({ id }) => id === current.service.id,
          );
          return refreshed === undefined
            ? null
            : { ...current, service: refreshed };
        });
      })
      .catch((reason: unknown) => {
        if (controller.signal.aborted) return;
        if (reason instanceof ApiRequestError && reason.status === 401) {
          onUnauthorized();
          return;
        }
        setCollection({ message: errorMessage(reason), status: 'error' });
      });
    return () => {
      controller.abort();
    };
  }, [access.clinicId, access.token, canReadDoctors, onUnauthorized, reload]);

  const services = collection.status === 'ready' ? collection.services : [];
  const doctors = collection.status === 'ready' ? collection.doctors : [];
  const visibleServices = useMemo(() => {
    const query = search.trim().toLowerCase();
    return services.filter((service) => {
      const readiness = serviceReadiness(service, doctors);
      const matchesSearch =
        query === '' ||
        service.name.toLowerCase().includes(query) ||
        (service.description?.toLowerCase().includes(query) ?? false);
      const matchesFilter =
        filter === 'all' ||
        (filter === 'ready' && readiness.label === 'Ready') ||
        (filter === 'needs-setup' && readiness.label === 'Needs setup') ||
        (filter === 'inactive' && readiness.label === 'Inactive');
      return matchesSearch && matchesFilter;
    });
  }, [doctors, filter, search, services]);

  const activeCount = services.filter(({ isActive }) => isActive).length;
  const needsSetupCount = services.filter(
    (service) => serviceReadiness(service, doctors).label === 'Needs setup',
  ).length;

  function updateService(updated: Service): void {
    setCollection((current) =>
      current.status !== 'ready'
        ? current
        : {
            ...current,
            services: sortServices(
              current.services.map((service) =>
                service.id === updated.id ? updated : service,
              ),
            ),
          },
    );
    setSelected((current) =>
      current?.service.id === updated.id
        ? { ...current, service: updated }
        : current,
    );
  }

  return (
    <div className="workspace-content services-page-v2">
      <section className="page-heading services-heading-v2">
        <div>
          <p className="section-kicker">Clinic setup</p>
          <h1>Services</h1>
          <p>
            Keep the clinic's bookable services, duration, fees and doctor
            assignments in one simple place.
          </p>
        </div>
        {canManage && (
          <div className="record-management-heading-actions">
            <DeletedRecordsButton
              access={access}
              resource="services"
              onChanged={() => {
                setReload((value) => value + 1);
              }}
            />
            <MaterialButton
              variant="contained"
              color="primary"
              className="primary-action-button"
              disabled={collection.status !== 'ready'}
              title={
                collection.status === 'ready'
                  ? undefined
                  : 'Wait for the clinic services to finish loading.'
              }
              onClick={() => {
                setAddOpen(true);
              }}
              type="button"
            >
              <Plus aria-hidden="true" size={17} /> Add service
            </MaterialButton>
          </div>
        )}
      </section>

      {collection.status === 'ready' && (
        <section aria-label="Service summary" className="services-summary-v2">
          <div>
            <strong>{activeCount}</strong>
            <span>Active services</span>
          </div>
          <div className={needsSetupCount > 0 ? 'attention' : ''}>
            <strong>{needsSetupCount}</strong>
            <span>Need booking setup</span>
          </div>
          <div>
            <strong>{services.length - activeCount}</strong>
            <span>Inactive</span>
          </div>
        </section>
      )}

      <section className="services-toolbar-v2">
        <label className="services-toolbar-field-v2">
          <span>Search</span>
          <span className="services-search-v2 clinic-field-frame">
            <Search aria-hidden="true" size={17} />
            <MaterialInput
              placeholder="Service name"
              type="search"
              value={search}
              onChange={(event) => {
                setSearch(event.target.value);
              }}
            />
          </span>
        </label>
        <label className="services-filter-v2">
          <span>Status</span>
          <MaterialSelect
            value={filter}
            onChange={(event) => {
              setFilter(event.target.value as ServiceFilter);
            }}
          >
            <option value="all">All services</option>
            <option value="ready">Ready</option>
            <option value="needs-setup">Needs setup</option>
            <option value="inactive">Inactive</option>
          </MaterialSelect>
        </label>
        {collection.status === 'ready' && (
          <span className="services-result-count-v2">
            {visibleServices.length} of {services.length}
          </span>
        )}
        <MaterialButton
          aria-label="Refresh services"
          className="quiet-button services-refresh-v2"
          disabled={surfaceDirty}
          title={
            surfaceDirty
              ? 'Save or discard service changes before refreshing.'
              : 'Refresh services'
          }
          onClick={() => {
            setReload((value) => value + 1);
          }}
          type="button"
        >
          <RefreshCw aria-hidden="true" size={17} />
        </MaterialButton>
      </section>

      {collection.status === 'loading' ? (
        <div className="services-loading-v2" aria-live="polite">
          <LoaderCircle aria-hidden="true" className="spin" size={23} />
          <span>Loading services…</span>
        </div>
      ) : collection.status === 'error' ? (
        <section className="collection-state error-collection">
          <CircleAlert aria-hidden="true" size={28} />
          <h2>Services could not be loaded</h2>
          <p>{collection.message}</p>
          <MaterialButton
            variant="outlined"
            color="secondary"
            className="secondary-button"
            onClick={() => {
              setReload((value) => value + 1);
            }}
            type="button"
          >
            Try again
          </MaterialButton>
        </section>
      ) : services.length === 0 ? (
        <section className="services-empty-v2">
          <Stethoscope aria-hidden="true" size={30} />
          <h2>No services yet</h2>
          <p>
            Add the first service patients can book, then assign at least one
            active doctor.
          </p>
          {canManage && (
            <MaterialButton
              variant="contained"
              color="primary"
              className="primary-action-button"
              onClick={() => {
                setAddOpen(true);
              }}
              type="button"
            >
              <Plus aria-hidden="true" size={16} /> Add first service
            </MaterialButton>
          )}
        </section>
      ) : visibleServices.length === 0 ? (
        <section className="services-empty-v2 compact">
          <Search aria-hidden="true" size={25} />
          <h2>No matching services</h2>
          <p>Change the search or status filter to see more services.</p>
          <MaterialButton
            variant="outlined"
            color="secondary"
            className="secondary-button"
            onClick={() => {
              setSearch('');
              setFilter('all');
            }}
            type="button"
          >
            Clear filters
          </MaterialButton>
        </section>
      ) : (
        <div className="services-table-wrap-v2">
          <MaterialTable className="services-table-v2 table-interactive">
            <MaterialTableHead>
              <MaterialTableRow>
                <MaterialTableCell component="th">Service</MaterialTableCell>
                <MaterialTableCell component="th">Duration</MaterialTableCell>
                <MaterialTableCell component="th">Fee</MaterialTableCell>
                <MaterialTableCell component="th">Doctors</MaterialTableCell>
                <MaterialTableCell component="th">Status</MaterialTableCell>
                <MaterialTableCell component="th">
                  <span className="sr-only">Open</span>
                </MaterialTableCell>
              </MaterialTableRow>
            </MaterialTableHead>
            <MaterialTableBody>
              {visibleServices.map((service) => {
                const readiness = serviceReadiness(service, doctors);
                const activeDoctors = activeAssignedDoctorCount(service);
                const bookingReadyDoctors = bookingReadyAssignedDoctorCount(
                  service,
                  doctors,
                );
                return (
                  <MaterialTableRow
                    key={service.id}
                    onClick={() => {
                      setSelected({ initialTab: 'details', service });
                    }}
                  >
                    <MaterialTableCell>
                      <span className="service-name-cell-v2">
                        <strong>{service.name}</strong>
                        <small>{service.description ?? 'No description'}</small>
                      </span>
                    </MaterialTableCell>
                    <MaterialTableCell>
                      <span className="service-duration-v2">
                        <Clock3 aria-hidden="true" size={15} />
                        {service.durationMinutes} min
                      </span>
                    </MaterialTableCell>
                    <MaterialTableCell>
                      {service.feeMinor === null
                        ? 'No fixed fee'
                        : formatClinicMoney(service.feeMinor, service.currency)}
                    </MaterialTableCell>
                    <MaterialTableCell>
                      <span
                        className={
                          activeDoctors === 0 ? 'service-doctors-zero-v2' : ''
                        }
                      >
                        {activeDoctors === 0
                          ? 'No active doctor'
                          : bookingReadyDoctors === 0
                            ? `${String(activeDoctors)} active · needs hours`
                            : `${String(activeDoctors)} active`}
                      </span>
                    </MaterialTableCell>
                    <MaterialTableCell>
                      <span
                        className={`service-readiness-badge-v2 ${readiness.label
                          .toLowerCase()
                          .replace(' ', '-')}`}
                      >
                        {readiness.label}
                      </span>
                    </MaterialTableCell>
                    <MaterialTableCell>
                      <MaterialButton
                        variant="outlined"
                        color="secondary"
                        size="small"
                        aria-label={`${canManage ? 'Manage' : 'View'} ${service.name}`}
                        className="secondary-button compact service-row-action-v2"
                        type="button"
                        onClick={() => {
                          setSelected({ initialTab: 'details', service });
                        }}
                      >
                        {canManage ? 'Manage' : 'View'}
                        <ChevronRight aria-hidden="true" size={14} />
                      </MaterialButton>
                    </MaterialTableCell>
                  </MaterialTableRow>
                );
              })}
            </MaterialTableBody>
          </MaterialTable>
        </div>
      )}

      {addOpen && (
        <AddServiceDrawer
          access={access}
          currency={clinicCurrency}
          onDirtyChange={setSurfaceDirty}
          onClose={() => {
            setSurfaceDirty(false);
            setAddOpen(false);
          }}
          onCreated={(created) => {
            setSurfaceDirty(false);
            setAddOpen(false);
            setCollection((current) =>
              current.status !== 'ready'
                ? current
                : {
                    ...current,
                    services: sortServices([created, ...current.services]),
                  },
            );
            setSelected({ initialTab: 'doctors', service: created });
          }}
          onUnauthorized={onUnauthorized}
        />
      )}

      {selected !== null && (
        <ServiceDrawer
          canReadDoctors={canReadDoctors}
          access={access}
          canManage={canManage}
          doctors={doctors}
          initialTab={selected.initialTab}
          onDirtyChange={setSurfaceDirty}
          onClose={() => {
            setSurfaceDirty(false);
            setSelected(null);
          }}
          onUnauthorized={onUnauthorized}
          onUpdated={updateService}
          service={selected.service}
        />
      )}
    </div>
  );
}
