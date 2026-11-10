import { LegacyClinicOnly } from '../tenancy/legacy-clinic-only.decorator.js';
import { Controller, Get, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';

import type {
  AvailabilityResponse,
  EarliestAvailabilityResponse,
} from '@clinic/contracts';

import { CurrentClinic } from '../tenancy/clinic-context.decorator.js';
import type { ClinicContext } from '../tenancy/clinic-context.types.js';
import { RequireClinicPermissions } from '../tenancy/required-permissions.decorator.js';
import { AvailabilityService } from './availability.service.js';
import {
  AvailabilityQueryDto,
  EarliestAvailabilityQueryDto,
} from './dto/availability-query.dto.js';

@ApiBearerAuth()
@ApiTags('availability')
@LegacyClinicOnly()
@Controller({ path: 'availability', version: '1' })
export class AvailabilityController {
  constructor(private readonly availability: AvailabilityService) {}

  @Get()
  @RequireClinicPermissions('SCHEDULE_READ')
  get(
    @CurrentClinic() clinic: ClinicContext,
    @Query() query: AvailabilityQueryDto,
  ): Promise<AvailabilityResponse> {
    return this.availability.get(clinic.clinicId, query);
  }

  @Get('earliest')
  @RequireClinicPermissions('SCHEDULE_READ')
  earliest(
    @CurrentClinic() clinic: ClinicContext,
    @Query() query: EarliestAvailabilityQueryDto,
  ): Promise<EarliestAvailabilityResponse> {
    return this.availability.earliest(clinic.clinicId, query);
  }
}
