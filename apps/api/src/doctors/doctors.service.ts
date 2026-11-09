import { Injectable } from '@nestjs/common';

import {
  createDoctorSchema,
  doctorSchema,
  replaceDoctorServicesSchema,
  updateDoctorSchema,
  updateDoctorBookingModeSchema,
  type CreateDoctor,
  type Doctor,
  type ReplaceDoctorServices,
  type UpdateDoctor,
  type UpdateDoctorBookingMode,
} from '@clinic/contracts';
import type { Prisma } from '@clinic/database';

import { AuditService } from '../audit/audit.service.js';
import { currentRequestId } from '../common/request-context.js';
import { EffectiveBookingPolicyService } from '../booking-rules/effective-booking-policy.service.js';
import { EffectiveBookingReadinessService } from '../booking-rules/effective-booking-readiness.service.js';
import { DoctorServiceMutationService } from '../catalog/doctor-service-mutation.service.js';
import { parseCatalogInput } from '../catalog/validation.js';
import { DatabaseService } from '../database/database.service.js';
import { EntitlementService } from '../entitlements/entitlement.service.js';
import {
  doctorBookingModeChangeBlocked,
  invalidCatalogInput,
  resourceNotFound,
} from '../catalog/catalog.errors.js';

const doctorInclude = {
  _count: {
    select: { schedules: { where: { isActive: true } } },
  },
  services: {
    include: { service: true },
    orderBy: { service: { name: 'asc' } },
  },
  schedules: { select: { isActive: true } },
  specializationRecord: true,
} as const satisfies Prisma.DoctorInclude;

type DoctorRecord = Prisma.DoctorGetPayload<{ include: typeof doctorInclude }>;
type DoctorReadiness = Pick<Doctor, 'bookingReady' | 'setupIssues'>;

const unknownReadiness: DoctorReadiness = {
  bookingReady: false,
  setupIssues: [
    {
      code: 'NO_BOOKABLE_SLOT',
      label: 'Review availability and booking rules',
    },
  ],
};

function issue(
  code: Doctor['setupIssues'][number]['code'],
  label: string,
): DoctorReadiness {
  return { bookingReady: false, setupIssues: [{ code, label }] };
}

@Injectable()
export class DoctorsService {
  constructor(
    private readonly database: DatabaseService,
    private readonly audit: AuditService,
    private readonly doctorServices: DoctorServiceMutationService,
    private readonly bookingPolicy: EffectiveBookingPolicyService,
    private readonly bookingReadiness: EffectiveBookingReadinessService,
    private readonly entitlements: EntitlementService,
  ) {}

  async list(clinicId: string): Promise<Doctor[]> {
    const doctors = await this.database.client.doctor.findMany({
      include: doctorInclude,
      orderBy: [{ isActive: 'desc' }, { name: 'asc' }, { id: 'asc' }],
      where: { clinicId },
    });
    const readiness = await this.readinessByDoctor(
      this.database.client,
      clinicId,
      doctors,
    );
    return doctors.map((doctor) =>
      this.serialize(doctor, readiness.get(doctor.id) ?? unknownReadiness),
    );
  }

  async get(clinicId: string, doctorId: string): Promise<Doctor> {
    const doctor = await this.database.client.doctor.findFirst({
      include: doctorInclude,
      where: { clinicId, id: doctorId },
    });
    if (doctor === null) throw resourceNotFound('doctor');
    const readiness = await this.readinessByDoctor(
      this.database.client,
      clinicId,
      [doctor],
    );
    return this.serialize(doctor, readiness.get(doctor.id) ?? unknownReadiness);
  }

