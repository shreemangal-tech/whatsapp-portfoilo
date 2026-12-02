import {
  BadRequestException,
  ForbiddenException,
  Injectable,
} from '@nestjs/common';
import {
  deletionResourceSchema,
  permanentDeletionSchema,
  type AuthenticatedUser,
  type ClinicPermission,
  type DeletionResource,
  type DeletionResult,
} from '@clinic/contracts';
import { Prisma } from '@clinic/database';
import { PasswordHasher } from '../auth/password-hasher.service.js';
import { currentRequestId } from '../common/request-context.js';
import { DatabaseService } from '../database/database.service.js';
import { DoctorsService } from '../doctors/doctors.service.js';
import { ServicesService } from '../services/services.service.js';
import { TeamService } from '../team/team.service.js';
import { PlanService } from '../plans/plan.service.js';
import { PlatformAuditService } from '../plans/platform-audit.service.js';
import type { ClinicContext } from '../tenancy/clinic-context.types.js';
import {
  deletionBlocked,
  deletionTransactionError,
} from './deletion.errors.js';
import { deletionPreview, listDeletionRecords } from './deletion-query.js';
import { lockDeletionRecord, purgeRecord } from './deletion-mutations.js';

const permissions: Partial<Record<DeletionResource, ClinicPermission>> = {
  patients: 'PATIENT_WRITE',
  doctors: 'DOCTOR_WRITE',
  services: 'SERVICE_WRITE',
  staff: 'TEAM_MANAGE',
};

@Injectable()
export class RecordDeletionService {
  constructor(
    private readonly database: DatabaseService,
    private readonly passwords: PasswordHasher,
    private readonly doctors: DoctorsService,
    private readonly services: ServicesService,
    private readonly team: TeamService,
    private readonly plans: PlanService,
    private readonly platformAudit: PlatformAuditService,
  ) {}

  authorize(
    rawResource: string,
    user: AuthenticatedUser,
    clinic: ClinicContext | undefined,
    requestedClinicId?: string,
  ): { resource: DeletionResource; clinicId: string } {
    const parsed = deletionResourceSchema.safeParse(rawResource);
    if (!parsed.success)
      throw new BadRequestException({
        code: 'INVALID_DELETION_RESOURCE',
        message: 'Unsupported record type.',
      });
    const resource = parsed.data;
    if (clinic === undefined) {
      if (user.platformRole !== 'PLATFORM_OWNER')
        throw new ForbiddenException({
          code: 'PLATFORM_OWNER_REQUIRED',
          message: 'Platform Owner access is required.',
        });
      if (
        resource !== 'clinics' &&
        resource !== 'plans' &&
        requestedClinicId === undefined
      )
        throw new BadRequestException({
          code: 'CLINIC_SCOPE_REQUIRED',
          message: 'Choose a clinic for these records.',
        });
      return { resource, clinicId: requestedClinicId ?? '' };
    }
    const permission = permissions[resource];
    if (permission === undefined || !clinic.permissions.includes(permission))
      throw new ForbiddenException({
        code: 'CLINIC_PERMISSION_REQUIRED',
        message: 'You do not have permission to remove these records.',
      });
    return { resource, clinicId: clinic.clinicId };
  }

  list(
    resource: DeletionResource,
    clinicId: string,
    archived: boolean,
    after?: string,
  ) {
    return this.database.client.$transaction((tx) =>
      listDeletionRecords(tx, resource, clinicId, archived, after),
    );
  }
  preview(resource: DeletionResource, id: string, clinicId: string) {
    return this.database.client.$transaction((tx) =>
      deletionPreview(tx, resource, id, clinicId),
    );
  }

