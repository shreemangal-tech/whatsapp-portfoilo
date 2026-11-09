import { Injectable } from '@nestjs/common';

import {
  createTeamMemberSchema,
  replaceStaffPermissionsSchema,
  teamMemberSchema,
  updateTeamMemberSchema,
  type CreateTeamMember,
  type ResetStaffPasswordResponse,
  type StaffPermissionSet,
  type TeamMember,
  type UpdateTeamMember,
} from '@clinic/contracts';
import type { Prisma } from '@clinic/database';

import { AuditService } from '../audit/audit.service.js';
import { PasswordHasher } from '../auth/password-hasher.service.js';
import { currentRequestId } from '../common/request-context.js';
import { DatabaseService } from '../database/database.service.js';
import { EntitlementService } from '../entitlements/entitlement.service.js';
import { PermissionService } from '../tenancy/permission.service.js';
import {
  doctorProfileInactive,
  doctorProfileLinkConflict,
  doctorProfileNotFound,
  doctorRoleChangeNotAllowed,
  initialPasswordRequired,
  legacyAdminRoleRetired,
  ownerMembershipProtected,
  staffLoginIdConflict,
  staffPasswordResetNotAllowed,
  teamMemberConflict,
  teamMemberNotFound,
} from './team.errors.js';

const teamMemberInclude = {
  doctorProfile: { select: { id: true, isActive: true, name: true } },
  user: {
    select: {
      email: true,
      loginId: true,
      mustChangePassword: true,
      name: true,
    },
  },
} as const satisfies Prisma.ClinicUserInclude;

type TeamMemberRecord = Prisma.ClinicUserGetPayload<{
  include: typeof teamMemberInclude;
}>;

const storedPermissionsSelect = {
  allowed: true,
  permissionKey: true,
} as const;

@Injectable()
export class TeamService {
  constructor(
    private readonly database: DatabaseService,
    private readonly audit: AuditService,
    private readonly passwords: PasswordHasher,
    private readonly permissionsService: PermissionService,
    private readonly entitlements: EntitlementService,
  ) {}

  async list(clinicId: string): Promise<TeamMember[]> {
    const memberships = await this.database.client.clinicUser.findMany({
      include: teamMemberInclude,
      orderBy: [{ role: 'asc' }, { user: { name: 'asc' } }, { id: 'asc' }],
      where: { clinicId },
    });
    return memberships.map((membership) => this.serialize(membership));
  }

  async permissions(
    clinicId: string,
    membershipId: string,
  ): Promise<StaffPermissionSet> {
    const membership = await this.database.client.clinicUser.findFirst({
      select: {
        id: true,
        permissions: {
          orderBy: { permissionKey: 'asc' },
          select: storedPermissionsSelect,
        },
        role: true,
      },
      where: { clinicId, id: membershipId },
    });
    if (membership === null) throw teamMemberNotFound();
    if (membership.role === 'OWNER') throw ownerMembershipProtected();
    return this.permissionsService.describe(
      membership.id,
      membership.role,
      membership.permissions,
    );
  }

  async replacePermissions(
    clinicId: string,
    membershipId: string,
    actorUserId: string,
    rawInput: unknown,
  ): Promise<StaffPermissionSet> {
    const input = replaceStaffPermissionsSchema.parse(rawInput);
    return this.database.client.$transaction(async (transaction) => {
      const membership = await transaction.clinicUser.findFirst({
        select: {
          id: true,
          permissions: {
            orderBy: { permissionKey: 'asc' },
            select: storedPermissionsSelect,
          },
          role: true,
        },
        where: { clinicId, id: membershipId },
      });
      if (membership === null) throw teamMemberNotFound();
      if (membership.role === 'OWNER') throw ownerMembershipProtected();

      const before = this.permissionsService.describe(
        membership.id,
        membership.role,
        membership.permissions,
      );
      const nextOverrides = this.permissionsService.overridesForDesired(
        membership.role,
        input.permissions,
      );

      await transaction.staffPermission.deleteMany({
        where: { clinicId, clinicUserId: membership.id },
      });
      if (nextOverrides.length > 0) {
        await transaction.staffPermission.createMany({
          data: nextOverrides.map(({ allowed, permission }) => ({
            allowed,
            clinicId,
            clinicUserId: membership.id,
            permissionKey: permission,
          })),
        });
      }

      const after = this.permissionsService.describe(
        membership.id,
        membership.role,
        nextOverrides.map(({ allowed, permission }) => ({
          allowed,
          permissionKey: permission,
        })),
      );
      await this.audit.record(transaction, {
        action: 'STAFF_PERMISSIONS_UPDATED',
        actorUserId,
        after: { permissions: after.effectivePermissions },
        before: { permissions: before.effectivePermissions },
        clinicId,
        entityId: membership.id,
        entityType: 'CLINIC_USER',
        requestId: currentRequestId(),
      });
      return after;
    });
  }

