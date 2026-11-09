import {
  doctorSchema,
  serviceSchema,
  type Doctor,
  type Specialization,
} from '@clinic/contracts';
import {
  bookingReady,
  EffectiveBookingTermsResolver,
  type EffectiveBookingCandidate,
} from '@clinic/scheduling';
import type { z } from 'zod';
import type { nativeClinicProfileSchema } from '../clinic/clinic-settings.service.js';
import {
  effectiveCatalogEdges,
  type NativeDoctor,
  type NativeService,
  type NativeException,
} from './catalog-records.js';

export class CatalogView {
  constructor(
    readonly clinic: z.infer<typeof nativeClinicProfileSchema>,
    readonly doctors: Map<string, NativeDoctor>,
    readonly services: Map<string, NativeService>,
    readonly exceptions: NativeException[],
    readonly specializations: Specialization[],
    private readonly now: Date,
  ) {}
  private specialization(doctor: NativeDoctor) {
    return (
      doctor.specializationCustom ??
      this.specializations.find((row) => row.id === doctor.specializationId)
        ?.name ??
      doctor.specialization
    );
  }
  candidate(
    doctorId: string,
    serviceId?: string,
  ): EffectiveBookingCandidate | null {
    const doctor = this.doctors.get(doctorId);
    if (doctor?.deletedAt !== null) return null;
    const edge =
      serviceId === undefined
        ? undefined
        : effectiveCatalogEdges(this.doctors, this.services).find(
            (row) => row.doctorId === doctorId && row.serviceId === serviceId,
          );
    const service =
      edge === undefined ? undefined : this.services.get(edge.serviceId);
    const terms = new EffectiveBookingTermsResolver().resolve({
      clinicCurrency: this.clinic.currency,
      doctorDefaultDurationMinutes: doctor.defaultSlotDurationMinutes,
      doctorDefaultFeeMinor: doctor.consultationFeeMinor,
      ...(edge === undefined || service === undefined
        ? {}
        : { assignment: { ...edge, service } }),
    });
    return {
      bookingMode: doctor.bookingMode,
      doctorId,
      doctorName: doctor.name,
      terms,
      service:
        service === undefined
          ? null
          : { id: service.id, name: service.name, isActive: service.isActive },
      isBookable:
        doctor.isActive &&
        (serviceId === undefined || service?.isActive === true),
      bookingHorizonDays:
        doctor.bookingHorizonDays ?? this.clinic.defaultBookingHorizonDays,
      leadTimeMinutes:
        doctor.leadTimeMinutes ?? this.clinic.defaultLeadTimeMinutes,
      timezone: this.clinic.timezone,
      weeklySchedules:
        doctor.scheduleMode === 'INHERIT_CLINIC'
          ? this.clinic.openingHours.map((range) => ({
              ...range,
              isActive: true,
            }))
          : doctor.weeklySchedules,
      breaks: doctor.breaks,
      exceptions: this.exceptions.filter((row) => row.doctorId === doctor.id),
    };
  }
  private ready(doctor: NativeDoctor, service: NativeService) {
    const candidate = this.candidate(doctor.id, service.id);
    return (
      candidate !== null &&
      bookingReady(
        { ...candidate, durationMinutes: candidate.terms.durationMinutes },
        this.now,
      )
    );
  }
  doctor(id: string) {
    const doctor = this.doctors.get(id);
    if (!doctor) throw new Error('CATALOG_DOCTOR_MISSING');
    const edges = effectiveCatalogEdges(this.doctors, this.services).filter(
      (row) => row.doctorId === id,
    );
    const active = edges.filter(
      (edge) => this.services.get(edge.serviceId)?.isActive,
    );
    const issue = (
      code: Doctor['setupIssues'][number]['code'],
      label: string,
    ) => ({ bookingReady: false, setupIssues: [{ code, label }] });
    let readiness: Pick<Doctor, 'bookingReady' | 'setupIssues'>;
    if (!doctor.isActive)
      readiness = issue('DOCTOR_INACTIVE', 'Doctor is inactive');
    else if (active.length === 0)
      readiness = issue('NO_ACTIVE_SERVICE', 'Assign an active service');
    else if (
      doctor.scheduleMode === 'INHERIT_CLINIC' &&
      !this.clinic.openingHours.length
    )
      readiness = issue('CLINIC_HOURS_MISSING', 'Set clinic working hours');
    else if (
      doctor.scheduleMode === 'CUSTOM' &&
      !doctor.weeklySchedules.some((row) => row.isActive)
    )
      readiness = issue('CUSTOM_HOURS_MISSING', 'Set custom working hours');
    else if (
      active.some((edge) => {
        const service = this.services.get(edge.serviceId);
        return service !== undefined && this.ready(doctor, service);
      })
    )
      readiness = { bookingReady: true, setupIssues: [] };
    else
      readiness = issue(
        'NO_BOOKABLE_SLOT',
        'Current hours cannot fit the assigned service and booking rules',
      );
    return doctorSchema.parse({
      ...doctor,
      ...readiness,
      currency: this.clinic.currency,
      specialization: this.specialization(doctor),
      weeklyScheduleCount: doctor.weeklySchedules.filter((row) => row.isActive)
        .length,
      services: edges
        .map((edge) => ({
          ...edge,
          id: edge.serviceId,
          name: this.services.get(edge.serviceId)?.name,
        }))
        .sort(
          (a, b) =>
            (a.name ?? '').localeCompare(b.name ?? '') ||
            a.id.localeCompare(b.id),
        ),
    });
  }
  service(id: string) {
    const service = this.services.get(id);
    if (!service) throw new Error('CATALOG_SERVICE_MISSING');
    const edges = effectiveCatalogEdges(this.doctors, this.services).filter(
      (row) => row.serviceId === id,
    );
    return serviceSchema.parse({
      ...service,
      currency: this.clinic.currency,
      bookingReady: edges.some((edge) => {
        const doctor = this.doctors.get(edge.doctorId);
        return doctor !== undefined && this.ready(doctor, service);
      }),
      doctors: edges
        .map((edge) => {
          const doctor = this.doctors.get(edge.doctorId);
          if (!doctor) throw new Error('CATALOG_DOCTOR_MISSING');
          return {
            ...edge,
            id: doctor.id,
            name: doctor.name,
            specialization: this.specialization(doctor),
            isActive: doctor.isActive,
          };
        })
        .sort(
          (a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id),
        ),
    });
  }
}
