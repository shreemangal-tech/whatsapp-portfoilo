import { Injectable } from '@nestjs/common';
import { DateTime } from 'luxon';

import {
  availabilityQuerySchema,
  availabilityResponseSchema,
  earliestAvailabilityQuerySchema,
  earliestAvailabilityResponseSchema,
  type AvailabilityQuery,
  type AvailabilityResponse,
  type AvailabilitySlot,
  type EarliestAvailabilityQuery,
  type EarliestAvailabilityResponse,
} from '@clinic/contracts';

import {
  EffectiveBookingPolicyService,
  type EffectiveBookingCandidate,
  type EffectiveClinicBookingSettings,
} from '../booking-rules/effective-booking-policy.service.js';
import { DatabaseService } from '../database/database.service.js';
import {
  availabilityResourceNotFound,
  invalidAvailability,
} from './availability.errors.js';
import type { ExistingAppointment } from './slot-engine.js';

interface ScopedAppointment extends ExistingAppointment {
  doctorId: string;
  id: string;
}

export interface AvailableBookingDatesQuery {
  doctorId?: string;
  excludeAppointmentId?: string;
  limit: number;
  offset: number;
  serviceId: string;
}

export interface AvailableBookingDatesResult {
  dates: string[];
  hasMore: boolean;
  timezone: string;
}

@Injectable()
export class AvailabilityService {
  constructor(
    private readonly database: DatabaseService,
    private readonly bookingPolicy: EffectiveBookingPolicyService,
  ) {}

  async get(
    clinicId: string,
    rawQuery: AvailabilityQuery,
    options: { excludeAppointmentId?: string } = {},
  ): Promise<AvailabilityResponse> {
    const query = this.parse(availabilityQuerySchema.safeParse(rawQuery));
    const clinic = await this.loadClinic(clinicId);
    const doctor = await this.bookingPolicy.resolveDoctor(
      this.database.client,
      clinic,
      {
        doctorId: query.doctorId,
        ...(query.serviceId === undefined
          ? {}
          : { serviceId: query.serviceId }),
      },
    );
    if (doctor === null) throw availabilityResourceNotFound();
    const day = this.localDay(query.date, clinic.timezone);
    const appointments = day.isValid
      ? await this.loadAppointments(
          clinicId,
          [doctor.doctorId],
          day.startOf('day').toJSDate(),
          day.plus({ days: 1 }).startOf('day').toJSDate(),
        )
      : [];
    const slots = this.generateForDoctor(
      doctor,
      clinic,
      query.date,
      query.serviceId,
      new Date(),
      appointments.filter(
        (appointment) => appointment.id !== options.excludeAppointmentId,
      ),
    );
    return availabilityResponseSchema.parse({
      date: query.date,
      doctorId: doctor.doctorId,
      serviceId: query.serviceId ?? null,
      slots,
      timezone: clinic.timezone,
    });
  }

  async earliest(
    clinicId: string,
    rawQuery: EarliestAvailabilityQuery,
  ): Promise<EarliestAvailabilityResponse> {
    const query = this.parse(
      earliestAvailabilityQuerySchema.safeParse(rawQuery),
    );
    const clinic = await this.loadClinic(clinicId);
    const service = await this.database.client.service.findFirst({
      where: { clinicId, id: query.serviceId },
    });
    if (service === null) throw availabilityResourceNotFound();
    if (!service.isActive) {
      return earliestAvailabilityResponseSchema.parse({
        dateFrom: query.dateFrom,
        serviceId: query.serviceId,
        slots: [],
        timezone: clinic.timezone,
      });
    }

    const doctors = (
      await this.bookingPolicy.resolveDoctors(this.database.client, clinic, {
        ...(query.doctorId === undefined ? {} : { doctorId: query.doctorId }),
        serviceId: service.id,
      })
    ).filter((doctor) => doctor.isBookable);
    if (doctors.length === 0) {
      return earliestAvailabilityResponseSchema.parse({
        dateFrom: query.dateFrom,
        serviceId: query.serviceId,
        slots: [],
        timezone: clinic.timezone,
      });
    }

    const now = new Date();
    const today = DateTime.fromJSDate(now, { zone: clinic.timezone }).startOf(
      'day',
    );
    const requestedStart = this.localDay(query.dateFrom, clinic.timezone);
    const searchStart = requestedStart < today ? today : requestedStart;
    const maximumHorizon = Math.max(
      ...doctors.map((doctor) => doctor.bookingHorizonDays),
    );
    const searchEnd = today.plus({ days: maximumHorizon });
    const appointments =
      searchStart.isValid && searchStart <= searchEnd
        ? await this.loadAppointments(
            clinicId,
            doctors.map((doctor) => doctor.doctorId),
            searchStart.toJSDate(),
            searchEnd.plus({ days: 1 }).toJSDate(),
          )
        : [];
    const slots: AvailabilitySlot[] = [];
    for (
      let day = searchStart;
      day.isValid && day <= searchEnd && slots.length < 20;
      day = day.plus({ days: 1 })
    ) {
      const localDate = day.toFormat('yyyy-MM-dd');
      for (const doctor of doctors) {
        slots.push(
          ...this.generateForDoctor(
            doctor,
            clinic,
            localDate,
            service.id,
            now,
            appointments.filter(
              (appointment) => appointment.doctorId === doctor.doctorId,
            ),
          ),
        );
      }
      slots.sort((left, right) =>
        left.startAt === right.startAt
          ? left.doctorName.localeCompare(right.doctorName)
          : left.startAt.localeCompare(right.startAt),
      );
      if (slots.length > 20) slots.length = 20;
    }
    return earliestAvailabilityResponseSchema.parse({
      dateFrom: query.dateFrom,
      serviceId: service.id,
      slots,
      timezone: clinic.timezone,
    });
  }

