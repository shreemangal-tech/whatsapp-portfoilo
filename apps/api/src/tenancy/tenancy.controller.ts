import { Controller, Get, UseGuards } from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiHeader,
  ApiOperation,
  ApiTags,
} from '@nestjs/swagger';

import {
  clinicContextSchema,
  type AuthenticatedUser,
  type ClinicContextResponse,
  type ClinicMembership,
} from '@clinic/contracts';

import { AccessTokenGuard } from '../auth/access-token.guard.js';
import { CurrentUser } from '../auth/current-user.decorator.js';
import { EntitlementService } from '../entitlements/entitlement.service.js';
import { CurrentClinic } from './clinic-context.decorator.js';
import type { ClinicContext } from './clinic-context.types.js';
import { RequireClinicPermissions } from './required-permissions.decorator.js';
import { TenancyService } from './tenancy.service.js';

@ApiBearerAuth()
@ApiTags('tenancy')
@Controller({ path: 'tenancy', version: '1' })
export class TenancyController {
  constructor(
    private readonly tenancy: TenancyService,
    private readonly entitlements: EntitlementService,
  ) {}

  @Get('memberships')
  @UseGuards(AccessTokenGuard)
  @ApiOperation({
    summary: 'List the current user’s active clinic memberships',
  })
  listMemberships(
    @CurrentUser() user: AuthenticatedUser,
  ): Promise<ClinicMembership[]> {
    return this.tenancy.listActiveMemberships(user.id);
  }

  @Get('context')
  @RequireClinicPermissions('CLINIC_READ')
  @ApiHeader({
    description: 'Clinic selected from the authenticated user’s memberships.',
    name: 'X-Clinic-Id',
    required: true,
  })
  @ApiOperation({ summary: 'Resolve and return the verified clinic context' })
  async context(
    @CurrentClinic() clinic: ClinicContext,
  ): Promise<ClinicContextResponse> {
    return clinicContextSchema.parse({
      ...clinic,
      entitlement: await this.entitlements.getEntitlement(clinic.clinicId),
      permissions: [...clinic.permissions],
    });
  }
}
