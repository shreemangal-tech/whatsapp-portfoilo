import { LegacyClinicOnly } from '../tenancy/legacy-clinic-only.decorator.js';
import { Body, Controller, Get, Patch, Put } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';

import type { AuthenticatedUser, ClinicProfile } from '@clinic/contracts';

import { CurrentUser } from '../auth/current-user.decorator.js';
import { CurrentClinic } from '../tenancy/clinic-context.decorator.js';
import type { ClinicContext } from '../tenancy/clinic-context.types.js';
import { RequireClinicPermissions } from '../tenancy/required-permissions.decorator.js';
import { ClinicService } from './clinic.service.js';
import { UpdateClinicProfileDto } from './dto/update-clinic-profile.dto.js';
import { UpdateOpeningHoursDto } from './dto/update-opening-hours.dto.js';

@ApiBearerAuth()
@ApiTags('clinic')
@LegacyClinicOnly()
@Controller({ path: 'clinics/current', version: '1' })
export class ClinicController {
  constructor(private readonly clinicService: ClinicService) {}

  @Get()
  @RequireClinicPermissions('CLINIC_READ')
  @ApiOperation({ summary: 'Return the current clinic profile and policy' })
  get(@CurrentClinic() clinic: ClinicContext): Promise<ClinicProfile> {
    return this.clinicService.getProfile(clinic.clinicId);
  }

  @Patch()
  @RequireClinicPermissions('CLINIC_UPDATE')
  @ApiOperation({ summary: 'Update the current clinic profile and policy' })
  update(
    @CurrentClinic() clinic: ClinicContext,
    @CurrentUser() user: AuthenticatedUser,
    @Body() input: UpdateClinicProfileDto,
  ): Promise<ClinicProfile> {
    return this.clinicService.updateProfile(clinic.clinicId, user.id, input);
  }

  @Put('opening-hours')
  @RequireClinicPermissions('CLINIC_UPDATE')
  @ApiOperation({ summary: 'Replace the current clinic opening hours' })
  replaceOpeningHours(
    @CurrentClinic() clinic: ClinicContext,
    @CurrentUser() user: AuthenticatedUser,
    @Body() input: UpdateOpeningHoursDto,
  ): Promise<ClinicProfile> {
    return this.clinicService.replaceOpeningHours(
      clinic.clinicId,
      user.id,
      input,
    );
  }
}