  async create(
    clinicId: string,
    actorUserId: string,
    rawInput: CreateDoctor,
  ): Promise<Doctor> {
    const input = parseCatalogInput(createDoctorSchema.safeParse(rawInput));
    return this.database.client.$transaction(async (transaction) => {
      await this.entitlements.assertDoctorCapacity(transaction, clinicId);
      const clinic = await transaction.clinic.findUniqueOrThrow({
        select: { currency: true },
        where: { id: clinicId },
      });
      await this.assertSpecialization(
        transaction,
        input.specializationId,
        input.specializationCustom,
      );
      const created = await transaction.doctor.create({
        data: this.createData(clinicId, clinic.currency, input),
      });
      await this.doctorServices.replaceForDoctor(
        transaction,
        clinicId,
        created.id,
        (input.serviceIds ?? []).map((serviceId) => ({ serviceId })),
      );
      const doctor = await transaction.doctor.findUniqueOrThrow({
        include: doctorInclude,
        where: { id: created.id },
      });
      const readiness = await this.readinessByDoctor(transaction, clinicId, [
        doctor,
      ]);
      const result = this.serialize(
        doctor,
        readiness.get(doctor.id) ?? unknownReadiness,
      );
      await this.recordAudit(
        transaction,
        'DOCTOR_CREATED',
        actorUserId,
        clinicId,
        doctor.id,
        {},
        result,
      );
      return result;
    });
  }

  async update(
    clinicId: string,
    doctorId: string,
    actorUserId: string,
    rawInput: UpdateDoctor,
    auditAction = 'DOCTOR_UPDATED',
  ): Promise<Doctor> {
    const input = parseCatalogInput(updateDoctorSchema.safeParse(rawInput));
    return this.database.client.$transaction(async (transaction) => {
      if (input.isActive === true) {
        await this.entitlements.lockClinic(transaction, clinicId);
        await transaction.$queryRaw`
          SELECT id FROM doctors
          WHERE clinic_id = ${clinicId}::uuid AND id = ${doctorId}::uuid
          FOR UPDATE
        `;
      }
      const before = await transaction.doctor.findFirst({
        include: doctorInclude,
        where: { clinicId, id: doctorId },
      });
      if (before === null) throw resourceNotFound('doctor');
      if (input.isActive === true && !before.isActive) {
        await this.entitlements.assertDoctorCapacity(transaction, clinicId);
      }
      await this.assertSpecialization(
        transaction,
        input.specializationId,
        input.specializationCustom,
      );
      await transaction.doctor.update({
        data: this.updateData(input),
        where: { id: before.id },
      });
      const updated = await transaction.doctor.findUniqueOrThrow({
        include: doctorInclude,
        where: { id: before.id },
      });
      const readiness = await this.readinessByDoctor(transaction, clinicId, [
        updated,
      ]);
      const beforeResult = this.serialize(before, unknownReadiness);
      const result = this.serialize(
        updated,
        readiness.get(updated.id) ?? unknownReadiness,
      );
      await this.recordAudit(
        transaction,
        auditAction,
        actorUserId,
        clinicId,
        doctorId,
        this.snapshot(beforeResult),
        result,
      );
      return result;
    });
  }

  deactivate(
    clinicId: string,
    doctorId: string,
    actorUserId: string,
  ): Promise<Doctor> {
    return this.update(
      clinicId,
      doctorId,
      actorUserId,
      { isActive: false },
      'DOCTOR_DEACTIVATED',
    );
  }

  async updateBookingMode(
    clinicId: string,
    doctorId: string,
    actorUserId: string,
    rawInput: UpdateDoctorBookingMode,
  ): Promise<Doctor> {
    const input = parseCatalogInput(
      updateDoctorBookingModeSchema.safeParse(rawInput),
    );
    return this.database.client.$transaction(async (transaction) => {
      await transaction.$queryRaw`
        SELECT "id" FROM "doctors"
        WHERE "clinic_id" = ${clinicId}::uuid AND "id" = ${doctorId}::uuid
        FOR UPDATE
      `;
      const before = await transaction.doctor.findFirst({
        include: doctorInclude,
        where: { clinicId, id: doctorId },
      });
      if (before === null) throw resourceNotFound('doctor');
      const beforeReadiness = await this.readinessByDoctor(
        transaction,
        clinicId,
        [before],
      );
      const beforeResult = this.serialize(
        before,
        beforeReadiness.get(before.id) ?? unknownReadiness,
      );
      if (before.bookingMode === input.bookingMode) return beforeResult;
      const futureActive = await transaction.appointment.count({
        where: {
          clinicId,
          doctorId,
          startAt: { gt: new Date() },
          status: { in: ['HELD', 'CONFIRMED'] },
        },
      });
      if (futureActive > 0) throw doctorBookingModeChangeBlocked();
      await transaction.doctor.update({
        data: { bookingMode: input.bookingMode },
        where: { id: doctorId },
      });
      const updated = await transaction.doctor.findUniqueOrThrow({
        include: doctorInclude,
        where: { id: doctorId },
      });
      const updatedReadiness = await this.readinessByDoctor(
        transaction,
        clinicId,
        [updated],
      );
      const result = this.serialize(
        updated,
        updatedReadiness.get(updated.id) ?? unknownReadiness,
      );
      await this.recordAudit(
        transaction,
        'DOCTOR_BOOKING_MODE_UPDATED',
        actorUserId,
        clinicId,
        doctorId,
        this.snapshot(beforeResult),
        result,
      );
      return result;
    });
  }

