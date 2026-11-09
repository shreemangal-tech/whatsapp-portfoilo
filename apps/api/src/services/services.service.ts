import { Injectable } from '@nestjs/common';

import {
  createServiceSchema,
  replaceServiceDoctorsSchema,
  serviceSchema,
  updateServiceSchema,
  type CreateService,
  type ReplaceServiceDoctors,
  type Service,
  type UpdateService,
} from '@clinic/contracts';
import type { Prisma } from '@clinic/database';

import { AuditService } from '../audit/audit.service.js';
import { currentRequestId } from '../common/request-context.js';
import { EffectiveBookingPolicyService } from '../booking-rules/effective-booking-policy.service.js';
import { EffectiveBookingReadinessService } from '../booking-rules/effective-booking-readiness.service.js';
import { DoctorServiceMutationService } from '../catalog/doctor-service-mutation.service.js';
import {
  resourceConflict,
  resourceNotFound,
} from '../catalog/catalog.errors.js';
import { parseCatalogInput } from '../catalog/validation.js';
import { DatabaseService } from '../database/database.service.js';

const serviceInclude = {
  doctors: {
    include: { doctor: true },
    orderBy: { doctor: { name: 'asc' } },
  },
} as const satisfies Prisma.ServiceInclude;

type ServiceRecord = Prisma.ServiceGetPayload<{
  include: typeof serviceInclude;
}>;

@Injectable()
export class ServicesService {
  constructor(
    private readonly database: DatabaseService,
    private readonly audit: AuditService,
    private readonly doctorServices: DoctorServiceMutationService,
    private readonly bookingPolicy: EffectiveBookingPolicyService,
    private readonly bookingReadiness: EffectiveBookingReadinessService,
  ) {}

  async list(clinicId: string): Promise<Service[]> {
    const services = await this.database.client.service.findMany({
      include: serviceInclude,
      orderBy: [{ isActive: 'desc' }, { name: 'asc' }, { id: 'asc' }],
      where: { clinicId },
    });
    const readiness = await this.readinessByService(clinicId);
    return services.map((service) =>
      this.serialize(service, readiness.has(service.id)),
    );
  }

  async create(
    clinicId: string,
    actorUserId: string,
    rawInput: CreateService,
  ): Promise<Service> {
    const input = parseCatalogInput(createServiceSchema.safeParse(rawInput));
    return this.withNameConflict(
      this.database.client.$transaction(async (transaction) => {
        await this.assertUniqueName(transaction, clinicId, input.name);
        const clinic = await transaction.clinic.findUniqueOrThrow({
          select: { currency: true },
          where: { id: clinicId },
        });
        const created = await transaction.service.create({
          data: this.createData(clinicId, clinic.currency, input),
        });
        const service = await transaction.service.findUniqueOrThrow({
          include: serviceInclude,
          where: { id: created.id },
        });
        const result = this.serialize(service, false);
        await this.recordAudit(
          transaction,
          'SERVICE_CREATED',
          actorUserId,
          clinicId,
          service.id,
          {},
          result,
        );
        return result;
      }),
    );
  }

  async update(
    clinicId: string,
    serviceId: string,
    actorUserId: string,
    rawInput: UpdateService,
    auditAction = 'SERVICE_UPDATED',
  ): Promise<Service> {
    const input = parseCatalogInput(updateServiceSchema.safeParse(rawInput));
    return this.withNameConflict(
      this.database.client.$transaction(async (transaction) => {
        const before = await transaction.service.findFirst({
          include: serviceInclude,
          where: { clinicId, id: serviceId },
        });
        if (before === null) throw resourceNotFound('service');
        if (input.name !== undefined && input.name !== before.name) {
          await this.assertUniqueName(
            transaction,
            clinicId,
            input.name,
            serviceId,
          );
        }
        await transaction.service.update({
          data: this.updateData(input),
          where: { id: serviceId },
        });
        const updated = await transaction.service.findUniqueOrThrow({
          include: serviceInclude,
          where: { id: serviceId },
        });
        const beforeResult = this.serialize(before, false);
        const result = this.serialize(updated, false);
        await this.recordAudit(
          transaction,
          auditAction,
          actorUserId,
          clinicId,
          serviceId,
          this.snapshot(beforeResult),
          result,
        );
        return result;
      }),
    );
  }

  deactivate(
    clinicId: string,
    serviceId: string,
    actorUserId: string,
  ): Promise<Service> {
    return this.update(
      clinicId,
      serviceId,
      actorUserId,
      { isActive: false },
      'SERVICE_DEACTIVATED',
    );
  }

