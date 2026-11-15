import { Body, Controller, Get, Put } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import type {
  AuthenticatedUser,
  BusinessAssistantConfig,
} from '@clinic/contracts';

import { CurrentUser } from '../auth/current-user.decorator.js';
import { CurrentClinic } from '../tenancy/clinic-context.decorator.js';
import type { ClinicContext } from '../tenancy/clinic-context.types.js';
import { RequireClinicPermissions } from '../tenancy/required-permissions.decorator.js';
import { PortfolioAssistantService } from './portfolio-assistant.service.js';

@ApiBearerAuth()
@ApiTags('portfolio-assistant')
@Controller({ path: 'business/current/assistant', version: '1' })
export class PortfolioAssistantController {
  constructor(private readonly assistant: PortfolioAssistantService) {}

  @Get()
  @RequireClinicPermissions('CLINIC_READ')
  @ApiOperation({
    summary: 'Read owner-authored business menu and FAQ replies',
  })
  get(
    @CurrentClinic() clinic: ClinicContext,
  ): Promise<BusinessAssistantConfig> {
    return this.assistant.get(clinic.clinicId, clinic.role);
  }

  @Put()
  @RequireClinicPermissions('CLINIC_UPDATE')
  @ApiOperation({
    summary: 'Replace the current business menu and FAQ replies',
  })
  put(
    @CurrentClinic() clinic: ClinicContext,
    @CurrentUser() user: AuthenticatedUser,
    @Body() input: unknown,
  ): Promise<BusinessAssistantConfig> {
    return this.assistant.put(clinic.clinicId, clinic.role, input, user.id);
  }
}