  async change(
    resource: DeletionResource,
    id: string,
    clinicId: string,
    user: AuthenticatedUser,
    restore: boolean,
  ): Promise<DeletionResult> {
    await this.preview(resource, id, clinicId);
    if (resource === 'doctors')
      await this.doctors.update(clinicId, id, user.id, { isActive: restore });
    else if (resource === 'services')
      await this.services.update(clinicId, id, user.id, { isActive: restore });
    else if (resource === 'staff')
      await this.team.update(clinicId, id, user.id, {
        status: restore ? 'ACTIVE' : 'DISABLED',
      });
    else if (resource === 'plans') {
      if (restore)
        throw deletionBlocked([
          'Archived plan versions remain immutable. Create a new plan version instead.',
        ]);
      await this.plans.archive(id, user.id);
    } else {
      await this.database.client
        .$transaction(
          async (tx) => {
            await lockDeletionRecord(tx, resource, id, clinicId);
            const current = await deletionPreview(tx, resource, id, clinicId);
            if (
              !restore &&
              (current.relatedRecords.activeAppointments ?? 0) > 0
            )
              throw deletionBlocked([
                'Cancel or complete active appointments before deleting this record.',
              ]);
            if (!restore && (current.relatedRecords.pendingMessages ?? 0) > 0)
              throw deletionBlocked([
                'Wait for unfinished outbound messages before deleting this record.',
              ]);
            if (resource === 'patients')
              await tx.patient.update({
                where: { clinicId, id },
                data: { deletedAt: restore ? null : new Date() },
              });
            else
              await tx.clinic.update({
                where: { id },
                data: {
                  deletedAt: restore ? null : new Date(),
                  status: 'INACTIVE',
                },
              });
            await this.recordAudit(
              tx,
              resource,
              id,
              clinicId,
              user.id,
              restore ? 'RESTORED' : 'SOFT_DELETED',
              { archived: current.archived },
            );
          },
          // Writers hold the same parent-row locks. A fresh snapshot after the lock
          // sees any booking/message that committed while this operation waited.
          { isolationLevel: Prisma.TransactionIsolationLevel.ReadCommitted },
        )
        .catch(deletionTransactionError);
    }
    return { id, resource, operation: restore ? 'restore' : 'archive' };
  }

  async permanent(
    resource: DeletionResource,
    id: string,
    clinicId: string,
    user: AuthenticatedUser,
    rawInput: unknown,
  ): Promise<DeletionResult> {
    if (user.platformRole !== 'PLATFORM_OWNER')
      throw new ForbiddenException({
        code: 'PLATFORM_OWNER_REQUIRED',
        message: 'Only the Platform Owner can permanently delete records.',
      });
    const parsed = permanentDeletionSchema.safeParse(rawInput);
    if (!parsed.success)
      throw new BadRequestException({
        code: 'DELETION_CONFIRMATION_REQUIRED',
        message: 'Enter your current password and type DELETE PERMANENTLY.',
      });
    await this.database.client
      .$transaction(
        async (tx) => {
          await tx.$queryRaw`SELECT id FROM users WHERE id = ${user.id}::uuid FOR UPDATE`;
          const owner = await tx.user.findUnique({ where: { id: user.id } });
          if (
            owner?.platformRole !== 'PLATFORM_OWNER' ||
            owner.status !== 'ACTIVE' ||
            owner.passwordHash === null ||
            owner.mustChangePassword ||
            !(await this.passwords.verifySafely(
              owner.passwordHash,
              parsed.data.password,
            ))
          ) {
            throw new ForbiddenException({
              code: 'DELETION_PASSWORD_INVALID',
              message: 'Your current password could not be verified.',
            });
          }
          await lockDeletionRecord(tx, resource, id, clinicId);
          const current = await deletionPreview(tx, resource, id, clinicId);
          if (!current.permanentAllowed)
            throw deletionBlocked(current.blockers);
          await this.recordAudit(
            tx,
            resource,
            id,
            clinicId,
            user.id,
            'PERMANENTLY_DELETED',
            current.relatedRecords,
          );
          await purgeRecord(tx, resource, id, clinicId);
        },
        {
          isolationLevel: Prisma.TransactionIsolationLevel.Serializable,
          timeout: 20_000,
        },
      )
      .catch(deletionTransactionError);
    return { id, resource, operation: 'permanent' };
  }

  private async recordAudit(
    tx: Prisma.TransactionClient,
    resource: DeletionResource,
    id: string,
    clinicId: string,
    actorUserId: string,
    action: string,
    counts: Prisma.InputJsonValue,
  ): Promise<void> {
    const event = {
      action: `${resource.toUpperCase()}_${action}`,
      actorUserId,
      entityId: id,
      entityType: resource.toUpperCase(),
      before: counts,
      after: { operation: action },
      requestId: currentRequestId(),
    };
    if (resource === 'plans') await this.platformAudit.record(tx, event);
    else
      await tx.auditLog.create({
        data: {
          action: event.action,
          actorUserId,
          actorType: 'USER',
          entityId: id,
          entityType: event.entityType,
          beforeJson: counts,
          afterJson: event.after,
          requestId: event.requestId,
          clinicId: resource === 'clinics' ? id : clinicId,
        },
      });
  }
}
