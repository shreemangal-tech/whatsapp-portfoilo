import { randomUUID } from 'node:crypto';

import { Injectable } from '@nestjs/common';

import type { Prisma } from '@clinic/database';

export interface PlatformAuditEvent {
  action: string;
  actorUserId?: string;
  after: Prisma.InputJsonValue;
  before: Prisma.InputJsonValue;
  entityId?: string;
  entityType: string;
  requestId: string;
}

@Injectable()
export class PlatformAuditService {
  async record(
    transaction: Prisma.TransactionClient,
    event: PlatformAuditEvent,
  ): Promise<void> {
    const before = JSON.stringify(event.before);
    const after = JSON.stringify(event.after);
    await transaction.$executeRaw`
      INSERT INTO platform_audit_logs (
        id,
        actor_user_id,
        actor_type,
        action,
        entity_type,
        entity_id,
        before_json,
        after_json,
        request_id
      ) VALUES (
        ${randomUUID()}::uuid,
        ${event.actorUserId ?? null}::uuid,
        'USER',
        ${event.action},
        ${event.entityType},
        ${event.entityId ?? null}::uuid,
        ${before}::jsonb,
        ${after}::jsonb,
        ${event.requestId}
      )
    `;
  }
}
