'use client';

import { MaterialButton } from '../ui/material-controls';
import type { Doctor, Service } from '@clinic/contracts';

import { SectionHeading } from './doctor-ui';

export function DoctorServicesPanel({
  doctor,
  onOpenServices,
  services,
}: {
  doctor: Doctor;
  onOpenServices: () => void;
  services: Service[];
}) {
  const activeIds = new Set(
    services.filter(({ isActive }) => isActive).map(({ id }) => id),
  );
  const assigned = doctor.services.filter(({ id }) => activeIds.has(id));
  return (
    <section className="doctor-tab-section-v2">
      <SectionHeading
        title="Assigned services"
        text="Doctor assignments, prices, and duration overrides are managed from the canonical Service → Doctors editor."
      />
      {assigned.length === 0 ? (
        <div className="collection-state compact-state">
          <p>No active services are assigned.</p>
        </div>
      ) : (
        <ul className="simple-list">
          {assigned.map((service) => (
            <li key={service.id}>{service.name}</li>
          ))}
        </ul>
      )}
      <MaterialButton
        variant="contained"
        color="primary"
        className="primary-action-button"
        type="button"
        onClick={onOpenServices}
      >
        Manage in Services
      </MaterialButton>
    </section>
  );
}
