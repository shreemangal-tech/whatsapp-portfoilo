import { LegacyClinicOnly } from '../tenancy/legacy-clinic-only.decorator.js';
import { Controller, Get, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';

import type {
  AppointmentAnalytics,
  DashboardAnalytics,
  OwnerDashboardOverview,
} from '@clinic/contracts';

import { CurrentClinic } from '../tenancy/clinic-context.decorator.js';
import type { ClinicContext } from '../tenancy/clinic-context.types.js';
import { RequireClinicPermissions } from '../tenancy/required-permissions.decorator.js';
import { AnalyticsService } from './analytics.service.js';
import {
  AppointmentAnalyticsQueryDto,
  DashboardAnalyticsQueryDto,
} from './dto/analytics-query.dto.js';

@ApiBearerAuth()
@ApiTags('analytics')
@LegacyClinicOnly()
@Controller({ path: 'analytics', version: '1' })
export class AnalyticsController {
  constructor(private readonly analytics: AnalyticsService) {}

  @Get('dashboard')
  @RequireClinicPermissions('DASHBOARD_READ')
  dashboard(
    @CurrentClinic() clinic: ClinicContext,
    @Query() query: DashboardAnalyticsQueryDto,
  ): Promise<DashboardAnalytics> {
    return this.analytics.dashboard(clinic.clinicId, query.date);
  }

  @Get('owner-overview')
  @RequireClinicPermissions('DASHBOARD_READ', 'TEAM_MANAGE', 'WHATSAPP_MANAGE')
  ownerOverview(
    @CurrentClinic() clinic: ClinicContext,
  ): Promise<OwnerDashboardOverview> {
    return this.analytics.ownerOverview(clinic.clinicId);
  }

  @Get('appointments')
  @RequireClinicPermissions('DASHBOARD_READ')
  appointments(
    @CurrentClinic() clinic: ClinicContext,
    @Query() query: AppointmentAnalyticsQueryDto,
  ): Promise<AppointmentAnalytics> {
    return this.analytics.appointments(clinic.clinicId, query.from, query.to);
  }
}
