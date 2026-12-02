import {
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';

import { Reflector } from '@nestjs/core';

import { ClinicStatus, MembershipStatus } from '@clinic/database';

import { DatabaseService } from '../database/database.service.js';
import type { ClinicContextRequest } from './clinic-context.types.js';
import { LEGACY_CLINIC_ONLY } from './legacy-clinic-only.decorator.js';
import { PermissionService } from './permission.service.js';
import { clinicContextRequired, tenantMismatch } from './tenancy.errors.js';

const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

@Injectable()
export class ClinicContextGuard implements CanActivate {
  constructor(
    private readonly database: DatabaseService,
    private readonly permissions: PermissionService,
    private readonly reflector: Reflector,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest<ClinicContextRequest>();
    if (request.authenticatedUser === undefined) {
      throw new Error('ClinicContextGuard requires AccessTokenGuard first.');
    }
    const clinicId = request.headers['x-clinic-id'];
    if (clinicId === undefined) throw clinicContextRequired();
    if (Array.isArray(clinicId) || !UUID_PATTERN.test(clinicId)) {
      throw tenantMismatch();
    }

    const legacyOnly = this.reflector.getAllAndOverride<boolean>(
      LEGACY_CLINIC_ONLY,
      [context.getHandler(), context.getClass()],
    );
    if (request.authenticatedUser.platformRole === 'PLATFORM_OWNER') {
      const clinic = await this.database.client.clinic.findFirst({
        select: {
          currency: true,
          id: true,
          timezone: true,
          portfolioActivatedAt: true,
          businessWorkspace: true,
        },
        where: { id: clinicId, status: ClinicStatus.ACTIVE, deletedAt: null },
      });
      if (clinic === null) throw tenantMismatch();
      const portfolioActive = clinic.portfolioActivatedAt != null;
      const readOnlySupport = portfolioActive || clinic.businessWorkspace;
      if (readOnlySupport && legacyOnly) throw new NotFoundException();
      if (
        readOnlySupport &&
        request.method !== 'GET' &&
        request.method !== 'HEAD'
      ) {
        throw new ForbiddenException(
          'Platform support access is read-only for business workspaces.',
        );
      }
      request.clinicContext = {
        clinicId: clinic.id,
        portfolioActive,
        readOnlySupport,
        portfolioWorkspace: readOnlySupport,
        membershipId: request.authenticatedUser.id,
        permissions: [...this.permissions.defaults('OWNER')],
        role: 'OWNER',
        timezone: clinic.timezone,
        currency: clinic.currency,
      };
      return true;
    }

    const membership = await this.database.client.clinicUser.findFirst({
      select: {
        clinic: {
          select: {
            currency: true,
            timezone: true,
            portfolioActivatedAt: true,
            businessWorkspace: true,
          },
        },
        clinicId: true,
        id: true,
        permissions: {
          select: { allowed: true, permissionKey: true },
          orderBy: { permissionKey: 'asc' },
        },
        role: true,
      },
      where: {
        clinic: { status: ClinicStatus.ACTIVE, deletedAt: null },
        clinicId,
        status: MembershipStatus.ACTIVE,
        userId: request.authenticatedUser.id,
      },
    });
    if (membership === null) throw tenantMismatch();
    const portfolioActive = membership.clinic.portfolioActivatedAt != null;
    const portfolioWorkspace =
      portfolioActive || membership.clinic.businessWorkspace;
    if (portfolioWorkspace && membership.role !== 'OWNER')
      throw tenantMismatch();
    if (portfolioWorkspace && legacyOnly) throw new NotFoundException();

    request.clinicContext = {
      clinicId: membership.clinicId,
      portfolioActive,
      portfolioWorkspace,
      membershipId: membership.id,
      permissions: this.permissions.effective(
        membership.role,
        membership.permissions,
      ),
      role: membership.role,
      timezone: membership.clinic.timezone,
      currency: membership.clinic.currency,
    };
    return true;
  }
}