  async replaceServices(
    clinicId: string,
    doctorId: string,
    actorUserId: string,
    rawInput: ReplaceDoctorServices,
  ): Promise<Doctor> {
    const input = parseCatalogInput(
      replaceDoctorServicesSchema.safeParse(rawInput),
    );
    return this.database.client.$transaction(async (transaction) => {
      const before = await transaction.doctor.findFirst({
        include: doctorInclude,
        where: { clinicId, id: doctorId },
      });
      if (before === null) throw resourceNotFound('doctor');

      await this.doctorServices.replaceForDoctor(
        transaction,
        clinicId,
        doctorId,
        input.services,
      );
      const updated = await transaction.doctor.findUniqueOrThrow({
        include: doctorInclude,
        where: { id: doctorId },
      });
      const readiness = await this.readinessByDoctor(transaction, clinicId, [
        updated,
      ]);
      const beforeResult = this.serialize(before, unknownReadiness);
      const result = this.serialize(
        updated,
        readiness.get(updated.id) ?? unknownReadiness,
      );
      await this.recordAudit(
        transaction,
        'DOCTOR_SERVICES_UPDATED',
        actorUserId,
        clinicId,
        doctorId,
        this.snapshot(beforeResult),
        result,
      );
      return result;
    });
  }

  private serialize(doctor: DoctorRecord, readiness: DoctorReadiness): Doctor {
    return doctorSchema.parse({
      ...doctor,
      ...readiness,
      specialization:
        doctor.specializationCustom ??
        doctor.specializationRecord?.name ??
        doctor.specialization,
      createdAt: doctor.createdAt.toISOString(),
      services: doctor.services.map((assignment) => ({
        durationOverrideMinutes: assignment.durationOverrideMinutes,
        feeOverrideMinor: assignment.feeOverrideMinor,
        id: assignment.service.id,
        name: assignment.service.name,
      })),
      weeklyScheduleCount: doctor._count.schedules,
      updatedAt: doctor.updatedAt.toISOString(),
    });
  }

  private async readinessByDoctor(
    client: Prisma.TransactionClient | DatabaseService['client'],
    clinicId: string,
    doctors: readonly DoctorRecord[],
  ): Promise<Map<string, DoctorReadiness>> {
    const result = new Map<string, DoctorReadiness>();
    const clinic = await this.bookingPolicy.loadClinic(client, clinicId);
    if (clinic === null) return result;
    const now = new Date();
    const candidates = await this.bookingPolicy.resolveServiceCandidates(
      client,
      clinic,
    );
    for (const doctor of doctors) {
      if (!doctor.isActive) {
        result.set(doctor.id, issue('DOCTOR_INACTIVE', 'Doctor is inactive'));
        continue;
      }
      if (!doctor.services.some(({ service }) => service.isActive)) {
        result.set(
          doctor.id,
          issue('NO_ACTIVE_SERVICE', 'Assign an active service'),
        );
        continue;
      }
      const effectiveHours =
        doctor.scheduleMode === 'INHERIT_CLINIC'
          ? clinic.openingHours
          : doctor.schedules.filter(({ isActive }) => isActive);
      if (effectiveHours.length === 0) {
        result.set(
          doctor.id,
          issue(
            doctor.scheduleMode === 'INHERIT_CLINIC'
              ? 'CLINIC_HOURS_MISSING'
              : 'CUSTOM_HOURS_MISSING',
            doctor.scheduleMode === 'INHERIT_CLINIC'
              ? 'Set clinic working hours'
              : 'Set custom working hours',
          ),
        );
        continue;
      }
      const doctorCandidates = candidates.filter(
        (candidate) => candidate.doctorId === doctor.id,
      );
      if (
        doctorCandidates.some((candidate) =>
          this.bookingReadiness.isReady(candidate, now),
        )
      ) {
        result.set(doctor.id, { bookingReady: true, setupIssues: [] });
      } else {
        result.set(
          doctor.id,
          issue(
            'NO_BOOKABLE_SLOT',
            'Current hours cannot fit the assigned service and booking rules',
          ),
        );
      }
    }
    return result;
  }