  async replaceDoctors(
    clinicId: string,
    serviceId: string,
    actorUserId: string,
    rawInput: ReplaceServiceDoctors,
  ): Promise<Service> {
    const input = parseCatalogInput(
      replaceServiceDoctorsSchema.safeParse(rawInput),
    );
    return this.database.client.$transaction(async (transaction) => {
      const before = await transaction.service.findFirst({
        include: serviceInclude,
        where: { clinicId, id: serviceId },
      });
      if (before === null) throw resourceNotFound('service');
      await this.doctorServices.replaceForService(
        transaction,
        clinicId,
        serviceId,
        input.doctors,
      );
      const updated = await transaction.service.findUniqueOrThrow({
        include: serviceInclude,
        where: { id: serviceId },
      });
      const beforeResult = this.serialize(before, false);
      const result = this.serialize(updated, false);
      await this.recordAudit(
        transaction,
        'SERVICE_DOCTORS_UPDATED',
        actorUserId,
        clinicId,
        serviceId,
        this.snapshot(beforeResult),
        result,
      );
      return result;
    });
  }

  private serialize(service: ServiceRecord, bookingReady: boolean): Service {
    return serviceSchema.parse({
      ...service,
      bookingReady,
      createdAt: service.createdAt.toISOString(),
      doctors: service.doctors.map((assignment) => ({
        durationOverrideMinutes: assignment.durationOverrideMinutes,
        feeOverrideMinor: assignment.feeOverrideMinor,
        id: assignment.doctor.id,
        isActive: assignment.doctor.isActive,
        name: assignment.doctor.name,
        specialization: assignment.doctor.specialization,
      })),
      updatedAt: service.updatedAt.toISOString(),
    });
  }

  private async readinessByService(clinicId: string): Promise<Set<string>> {
    const result = new Set<string>();
    const clinic = await this.bookingPolicy.loadClinic(
      this.database.client,
      clinicId,
    );
    if (clinic === null) return result;
    const now = new Date();
    for (const candidate of await this.bookingPolicy.resolveServiceCandidates(
      this.database.client,
      clinic,
    )) {
      if (
        candidate.service !== null &&
        this.bookingReadiness.isReady(candidate, now)
      ) {
        result.add(candidate.service.id);
      }
    }
    return result;
  }

  private createData(
    clinicId: string,
    currency: string,
    input: CreateService,
  ): Prisma.ServiceUncheckedCreateInput {
    return {
      clinicId,
      currency,
      durationMinutes: input.durationMinutes,
      name: input.name,
      ...(input.description === undefined
        ? {}
        : { description: input.description }),
      ...(input.feeMinor === undefined ? {} : { feeMinor: input.feeMinor }),
    };
  }

  private updateData(input: UpdateService): Prisma.ServiceUpdateInput {
    const data: Prisma.ServiceUpdateInput = {};
    if (input.name !== undefined) data.name = input.name;
    if (input.description !== undefined) data.description = input.description;
    if (input.durationMinutes !== undefined) {
      data.durationMinutes = input.durationMinutes;
    }
    if (input.feeMinor !== undefined) data.feeMinor = input.feeMinor;
    if (input.isActive !== undefined) data.isActive = input.isActive;
    return data;
  }

  private async assertUniqueName(
    transaction: Prisma.TransactionClient,
    clinicId: string,
    name: string,
    excludingId?: string,
  ): Promise<void> {
    const existing = await transaction.service.findFirst({
      where: {
        clinicId,
        name: { equals: name, mode: 'insensitive' },
        ...(excludingId === undefined ? {} : { id: { not: excludingId } }),
      },
    });
    if (existing !== null) {
      throw resourceConflict('A service with this name already exists.');
    }
  }

  private snapshot(service: Service): Prisma.InputJsonObject {
    return {
      ...service,
      doctors: service.doctors.map((doctor) => ({ ...doctor })),
    };
  }

  private async recordAudit(
    transaction: Prisma.TransactionClient,
    action: string,
    actorUserId: string,
    clinicId: string,
    entityId: string,
    before: Prisma.InputJsonValue,
    after: Service,
  ): Promise<void> {
    await this.audit.record(transaction, {
      action,
      actorUserId,
      after: this.snapshot(after),
      before,
      clinicId,
      entityId,
      entityType: 'SERVICE',
      requestId: currentRequestId(),
    });
  }

  private async withNameConflict<T>(operation: Promise<T>): Promise<T> {
    try {
      return await operation;
    } catch (error: unknown) {
      if (
        typeof error === 'object' &&
        error !== null &&
        'code' in error &&
        error.code === 'P2002'
      ) {
        throw resourceConflict('A service with this name already exists.');
      }
      throw error;
    }
  }
}
