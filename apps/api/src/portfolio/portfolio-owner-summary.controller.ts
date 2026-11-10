import { Controller, ForbiddenException, Get } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { CurrentClinic } from '../tenancy/clinic-context.decorator.js';
import type { ClinicContext } from '../tenancy/clinic-context.types.js';
import { RequireClinicPermissions } from '../tenancy/required-permissions.decorator.js';
import { PortfolioOwnerSummaryService } from './portfolio-owner-summary.service.js';

@ApiBearerAuth()
@ApiTags('portfolio-dashboard')
@Controller({ path: 'business/current/summary', version: '1' })
export class PortfolioOwnerSummaryController {
  constructor(private readonly summaries: PortfolioOwnerSummaryService) {}

  @Get()
  @RequireClinicPermissions('CLINIC_READ')
  @ApiOperation({ summary: 'Tenant-scoped owner dashboard counters' })
  get(@CurrentClinic() clinic: ClinicContext) {
    if (clinic.role !== 'OWNER')
      throw new ForbiddenException('Owner access required.');
    return this.summaries.get(clinic.clinicId, clinic.timezone);
  }
}
