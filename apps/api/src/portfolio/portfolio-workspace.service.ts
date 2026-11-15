import { randomUUID } from 'node:crypto';
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
} from '@nestjs/common';
import {
  clinicMembershipSchema,
  createBusinessWorkspaceSchema,
} from '@clinic/contracts';

import { AuditService } from '../audit/audit.service.js';
import { currentRequestId } from '../common/request-context.js';
import { DatabaseService } from '../database/database.service.js';

@Injectable()
export class PortfolioWorkspaceService {
  constructor(
    private readonly database: DatabaseService,
    private readonly audit: AuditService,
  ) {}

  async create(userId: string, raw: unknown) {
    const parsed = createBusinessWorkspaceSchema.safeParse(raw);
    if (!parsed.success)
      throw new BadRequestException(
        'Enter a business name and choose a time zone and currency.',
      );
    return this.database.client.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM users WHERE id = ${userId}::uuid FOR UPDATE`;
      const owner = await tx.user.findUnique({
        where: { id: userId },
        select: {
          name: true,
          status: true,
          businessSignupAt: true,
          emailVerifiedAt: true,
          platformRole: true,
        },
      });
      if (
        owner?.status !== 'ACTIVE' ||
        !owner.emailVerifiedAt ||
        !owner.businessSignupAt ||
        owner.platformRole !== null
      ) {
        throw new ForbiddenException(
          'A verified business owner account is required.',
        );
      }
      const previous = await tx.clinicUser.findFirst({
        where: { userId },
        select: { id: true },
      });
      if (previous)
        throw new ConflictException('This account already has a workspace.');

      const clinic = await tx.clinic.create({
        data: {
          ...parsed.data,
          slug: randomUUID(),
          businessWorkspace: true,
          portfolioProfile: {
            create: { category: 'OTHER', ownerName: owner.name },
          },
        },
      });
      const membership = await tx.clinicUser.create({
        data: { clinicId: clinic.id, role: 'OWNER', userId },
      });
      await this.audit.record(tx, {
        action: 'BUSINESS_WORKSPACE_CREATED',
        actorUserId: userId,
        before: {},
        after: { name: clinic.name },
        clinicId: clinic.id,
        entityId: clinic.id,
        entityType: 'BusinessProfile',
        requestId: currentRequestId(),
      });
      return clinicMembershipSchema.parse({
        clinic,
        id: membership.id,
        role: membership.role,
      });
    });
  }
}