  async create(
    clinicId: string,
    actorUserId: string,
    rawInput: unknown,
  ): Promise<TeamMember> {
    const input = createTeamMemberSchema.parse(rawInput);
    if (input.role === 'ADMIN') throw legacyAdminRoleRetired();
    if (input.role === 'DOCTOR') {
      return this.createDoctorLogin(clinicId, actorUserId, input);
    }
    const email = input.email.trim().toLowerCase();
    return this.database.client.$transaction(async (transaction) => {
      await this.entitlements.assertReceptionistCapacity(transaction, clinicId);
      let user = await transaction.user.findUnique({ where: { email } });
      const initialPasswordApplied = user === null;
      if (user === null) {
        if (input.initialPassword === undefined)
          throw initialPasswordRequired();
        user = await transaction.user.create({
          data: {
            email,
            name: input.name.trim(),
            mustChangePassword: true,
            passwordHash: await this.passwords.hash(input.initialPassword),
          },
        });
      }
      const exists = await transaction.clinicUser.findUnique({
        where: { clinicId_userId: { clinicId, userId: user.id } },
      });
      if (exists !== null) throw teamMemberConflict();
      const membership = await transaction.clinicUser.create({
        data: { clinicId, role: input.role, userId: user.id },
        include: teamMemberInclude,
      });
      await this.audit.record(transaction, {
        action: 'TEAM_MEMBER_ADDED',
        actorUserId,
        after: {
          ...this.snapshot(membership),
          initialPasswordApplied,
        },
        before: {},
        clinicId,
        entityId: membership.id,
        entityType: 'CLINIC_USER',
        requestId: currentRequestId(),
      });
      return teamMemberSchema.parse({
        ...this.serialize(membership),
        initialPasswordApplied,
      });
    });
  }

  async update(
    clinicId: string,
    membershipId: string,
    actorUserId: string,
    rawInput: UpdateTeamMember,
  ): Promise<TeamMember> {
    const input = updateTeamMemberSchema.parse(rawInput);
    if (input.role === 'ADMIN') throw legacyAdminRoleRetired();
    return this.database.client.$transaction(async (transaction) => {
      const mayIncreaseReceptionistUsage =
        input.role === 'RECEPTIONIST' || input.status === 'ACTIVE';
      if (mayIncreaseReceptionistUsage) {
        await this.entitlements.lockClinic(transaction, clinicId);
        await transaction.$queryRaw`
          SELECT id FROM clinic_users
          WHERE clinic_id = ${clinicId}::uuid AND id = ${membershipId}::uuid
          FOR UPDATE
        `;
      }
      const before = await transaction.clinicUser.findFirst({
        include: teamMemberInclude,
        where: { clinicId, id: membershipId },
      });
      if (before === null) throw teamMemberNotFound();
      if (before.role === 'OWNER') throw ownerMembershipProtected();
      if (before.role === 'DOCTOR' && input.role !== undefined) {
        throw doctorRoleChangeNotAllowed();
      }

      const currentlyCounts =
        before.role === 'RECEPTIONIST' && before.status === 'ACTIVE';
      const nextRole = input.role ?? before.role;
      const nextStatus = input.status ?? before.status;
      const willCount = nextRole === 'RECEPTIONIST' && nextStatus === 'ACTIVE';
      if (!currentlyCounts && willCount) {
        await this.entitlements.assertReceptionistCapacity(
          transaction,
          clinicId,
        );
      }

      const after = await transaction.clinicUser.update({
        data: {
          ...(input.role === undefined ? {} : { role: input.role }),
          ...(input.status === undefined ? {} : { status: input.status }),
        },
        include: teamMemberInclude,
        where: { id: membershipId },
      });
      await this.audit.record(transaction, {
        action: 'TEAM_MEMBER_UPDATED',
        actorUserId,
        after: this.snapshot(after),
        before: this.snapshot(before),
        clinicId,
        entityId: membershipId,
        entityType: 'CLINIC_USER',
        requestId: currentRequestId(),
      });
      return this.serialize(after);
    });
  }

