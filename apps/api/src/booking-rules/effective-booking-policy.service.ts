import { Injectable } from '@nestjs/common';
import {
  generateBookingSlots,
  type EffectiveBookingCandidate,
} from '@clinic/scheduling';

import type { Prisma } from '@clinic/database';

import {
  type ExistingAppointment,
  type GeneratedSlot,
  type LocalException,
} from '../availability/slot-engine.js';
import type { DatabaseService } from '../database/database.service.js';
import { EffectiveBookingTermsResolver } from './effective-booking-terms.resolver.js';

const effectiveDoctorInclude = {
  breaks: true,
  exceptions: true,
  schedules: true,
  services: { include: { service: true } },
} as const satisfies Prisma.DoctorInclude;

type EffectiveDoctorRecord = Prisma.DoctorGetPayload<{
  include: typeof effectiveDoctorInclude;
}>;

type BookingClient = Prisma.TransactionClient | DatabaseService['client'];

export interface EffectiveClinicBookingSettings {
  currency: string;
  defaultBookingHorizonDays: number;
  defaultLeadTimeMinutes: number;
  id: string;
  openingHours: readonly {
    endLocalTime: string;
    startLocalTime: string;
    weekday: number;
  }[];
  timezone: string;
}

export type { EffectiveBookingCandidate } from '@clinic/scheduling';

@Injectable()
export class EffectiveBookingPolicyService {
  constructor(private readonly termsResolver: EffectiveBookingTermsResolver) {}

  async loadClinic(
    client: BookingClient,
    clinicId: string,
  ): Promise<EffectiveClinicBookingSettings | null> {
    const clinic = await client.clinic.findFirst({
      select: {
        currency: true,
        defaultBookingHorizonDays: true,
        defaultLeadTimeMinutes: true,
        id: true,
        openingHours: {
          select: { endLocalTime: true, startLocalTime: true, weekday: true },
        },
        timezone: true,
      },
      where: { id: clinicId, status: 'ACTIVE' },
    });
    return clinic === null
      ? null
      : {
          ...clinic,
          openingHours: clinic.openingHours.map((range) => ({
            endLocalTime: this.localTime(range.endLocalTime),
            startLocalTime: this.localTime(range.startLocalTime),
            weekday: range.weekday,
          })),
        };
  }

  async resolveDoctor(
    client: BookingClient,
    clinic: EffectiveClinicBookingSettings,
    input: { doctorId: string; serviceId?: string },
  ): Promise<EffectiveBookingCandidate | null> {
    const doctor = await client.doctor.findFirst({
      include: effectiveDoctorInclude,
      where: { clinicId: clinic.id, id: input.doctorId },
    });
    return doctor === null
      ? null
      : this.candidate(clinic, doctor, input.serviceId);
  }

  async resolveDoctors(
    client: BookingClient,
    clinic: EffectiveClinicBookingSettings,
    input: { doctorId?: string; serviceId?: string },
  ): Promise<EffectiveBookingCandidate[]> {
    const doctors = await client.doctor.findMany({
      include: effectiveDoctorInclude,
      orderBy: [{ name: 'asc' }, { id: 'asc' }],
      where: {
        clinicId: clinic.id,
        ...(input.doctorId === undefined ? {} : { id: input.doctorId }),
        ...(input.serviceId === undefined
          ? {}
          : { services: { some: { serviceId: input.serviceId } } }),
      },
    });
    return doctors.map((doctor) =>
      this.candidate(clinic, doctor, input.serviceId),
    );
  }

  async resolveServiceCandidates(
    client: BookingClient,
    clinic: EffectiveClinicBookingSettings,
  ): Promise<EffectiveBookingCandidate[]> {
    const doctors = await client.doctor.findMany({
      include: effectiveDoctorInclude,
      orderBy: [{ name: 'asc' }, { id: 'asc' }],
      where: { clinicId: clinic.id },
    });
    return doctors.flatMap((doctor) =>
      doctor.services.map((assignment) =>
        this.candidate(clinic, doctor, assignment.serviceId),
      ),
    );
  }