  async availableDates(
    clinicId: string,
    query: AvailableBookingDatesQuery,
    now = new Date(),
  ): Promise<AvailableBookingDatesResult> {
    const clinic = await this.loadClinic(clinicId);
    const service = await this.database.client.service.findFirst({
      select: { id: true, isActive: true },
      where: { clinicId, id: query.serviceId },
    });
    if (service === null) throw availabilityResourceNotFound();
    if (!service.isActive) {
      return { dates: [], hasMore: false, timezone: clinic.timezone };
    }
    const candidates = (
      await this.bookingPolicy.resolveDoctors(this.database.client, clinic, {
        ...(query.doctorId === undefined ? {} : { doctorId: query.doctorId }),
        serviceId: query.serviceId,
      })
    ).filter((candidate) => candidate.isBookable);
    if (candidates.length === 0) {
      return { dates: [], hasMore: false, timezone: clinic.timezone };
    }
    const today = DateTime.fromJSDate(now, { zone: clinic.timezone }).startOf(
      'day',
    );
    const maximumHorizon = Math.max(
      ...candidates.map((candidate) => candidate.bookingHorizonDays),
    );
    const end = today.plus({ days: maximumHorizon + 1 });
    const appointments = await this.loadAppointments(
      clinicId,
      candidates.map((candidate) => candidate.doctorId),
      today.toJSDate(),
      end.toJSDate(),
    );
    const byDoctor = new Map<string, ScopedAppointment[]>();
    for (const appointment of appointments) {
      if (appointment.id === query.excludeAppointmentId) continue;
      const group = byDoctor.get(appointment.doctorId) ?? [];
      group.push(appointment);
      byDoctor.set(appointment.doctorId, group);
    }
    const wanted = query.offset + query.limit + 1;
    const available: string[] = [];
    for (
      let offset = 0;
      offset <= maximumHorizon && available.length < wanted;
      offset += 1
    ) {
      const localDate = today.plus({ days: offset }).toISODate();
      if (localDate === null) continue;
      const hasSlot = candidates.some(
        (candidate) =>
          offset <= candidate.bookingHorizonDays &&
          this.bookingPolicy.generate(
            candidate,
            localDate,
            now,
            byDoctor.get(candidate.doctorId) ?? [],
          ).length > 0,
      );
      if (hasSlot) available.push(localDate);
    }
    const page = available.slice(query.offset, query.offset + query.limit);
    return {
      dates: page,
      hasMore: available.length > query.offset + page.length,
      timezone: clinic.timezone,
    };
  }

  private generateForDoctor(
    doctor: EffectiveBookingCandidate,
    clinic: EffectiveClinicBookingSettings,
    localDate: string,
    serviceId: string | undefined,
    now: Date,
    appointments: readonly ExistingAppointment[],
  ): AvailabilitySlot[] {
    if (serviceId !== undefined && doctor.service?.id !== serviceId) return [];
    return this.bookingPolicy
      .generate(doctor, localDate, now, appointments)
      .map((slot) => ({
        doctorId: doctor.doctorId,
        doctorName: doctor.doctorName,
        durationMinutes: doctor.terms.durationMinutes,
        endAt: slot.endAt.toISOString(),
        endLocalTime: slot.endLocalTime,
        localDate: slot.localDate,
        startAt: slot.startAt.toISOString(),
        startLocalTime: slot.startLocalTime,
        timezone: clinic.timezone,
      }));
  }

  private async loadClinic(
    clinicId: string,
  ): Promise<EffectiveClinicBookingSettings> {
    const clinic = await this.bookingPolicy.loadClinic(
      this.database.client,
      clinicId,
    );
    if (clinic === null) throw availabilityResourceNotFound();
    return clinic;
  }

  private async loadAppointments(
    clinicId: string,
    doctorIds: readonly string[],
    startAt: Date,
    endAt: Date,
  ): Promise<ScopedAppointment[]> {
    return this.database.client.appointment.findMany({
      select: {
        doctorId: true,
        endAt: true,
        id: true,
        startAt: true,
        status: true,
      },
      where: {
        clinicId,
        doctorId: { in: [...doctorIds] },
        endAt: { gt: startAt },
        startAt: { lt: endAt },
        status: { in: ['HELD', 'CONFIRMED'] },
      },
    });
  }

  private localDay(value: string, timezone: string): DateTime {
    return DateTime.fromISO(value, { zone: timezone }).startOf('day');
  }

  private parse<T>(
    result:
      | { success: true; data: T }
      | {
          success: false;
          error: {
            issues: readonly {
              code: string;
              message: string;
              path: PropertyKey[];
            }[];
          };
        },
  ): T {
    if (result.success) return result.data;
    throw invalidAvailability(
      result.error.issues.map((issue) => ({
        code: issue.code,
        message: issue.message,
        path: issue.path.map(String),
      })),
    );
  }
}