  private async createDoctorLogin(
    clinicId: string,
    actorUserId: string,
    input: Extract<CreateTeamMember, { role: 'DOCTOR' }>,
  ): Promise<TeamMember> {
    const loginId = input.loginId.trim().toLowerCase();
    const passwordHash = await this.passwords.hash(input.initialPassword);
    try {
      return await this.database.client.$transaction(async (transaction) => {
        await transaction.$queryRaw`
          SELECT id FROM doctors
          WHERE clinic_id = ${clinicId}::uuid AND id = ${input.doctorId}::uuid
          FOR UPDATE
        `;
        const doctor = await transaction.doctor.findFirst({
          select: { id: true, isActive: true, name: true, userId: true },
          where: { clinicId, id: input.doctorId },
        });
        if (doctor === null) throw doctorProfileNotFound();
        if (!doctor.isActive) throw doctorProfileInactive();
        if (doctor.userId !== null) throw doctorProfileLinkConflict();
        if (
          (await transaction.user.findUnique({ where: { loginId } })) !== null
        ) {
          throw staffLoginIdConflict();
        }
        const user = await transaction.user.create({
          data: {
            loginId,
            mustChangePassword: true,
            name: doctor.name,
            passwordHash,
          },
        });
        const membership = await transaction.clinicUser.create({
          data: { clinicId, role: 'DOCTOR', userId: user.id },
        });
        await transaction.doctor.update({
          data: { userId: user.id },
          where: { id: doctor.id },
        });
        const linked = await transaction.clinicUser.findUniqueOrThrow({
          include: teamMemberInclude,
          where: { id: membership.id },
        });
        await this.audit.record(transaction, {
          action: 'DOCTOR_USER_LINKED',
          actorUserId,
          after: {
            doctorId: doctor.id,
            loginId,
            membershipId: membership.id,
            role: 'DOCTOR',
          },
          before: { userId: null },
          clinicId,
          entityId: doctor.id,
          entityType: 'DOCTOR',
          requestId: currentRequestId(),
        });
        return teamMemberSchema.parse({
          ...this.serialize(linked),
          initialPasswordApplied: true,
        });
      });
    } catch (error: unknown) {
      if (this.isUniqueConflict(error)) throw staffLoginIdConflict();
      throw error;
    }
  }

  async resetPassword(
    clinicId: string,
    membershipId: string,
    actorUserId: string,
    temporaryPassword: string,
  ): Promise<ResetStaffPasswordResponse> {
    const passwordHash = await this.passwords.hash(temporaryPassword);
    await this.database.client.$transaction(async (transaction) => {
      const membership = await transaction.clinicUser.findFirst({
        include: {
          user: {
            include: {
              memberships: {
                select: { clinicId: true, role: true },
              },
            },
          },
        },
        where: { clinicId, id: membershipId },
      });
      if (membership === null) throw teamMemberNotFound();
      if (membership.role === 'OWNER') throw ownerMembershipProtected();
      if (
        membership.user.platformRole !== null ||
        membership.user.memberships.some(
          (item) => item.role === 'OWNER' || item.clinicId !== clinicId,
        )
      ) {
        throw staffPasswordResetNotAllowed();
      }
      await transaction.$queryRaw`
        SELECT id FROM users WHERE id = ${membership.userId}::uuid FOR UPDATE
      `;
      const changedAt = new Date();
      await transaction.user.update({
        data: { mustChangePassword: true, passwordHash },
        where: { id: membership.userId },
      });
      await transaction.authSession.updateMany({
        data: { revokedAt: changedAt },
        where: { revokedAt: null, userId: membership.userId },
      });
      await transaction.passwordResetToken.updateMany({
        data: { usedAt: changedAt },
        where: { usedAt: null, userId: membership.userId },
      });
      await this.audit.record(transaction, {
        action: 'STAFF_PASSWORD_RESET',
        actorUserId,
        after: { mustChangePassword: true, sessionsRevoked: true },
        before: {
          mustChangePassword: membership.user.mustChangePassword,
        },
        clinicId,
        entityId: membership.userId,
        entityType: 'USER',
        requestId: currentRequestId(),
      });
    });
    return {
      message:
        'Temporary password set. The staff member must change it at next sign-in.',
    };
  }

  private serialize(membership: TeamMemberRecord): TeamMember {
    return teamMemberSchema.parse({
      ...membership,
      ...membership.user,
      createdAt: membership.createdAt.toISOString(),
    });
  }

  private isUniqueConflict(error: unknown): boolean {
    return (
      typeof error === 'object' &&
      error !== null &&
      'code' in error &&
      error.code === 'P2002'
    );
  }

  private snapshot(membership: {
    role: string;
    status: string;
    userId: string;
  }) {
    return {
      role: membership.role,
      status: membership.status,
      userId: membership.userId,
    };
  }
}