  async resolveServiceCandidatesForServiceIds(
    client: BookingClient,
    clinic: EffectiveClinicBookingSettings,
    serviceIds: readonly string[],
  ): Promise<EffectiveBookingCandidate[]> {
    if (serviceIds.length === 0) return [];
    const doctors = await client.doctor.findMany({
      include: {
        breaks: true,
        exceptions: true,
        schedules: true,
        services: {
          include: { service: true },
          where: { serviceId: { in: [...serviceIds] } },
        },
      },
      orderBy: [{ name: 'asc' }, { id: 'asc' }],
      where: {
        clinicId: clinic.id,
        services: { some: { serviceId: { in: [...serviceIds] } } },
      },
    });
    return doctors.flatMap((doctor) =>
      doctor.services.map((assignment) =>
        this.candidate(clinic, doctor, assignment.serviceId),
      ),
    );
  }

  generate(
    candidate: EffectiveBookingCandidate,
    localDate: string,
    now: Date,
    appointments: readonly ExistingAppointment[],
  ): GeneratedSlot[] {
    return generateBookingSlots(candidate, localDate, now, appointments);
  }

  private candidate(
    clinic: EffectiveClinicBookingSettings,
    doctor: EffectiveDoctorRecord,
    serviceId: string | undefined,
  ): EffectiveBookingCandidate {
    const assignment =
      serviceId === undefined
        ? undefined
        : doctor.services.find((item) => item.serviceId === serviceId);
    return {
      bookingMode: doctor.bookingMode,
      bookingHorizonDays:
        doctor.bookingHorizonDays ?? clinic.defaultBookingHorizonDays,
      breaks: doctor.breaks.map((scheduleBreak) => ({
        endLocalTime: this.localTime(scheduleBreak.endLocalTime),
        startLocalTime: this.localTime(scheduleBreak.startLocalTime),
        weekday: scheduleBreak.weekday,
      })),
      doctorId: doctor.id,
      doctorName: doctor.name,
      exceptions: doctor.exceptions.map((exception): LocalException => ({
        customEndLocalTime:
          exception.customEndLocalTime === null
            ? null
            : this.localTime(exception.customEndLocalTime),
        customStartLocalTime:
          exception.customStartLocalTime === null
            ? null
            : this.localTime(exception.customStartLocalTime),
        localDate: exception.localDate.toISOString().slice(0, 10),
        type: exception.type,
      })),
      isBookable:
        doctor.isActive &&
        (serviceId === undefined || assignment?.service.isActive === true),
      leadTimeMinutes: doctor.leadTimeMinutes ?? clinic.defaultLeadTimeMinutes,
      service:
        assignment === undefined
          ? null
          : {
              id: assignment.service.id,
              isActive: assignment.service.isActive,
              name: assignment.service.name,
            },
      terms: this.termsResolver.resolve({
        ...(assignment === undefined ? {} : { assignment }),
        clinicCurrency: clinic.currency,
        doctorDefaultDurationMinutes: doctor.defaultSlotDurationMinutes,
        doctorDefaultFeeMinor: doctor.consultationFeeMinor,
      }),
      timezone: clinic.timezone,
      weeklySchedules:
        doctor.scheduleMode === 'INHERIT_CLINIC'
          ? clinic.openingHours.map((range) => ({
              ...range,
              isActive: true,
            }))
          : doctor.schedules.map((schedule) => ({
              endLocalTime: this.localTime(schedule.endLocalTime),
              isActive: schedule.isActive,
              startLocalTime: this.localTime(schedule.startLocalTime),
              weekday: schedule.weekday,
            })),
    };
  }

  private localTime(value: Date): string {
    return value.toISOString().slice(11, 16);
  }
}