  private async assertSpecialization(
    transaction: Prisma.TransactionClient,
    specializationId: string | null | undefined,
    specializationCustom: string | null | undefined,
  ): Promise<void> {
    if (specializationId === undefined || specializationId === null) return;
    const record = await transaction.specialization.findFirst({
      select: { id: true },
      where: { id: specializationId, isActive: true },
    });
    if (record === null) throw resourceNotFound('specialization');
    if (
      specializationId === 'other' &&
      (specializationCustom === undefined || specializationCustom === null)
    ) {
      throw invalidCatalogInput({
        field: 'specializationCustom',
        reason: 'required_for_other_specialization',
      });
    }
  }

  private createData(
    clinicId: string,
    currency: string,
    input: CreateDoctor,
  ): Prisma.DoctorUncheckedCreateInput {
    return {
      clinicId,
      consultationFeeMinor: input.consultationFeeMinor ?? 0,
      currency,
      defaultSlotDurationMinutes: input.defaultSlotDurationMinutes ?? 30,
      name: input.name,
      scheduleMode: input.scheduleMode ?? 'INHERIT_CLINIC',
      ...(input.specializationId === undefined
        ? {}
        : { specializationId: input.specializationId }),
      ...(input.specializationCustom === undefined
        ? {}
        : { specializationCustom: input.specializationCustom }),
      ...(input.specialization === undefined
        ? {}
        : { specialization: input.specialization }),
      ...(input.bookingHorizonDays === undefined
        ? {}
        : { bookingHorizonDays: input.bookingHorizonDays }),
      ...(input.leadTimeMinutes === undefined
        ? {}
        : { leadTimeMinutes: input.leadTimeMinutes }),
    };
  }

  private updateData(input: UpdateDoctor): Prisma.DoctorUpdateInput {
    const data: Prisma.DoctorUpdateInput = {};
    if (input.name !== undefined) data.name = input.name;
    if (input.specialization !== undefined) {
      data.specialization = input.specialization;
    }
    if (input.specializationId !== undefined) {
      data.specializationRecord =
        input.specializationId === null
          ? { disconnect: true }
          : { connect: { id: input.specializationId } };
    }
    if (input.specializationCustom !== undefined) {
      data.specializationCustom = input.specializationCustom;
    }
    if (input.scheduleMode !== undefined)
      data.scheduleMode = input.scheduleMode;
    if (input.consultationFeeMinor !== undefined) {
      data.consultationFeeMinor = input.consultationFeeMinor;
    }
    if (input.defaultSlotDurationMinutes !== undefined) {
      data.defaultSlotDurationMinutes = input.defaultSlotDurationMinutes;
    }
    if (input.bookingHorizonDays !== undefined) {
      data.bookingHorizonDays = input.bookingHorizonDays;
    }
    if (input.leadTimeMinutes !== undefined) {
      data.leadTimeMinutes = input.leadTimeMinutes;
    }
    if (input.isActive !== undefined) data.isActive = input.isActive;
    return data;
  }

  private snapshot(doctor: Doctor): Prisma.InputJsonObject {
    return {
      ...doctor,
      services: doctor.services.map((service) => ({ ...service })),
    };
  }

  private async recordAudit(
    transaction: Prisma.TransactionClient,
    action: string,
    actorUserId: string,
    clinicId: string,
    entityId: string,
    before: Prisma.InputJsonValue,
    after: Doctor,
  ): Promise<void> {
    await this.audit.record(transaction, {
      action,
      actorUserId,
      after: this.snapshot(after),
      before,
      clinicId,
      entityId,
      entityType: 'DOCTOR',
      requestId: currentRequestId(),
    });
  }
}
