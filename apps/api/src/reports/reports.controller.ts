import { LegacyClinicOnly } from '../tenancy/legacy-clinic-only.decorator.js';
import { Controller, Get, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';

import type { AuditLogExport, AuditLogList } from '@clinic/contracts';

import { RequireClinicFeatures } from '../entitlements/required-features.decorator.js';
import { CurrentClinic } from '../tenancy/clinic-context.decorator.js';
import type { ClinicContext } from '../tenancy/clinic-context.types.js';
import { RequireClinicPermissions } from '../tenancy/required-permissions.decorator.js';
import { AuditLogQueryDto } from './dto/audit-log-query.dto.js';
import { ReportsService } from './reports.service.js';

@ApiBearerAuth()
@ApiTags('reports')
@LegacyClinicOnly()
@Controller({ path: 'reports', version: '1' })
export class ReportsController {
  constructor(private readonly reports: ReportsService) {}

  @Get('audit')
  @RequireClinicPermissions('AUDIT_READ')
  @ApiOperation({ summary: 'List tenant-scoped audit event metadata' })
  listAudit(
    @CurrentClinic() clinic: ClinicContext,
    @Query() query: AuditLogQueryDto,
  ): Promise<AuditLogList> {
    return this.reports.listAuditLogs(clinic.clinicId, query);
  }

  @Get('audit/export')
  @RequireClinicPermissions('AUDIT_READ')
  @RequireClinicFeatures('advanced_reports')
  @ApiOperation({ summary: 'Export tenant-scoped audit events with changes' })
  exportAudit(
    @CurrentClinic() clinic: ClinicContext,
    @Query() query: AuditLogQueryDto,
  ): Promise<AuditLogExport> {
    return this.reports.exportAuditLogs(clinic.clinicId, query);
  }
}
