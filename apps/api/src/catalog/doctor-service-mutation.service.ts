import { Injectable } from '@nestjs/common';

import type { Prisma } from '@clinic/database';

import { tenantMismatch } from '../tenancy/tenancy.errors.js';

export interface DoctorServiceAssignmentInput {
  doctorId: string;
  durationOverrideMinutes?: number | null | undefined;
  feeOverrideMinor?: number | null | undefined;
  serviceId: string;
}

@Injectable()
export class DoctorServiceMutationService {
  async replaceForDoctor(
    transaction: Prisma.TransactionClient,
    clinicId: string,
    doctorId: string,
    assignments: readonly Omit<DoctorServiceAssignmentInput, 'doctorId'>[],
  ): Promise<void> {
    await this.lockClinic(transaction, clinicId);
    const ownedDoctor = await transaction.doctor.count({
      where: { clinicId, id: doctorId },
    });
    const serviceIds = assignments.map(({ serviceId }) => serviceId);
    const ownedServices = await transaction.service.count({
      where: { clinicId, id: { in: serviceIds } },
    });
    if (ownedDoctor !== 1 || ownedServices !== serviceIds.length) {
      throw tenantMismatch();
    }
    await transaction.doctorService.deleteMany({
      where: { clinicId, doctorId },
    });
    await this.createMany(
      transaction,
      clinicId,
      assignments.map((assignment) => ({ ...assignment, doctorId })),
    );
  }

  async replaceForService(
    transaction: Prisma.TransactionClient,
    clinicId: string,
    serviceId: string,
    assignments: readonly Omit<DoctorServiceAssignmentInput, 'serviceId'>[],
  ): Promise<void> {
    await this.lockClinic(transaction, clinicId);
    const ownedService = await transaction.service.count({
      where: { clinicId, id: serviceId },
    });
    const doctorIds = assignments.map(({ doctorId }) => doctorId);
    const ownedDoctors = await transaction.doctor.count({
      where: { clinicId, id: { in: doctorIds } },
    });
    if (ownedService !== 1 || ownedDoctors !== doctorIds.length) {
      throw tenantMismatch();
    }
    await transaction.doctorService.deleteMany({
      where: { clinicId, serviceId },
    });
    await this.createMany(
      transaction,
      clinicId,
      assignments.map((assignment) => ({ ...assignment, serviceId })),
    );
  }

  private async createMany(
    transaction: Prisma.TransactionClient,
    clinicId: string,
    assignments: readonly DoctorServiceAssignmentInput[],
  ): Promise<void> {
    if (assignments.length === 0) return;
    await transaction.doctorService.createMany({
      data: assignments.map((assignment) => ({
        clinicId,
        doctorId: assignment.doctorId,
        durationOverrideMinutes: assignment.durationOverrideMinutes ?? null,
        feeOverrideMinor: assignment.feeOverrideMinor ?? null,
        serviceId: assignment.serviceId,
      })),
    });
  }

  private async lockClinic(
    transaction: Prisma.TransactionClient,
    clinicId: string,
  ): Promise<void> {
    await transaction.$queryRaw`
      SELECT pg_advisory_xact_lock(
        hashtextextended(${`doctor-services:${clinicId}`}, 0)
      )::text
    `;
  }
}
