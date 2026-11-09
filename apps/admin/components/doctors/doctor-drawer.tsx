'use client';

import { MaterialButton } from '../ui/material-controls';
import { useCallback, useEffect, useRef, useState } from 'react';
import { X } from 'lucide-react';
import type { Doctor, Service } from '@clinic/contracts';
import { ModalSurface } from '../ui/modal-surface';
import { DoctorAdvancedPanel } from './doctor-advanced-panel';
import { DoctorLeavePanel } from './doctor-leave-panel';
import { DoctorOverviewPanel } from './doctor-overview-panel';
import { DoctorPanelErrorBoundary } from './doctor-panel-error-boundary';
import { DoctorSchedulePanel } from './doctor-schedule-panel';
import { DoctorServicesPanel } from './doctor-services-panel';
import type { DoctorAccess, DoctorTab } from './doctor-types';
import { ConfirmDialog } from './doctor-ui';

const doctorTabs: readonly [DoctorTab, string][] = [
  ['overview', 'Overview'],
  ['working-hours', 'Working hours'],
  ['services', 'Services'],
  ['date-exceptions', 'Date exceptions'],
  ['advanced', 'Advanced'],
];

export function DoctorDrawer({
  access,
  canManage,
  canReadServices = true,
  canReadSchedule = true,
  canManageSchedule = canManage,
  clinicTimezone,
  doctor,
  initialTab,
  onClose,
  onDirtyChange,
  onSaved,
  onOpenServices,
  onUnauthorized,
  services,
}: {
  access: DoctorAccess;
  canManage: boolean;
  canReadServices?: boolean;
  canReadSchedule?: boolean;
  canManageSchedule?: boolean;
  clinicTimezone: string;
  doctor: Doctor;
  initialTab: DoctorTab;
  onClose: () => void;
  onDirtyChange: (dirty: boolean) => void;
  onSaved: (message?: string) => void;
  onOpenServices: () => void;
  onUnauthorized: () => void;
  services: Service[];
}) {
  const [tab, setTab] = useState<DoctorTab>(initialTab);
  const [dirtySections, setDirtySections] = useState<Record<string, boolean>>(
    {},
  );
  const [pendingChange, setPendingChange] = useState<
    'close' | DoctorTab | null
  >(null);
  const tabRefs = useRef<(HTMLButtonElement | null)[]>([]);
  const dirty = Object.values(dirtySections).some(Boolean);
  const reportDirty = useCallback(function reportDirtySection(
    target: string,
    value: boolean,
  ): void {
    setDirtySections((current) =>
      current[target] === value ? current : { ...current, [target]: value },
    );
  }, []);
  const reportOverview = useCallback(
    function reportOverviewDirty(value: boolean): void {
      reportDirty('overview', value);
    },
    [reportDirty],
  );
  const reportSchedule = useCallback(
    function reportScheduleDirty(value: boolean): void {
      reportDirty('schedule', value);
    },
    [reportDirty],
  );
  const reportLeave = useCallback(
    function reportLeaveDirty(value: boolean): void {
      reportDirty('leave', value);
    },
    [reportDirty],
  );
  const reportAdvanced = useCallback(
    function reportAdvancedDirty(value: boolean): void {
      reportDirty('advanced', value);
    },
    [reportDirty],
  );
  function requestClose(): void {
    if (dirty) {
      setPendingChange('close');
      return;
    }
    onClose();
  }
  function requestTab(nextTab: DoctorTab): boolean {
    if (nextTab === tab) return false;
    if (dirty) {
      setPendingChange(nextTab);
      return false;
    }
    setTab(nextTab);
    return true;
  }
  useEffect(() => {
    onDirtyChange(dirty);
    return function resetDirtyState(): void {
      onDirtyChange(false);
    };
  }, [dirty, onDirtyChange]);
  useEffect(() => {
    if (!dirty) return;
    function preventUnload(event: BeforeUnloadEvent): void {
      event.preventDefault();
    }
    window.addEventListener('beforeunload', preventUnload);
    return function removeBeforeUnloadListener(): void {
      window.removeEventListener('beforeunload', preventUnload);
    };
  }, [dirty]);

  return (
    <ModalSurface
      ariaLabelledBy={`doctor-drawer-${doctor.id}`}
      className="desktop-drawer desktop-drawer-wide doctor-drawer-v2"
      onClose={requestClose}
    >
      <header className="desktop-drawer-header doctor-drawer-header-v2">
        <div>
          <p className="section-kicker">Doctor</p>
          <h2 id={`doctor-drawer-${doctor.id}`}>{doctor.name}</h2>
          <p>
            {doctor.specialization ?? 'General practice'} ·{' '}
            {doctor.isActive ? 'Active' : 'Inactive'}
          </p>
        </div>
        <MaterialButton
          aria-label="Close doctor"
          className="icon-button"
          type="button"
          onClick={requestClose}
        >
          <X size={19} />
        </MaterialButton>
      </header>
      <div
        className="doctor-tabs-v2"
        role="tablist"
        aria-label="Doctor settings"
      >
        {doctorTabs.map(([value, label], index) => (
          <MaterialButton
            aria-controls={`doctor-panel-${doctor.id}-${value}`}
            aria-selected={tab === value}
            className={tab === value ? 'active' : ''}
            id={`doctor-tab-${doctor.id}-${value}`}
            key={value}
            ref={(element) => {
              tabRefs.current[index] = element;
            }}
            role="tab"
            tabIndex={tab === value ? 0 : -1}
            type="button"
            onClick={() => {
              requestTab(value);
            }}
            onKeyDown={(event) => {
              let targetIndex: number | null = null;
              if (event.key === 'ArrowRight') targetIndex = index + 1;
              else if (event.key === 'ArrowLeft') targetIndex = index - 1;
              else if (event.key === 'Home') targetIndex = 0;
              else if (event.key === 'End') {
                targetIndex = doctorTabs.length - 1;
              }
              if (targetIndex === null) return;
              event.preventDefault();
              const normalized =
                (targetIndex + doctorTabs.length) % doctorTabs.length;
              const next = doctorTabs[normalized];
              if (next !== undefined && requestTab(next[0])) {
                tabRefs.current[normalized]?.focus();
              }
            }}
          >
            {label}
          </MaterialButton>
        ))}
      </div>
      <div
        aria-labelledby={`doctor-tab-${doctor.id}-${tab}`}
        className="desktop-drawer-body doctor-drawer-body-v2"
        id={`doctor-panel-${doctor.id}-${tab}`}
        role="tabpanel"
        tabIndex={0}
      >
        {tab === 'overview' ? (
          <DoctorOverviewPanel
            canReadServices={canReadServices}
            access={access}
            canManage={canManage}
            doctor={doctor}
            onDirtyChange={reportOverview}
            onOpenServices={onOpenServices}
            onSaved={onSaved}
            onUnauthorized={onUnauthorized}
            services={services}
          />
        ) : (tab === 'working-hours' || tab === 'date-exceptions') &&
          !canReadSchedule ? (
          <p role="status">
            Your staff permissions do not include reading doctor schedules.
          </p>
        ) : tab === 'working-hours' ? (
          <DoctorPanelErrorBoundary onClose={requestClose}>
            <DoctorSchedulePanel
              access={access}
              canManage={canManageSchedule}
              doctor={doctor}
              onDirtyChange={reportSchedule}
              onSaved={onSaved}
              onUnauthorized={onUnauthorized}
            />
          </DoctorPanelErrorBoundary>
        ) : tab === 'services' && !canReadServices ? (
          <p role="status">Your access does not include the service catalog.</p>
        ) : tab === 'services' ? (
          <DoctorServicesPanel
            doctor={doctor}
            onOpenServices={onOpenServices}
            services={services}
          />
        ) : tab === 'date-exceptions' ? (
          <DoctorPanelErrorBoundary onClose={requestClose}>
            <DoctorLeavePanel
              access={access}
              canManage={canManageSchedule}
              clinicTimezone={clinicTimezone}
              doctor={doctor}
              onDirtyChange={reportLeave}
              onUnauthorized={onUnauthorized}
            />
          </DoctorPanelErrorBoundary>
        ) : (
          <DoctorAdvancedPanel
            access={access}
            canManage={canManage}
            doctor={doctor}
            onDirtyChange={reportAdvanced}
            onSaved={onSaved}
            onUnauthorized={onUnauthorized}
          />
        )}
      </div>

      {pendingChange !== null && (
        <ConfirmDialog
          confirmLabel="Discard changes"
          description="You have unsaved doctor changes. Discard them and continue?"
          pending={false}
          title="Discard unsaved changes?"
          onCancel={() => {
            setPendingChange(null);
          }}
          onConfirm={() => {
            const next = pendingChange;
            setPendingChange(null);
            setDirtySections({});
            if (next === 'close') onClose();
            else setTab(next);
          }}
        />
      )}
    </ModalSurface>
  );
}
