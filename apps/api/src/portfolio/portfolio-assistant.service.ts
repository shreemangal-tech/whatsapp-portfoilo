import { BadRequestException, ForbiddenException, Injectable } from '@nestjs/common';
import {
  businessAssistantConfigSchema,
  defaultBusinessAssistantText,
  updateBusinessAssistantConfigSchema,
  type BusinessAssistantConfig,
} from '@clinic/contracts';
import type { Prisma } from '@clinic/database';
import { z } from 'zod';

import { AuditService } from '../audit/audit.service.js';
import { currentRequestId } from '../common/request-context.js';
import { DatabaseService } from '../database/database.service.js';

function requireOwner(role: string): void {
  if (role !== 'OWNER') throw new ForbiddenException('Business owner access required.');
}

/** A single tenant-owned configuration controls menus and free-text answers. */
@Injectable()
export class PortfolioAssistantService {
  constructor(
    private readonly database: DatabaseService,
    private readonly audit: AuditService,
  ) {}

  async get(businessId: string, role: string): Promise<BusinessAssistantConfig> {
    requireOwner(role);
    const saved = await this.database.client.portfolioAssistant.findUnique({
      where: { clinicId: businessId },
    });
    return businessAssistantConfigSchema.parse({
      businessId,
      welcomeText: saved?.welcomeText ?? defaultBusinessAssistantText.welcomeText,
      fallbackText: saved?.fallbackText ?? defaultBusinessAssistantText.fallbackText,
      items: saved?.itemsJson ?? [],
      updatedAt: (saved?.updatedAt ?? new Date()).toISOString(),
    });
  }

  async put(
    businessId: string,
    role: string,
    raw: unknown,
    actorUserId: string,
  ): Promise<BusinessAssistantConfig> {
    requireOwner(role);
    const parsed = updateBusinessAssistantConfigSchema.safeParse(raw);
    if (!parsed.success) throw new BadRequestException(z.treeifyError(parsed.error));
    return this.database.client.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM clinics WHERE id = ${businessId}::uuid FOR UPDATE`;
      // Publishing answers also opts a new business into the portfolio flow.
      // An existing business profile is preserved without changing its data.
      const clinic = await tx.clinic.findUniqueOrThrow({
        where: { id: businessId }, select: { name: true },
      });
      await tx.portfolioProfile.upsert({
        where: { clinicId: businessId },
        create: {
          clinicId: businessId,
          ownerName: clinic.name.trim().slice(0, 120),
          category: 'OTHER',
          description: '',
        },
        update: {},
      });
      const previous = await tx.portfolioAssistant.findUnique({ where: { clinicId: businessId } });
      const saved = await tx.portfolioAssistant.upsert({
        where: { clinicId: businessId },
        create: {
          clinicId: businessId,
          welcomeText: parsed.data.welcomeText,
          fallbackText: parsed.data.fallbackText,
          itemsJson: parsed.data.items as unknown as Prisma.InputJsonValue,
        },
        update: {
          welcomeText: parsed.data.welcomeText,
          fallbackText: parsed.data.fallbackText,
          itemsJson: parsed.data.items as unknown as Prisma.InputJsonValue,
        },
      });
      const after = businessAssistantConfigSchema.parse({
        businessId,
        welcomeText: saved.welcomeText,
        fallbackText: saved.fallbackText,
        items: saved.itemsJson,
        updatedAt: saved.updatedAt.toISOString(),
      });
      await this.audit.record(tx, {
        action: 'BUSINESS_ASSISTANT_UPDATED',
        actorUserId,
        before: previous === null ? { configured: false } : {
          welcomeText: previous.welcomeText,
          fallbackText: previous.fallbackText,
          items: previous.itemsJson,
        },
        after: parsed.data,
        clinicId: businessId,
        entityId: businessId,
        entityType: 'BusinessAssistant',
        requestId: currentRequestId(),
      });
      return after;
    });
  }
}
