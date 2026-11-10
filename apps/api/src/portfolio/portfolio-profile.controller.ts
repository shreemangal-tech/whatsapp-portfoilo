import { Body, Controller, Get, Patch } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import type { AuthenticatedUser, BusinessProfile } from '@clinic/contracts';
import { CurrentUser } from '../auth/current-user.decorator.js';
import { CurrentClinic } from '../tenancy/clinic-context.decorator.js';
import type { ClinicContext } from '../tenancy/clinic-context.types.js';
import { RequireClinicPermissions } from '../tenancy/required-permissions.decorator.js';
import { PortfolioProfileService } from './portfolio-profile.service.js';

@ApiBearerAuth()
@ApiTags('portfolio-profile')
@Controller({ path: 'business/current', version: '1' })
export class PortfolioProfileController {
  constructor(private readonly profiles: PortfolioProfileService) {}

  @Get()
  @RequireClinicPermissions('CLINIC_READ')
  @ApiOperation({
    summary: 'Read current tenant business profile from PostgreSQL',
  })
  get(@CurrentClinic() clinic: ClinicContext): Promise<BusinessProfile> {
    return this.profiles.get(clinic.clinicId, clinic.role);
  }

  @Patch()
  @RequireClinicPermissions('CLINIC_UPDATE')
  @ApiOperation({
    summary: 'Update current owner business profile in PostgreSQL',
  })
  patch(
    @CurrentClinic() clinic: ClinicContext,
    @CurrentUser() user: AuthenticatedUser,
    @Body() input: unknown,
  ): Promise<BusinessProfile> {
    return this.profiles.patch(clinic.clinicId, clinic.role, input, user.id);
  }
}
