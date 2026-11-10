import { Injectable } from '@nestjs/common';

import type { Prisma } from '@clinic/database';

export interface AuditEvent {
  action: string;
  actorType?: 'PATIENT' | 'SYSTEM' | 'USER';
  actorUserId?: string;
  after: Prisma.InputJsonValue;
  before: Prisma.InputJsonValue;
  clinicId?: string;
  entityId: string;
  entityType: string;
  requestId: string;
}

@Injectable()
export class AuditService {
  async record(
    transaction: Prisma.TransactionClient,
    event: AuditEvent,
  ): Promise<void> {
    await transaction.auditLog.create({
      data: {
        action: event.action,
        actorType: event.actorType ?? 'USER',
        actorUserId: event.actorUserId ?? null,
        afterJson: event.after,
        beforeJson: event.before,
        clinicId: event.clinicId ?? null,
        entityId: event.entityId,
        entityType: event.entityType,
        requestId: event.requestId,
      },
    });
  }
}
