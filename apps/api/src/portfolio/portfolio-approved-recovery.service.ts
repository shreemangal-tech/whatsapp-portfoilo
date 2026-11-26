import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  approveRecoveryCopySchema,
  approvedRecoveryCopySchema,
  defaultBusinessAssistantText,
} from '@clinic/contracts';
import { AuditService } from '../audit/audit.service.js';
import { currentRequestId } from '../common/request-context.js';
import { DatabaseService } from '../database/database.service.js';
import { withTenantTransaction } from '../database/tenant-transaction-context.js';
import type { ClinicContext } from '../tenancy/clinic-context.types.js';

const copySelect = {
  recoveryVersion: true,
  recoveryEnabled: true,
  recoveryText: true,
  recoveryApprovedAt: true,
} as const;
function present(
  row: {
    recoveryVersion: number;
    recoveryEnabled: boolean;
    recoveryText: string | null;
    recoveryApprovedAt: Date | null;
  } | null,
) {
  return approvedRecoveryCopySchema.parse({
    configured: row !== null,
    version: row?.recoveryVersion ?? 0,
    enabled: row?.recoveryEnabled ?? false,
    text: row?.recoveryText ?? null,
    approvedAt: row?.recoveryApprovedAt?.toISOString() ?? null,
  });
}

@Injectable()
export class PortfolioApprovedRecoveryService {
  constructor(
    private readonly database: DatabaseService,
    private readonly audit: AuditService,
  ) {}

  async get(access: ClinicContext) {
    if (access.role !== 'OWNER')
      throw new ForbiddenException('Owner access required.');
    const business = await this.database.client.clinic.findFirst({
      where: {
        id: access.clinicId,
        status: 'ACTIVE',
        deletedAt: null,
        OR: [
          { businessWorkspace: true },
          { portfolioActivatedAt: { not: null } },
        ],
      },
      select: { id: true },
    });
    if (!business) throw new NotFoundException('Business not found.');
    return present(
      await this.database.client.portfolioAssistant.findUnique({
        where: { clinicId: access.clinicId },
        select: copySelect,
      }),
    );
  }

  async approve(access: ClinicContext, actorUserId: string, raw: unknown) {
    if (access.role !== 'OWNER' || access.readOnlySupport)
      throw new ForbiddenException('Owner access required.');
    const parsed = approveRecoveryCopySchema.safeParse(raw);
    if (!parsed.success)
      throw new BadRequestException(
        'Approve the exact wording and provide its current version.',
      );
    if (
      parsed.data.text.replace(/\s+/g, ' ').trim() ===
      defaultBusinessAssistantText.fallbackText.replace(/\s+/g, ' ').trim()
    )
      throw new BadRequestException(
        'Write your own recovery wording before approving it.',
      );
    const { clinicId } = access;
    return withTenantTransaction(this.database.client, clinicId, async (tx) => {
      await tx.$queryRaw`SELECT id FROM clinics WHERE id = ${clinicId}::uuid FOR UPDATE`;
      const business = await tx.clinic.findFirst({
        where: {
          id: clinicId,
          status: 'ACTIVE',
          deletedAt: null,
          OR: [
            { businessWorkspace: true },
            { portfolioActivatedAt: { not: null } },
          ],
        },
        select: { id: true },
      });
      if (!business) throw new NotFoundException('Business not found.');
      const owner = await tx.clinicUser.findFirst({
        where: {
          clinicId,
          userId: actorUserId,
          role: 'OWNER',
          status: 'ACTIVE',
          user: { status: 'ACTIVE', emailVerifiedAt: { not: null } },
        },
        select: { id: true },
      });
      if (!owner)
        throw new ForbiddenException('Verified owner access required.');
      const before = await tx.portfolioAssistant.findUnique({
        where: { clinicId },
        select: copySelect,
      });
      if (!before)
        throw new ConflictException(
          'Save assistant settings before approving recovery wording.',
        );
      if (before.recoveryVersion !== parsed.data.expectedVersion)
        throw new ConflictException(
          'Recovery wording changed. Reload before approving.',
        );
      const clock = await tx.$queryRaw<
        { now: Date }[]
      >`SELECT clock_timestamp() AS now`;
      if (!clock[0]) throw new Error('APPROVAL_CLOCK_UNAVAILABLE');
      const after = await tx.portfolioAssistant.update({
        where: { clinicId },
        data: {
          recoveryVersion: { increment: 1 },
          recoveryEnabled: parsed.data.enabled,
          recoveryText: parsed.data.text,
          recoveryApprovedAt: clock[0].now,
          recoveryApprovedById: actorUserId,
        },
        select: copySelect,
      });
      await this.audit.record(tx, {
        clinicId,
        actorUserId,
        action: 'PORTFOLIO_RECOVERY_COPY_APPROVED',
        entityType: 'PortfolioAssistant',
        entityId: clinicId,
        requestId: currentRequestId(),
        before: present(before),
        after: present(after),
      });
      return present(after);
    });
  }
}
