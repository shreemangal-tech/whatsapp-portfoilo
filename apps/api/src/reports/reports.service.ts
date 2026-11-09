import { Injectable } from '@nestjs/common';

import type {
  AuditLogDetail,
  AuditLogExport,
  AuditLogList,
  AuditLogSummary,
} from '@clinic/contracts';
import type { Prisma } from '@clinic/database';

import { DatabaseService } from '../database/database.service.js';
import type { AuditLogQueryDto } from './dto/audit-log-query.dto.js';

const auditSelect = {
  action: true,
  actorType: true,
  actorUserId: true,
  afterJson: true,
  beforeJson: true,
  createdAt: true,
  entityId: true,
  entityType: true,
  id: true,
  requestId: true,
} as const satisfies Prisma.AuditLogSelect;

type AuditRecord = Prisma.AuditLogGetPayload<{ select: typeof auditSelect }>;

@Injectable()
export class ReportsService {
  constructor(private readonly database: DatabaseService) {}

  async listAuditLogs(
    clinicId: string,
    query: AuditLogQueryDto,
  ): Promise<AuditLogList> {
    const records = await this.load(clinicId, query);
    const last = records.at(-1);
    return {
      items: records.map((record) => this.summary(record)),
      nextCursor:
        records.length === query.limit && last !== undefined ? last.id : null,
    };
  }

  async exportAuditLogs(
    clinicId: string,
    query: AuditLogQueryDto,
  ): Promise<AuditLogExport> {
    const records = await this.load(clinicId, query);
    const last = records.at(-1);
    return {
      items: records.map((record) => this.detail(record)),
      nextCursor:
        records.length === query.limit && last !== undefined ? last.id : null,
    };
  }

  private async load(
    clinicId: string,
    query: AuditLogQueryDto,
  ): Promise<AuditRecord[]> {
    const cursor =
      query.cursor === undefined
        ? null
        : await this.database.client.auditLog.findFirst({
            select: { createdAt: true, id: true },
            where: { clinicId, id: query.cursor },
          });
    if (query.cursor !== undefined && cursor === null) return [];
    return this.database.client.auditLog.findMany({
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      select: auditSelect,
      take: query.limit,
      where: {
        clinicId,
        ...(query.action === undefined ? {} : { action: query.action }),
        ...(query.entityType === undefined
          ? {}
          : { entityType: query.entityType }),
        ...(cursor === null
          ? {}
          : {
              OR: [
                { createdAt: { lt: cursor.createdAt } },
                { createdAt: cursor.createdAt, id: { lt: cursor.id } },
              ],
            }),
      },
    });
  }

  private summary(record: AuditRecord): AuditLogSummary {
    return {
      action: record.action,
      actorType: record.actorType,
      actorUserId: record.actorUserId,
      createdAt: record.createdAt.toISOString(),
      entityId: record.entityId,
      entityType: record.entityType,
      id: record.id,
      requestId: record.requestId,
    };
  }

  private detail(record: AuditRecord): AuditLogDetail {
    return {
      ...this.summary(record),
      after: record.afterJson,
      before: record.beforeJson,
    };
  }
}
