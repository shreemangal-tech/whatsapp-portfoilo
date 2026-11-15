import {
  BadRequestException,
  ForbiddenException,
  Injectable,
} from '@nestjs/common';
import {
  businessAssistantConfigSchema,
  defaultBusinessAssistantText,
  updateBusinessAssistantConfigSchema,
  type BusinessAssistantConfig,
} from '@clinic/contracts';
import { z } from 'zod';

import { isOpenRouterConfigured } from './portfolio-openrouter.service.js';
import { AuditService } from '../audit/audit.service.js';
import { currentRequestId } from '../common/request-context.js';
import { DatabaseService } from '../database/database.service.js';

function requireOwner(role: string): void {
  if (role !== 'OWNER')
    throw new ForbiddenException('Business owner access required.');
}

/** A single tenant-owned configuration controls menus and free-text answers. */
@Injectable()
export class PortfolioAssistantService {
  constructor(
    private readonly database: DatabaseService,
    private readonly audit: AuditService,
  ) {}

  async get(
    businessId: string,
    role: string,
  ): Promise<BusinessAssistantConfig> {
    requireOwner(role);
    const saved = await this.database.client.portfolioAssistant.findUnique({
      where: { clinicId: businessId },
    });
    return businessAssistantConfigSchema.parse({
      businessId,
      aiEnabled: saved?.aiEnabled ?? false,
      aiAvailable: isOpenRouterConfigured(),
      welcomeText:
        saved?.welcomeText ?? defaultBusinessAssistantText.welcomeText,
      fallbackText:
        saved?.fallbackText ?? defaultBusinessAssistantText.fallbackText,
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
    if (!parsed.success)
      throw new BadRequestException(z.treeifyError(parsed.error));
    return this.database.client.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM clinics WHERE id = ${businessId}::uuid FOR UPDATE`;
      const previous = await tx.portfolioAssistant.findUnique({
        where: { clinicId: businessId },
      });
      if (
        parsed.data.aiEnabled === true &&
        previous?.aiEnabled !== true &&
        !isOpenRouterConfigured()
      ) {
        throw new BadRequestException(
          'AI replies are unavailable until OpenRouter is configured.',
        );
      }
      const saved = await tx.portfolioAssistant.upsert({
        where: { clinicId: businessId },
        create: {
          clinicId: businessId,
          aiEnabled: parsed.data.aiEnabled ?? false,
          welcomeText: parsed.data.welcomeText,
          fallbackText: parsed.data.fallbackText,
          itemsJson: parsed.data.items,
        },
        update: {
          ...(parsed.data.aiEnabled === undefined
            ? {}
            : { aiEnabled: parsed.data.aiEnabled }),
          welcomeText: parsed.data.welcomeText,
          fallbackText: parsed.data.fallbackText,
          itemsJson: parsed.data.items,
        },
      });
      const after = businessAssistantConfigSchema.parse({
        businessId,
        aiEnabled: saved.aiEnabled,
        aiAvailable: isOpenRouterConfigured(),
        welcomeText: saved.welcomeText,
        fallbackText: saved.fallbackText,
        items: saved.itemsJson,
        updatedAt: saved.updatedAt.toISOString(),
      });
      await this.audit.record(tx, {
        action: 'BUSINESS_ASSISTANT_UPDATED',
        actorUserId,
        before:
          previous === null
            ? { configured: false }
            : {
                aiEnabled: previous.aiEnabled,
                welcomeText: previous.welcomeText,
                fallbackText: previous.fallbackText,
                items: previous.itemsJson,
              },
        after: { ...parsed.data, aiEnabled: saved.aiEnabled },
        clinicId: businessId,
        entityId: businessId,
        entityType: 'BusinessAssistant',
        requestId: currentRequestId(),
      });
      return after;
    });
  }
}
