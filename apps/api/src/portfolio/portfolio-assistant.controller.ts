import { PortfolioApprovedRecoveryService } from './portfolio-approved-recovery.service.js';
import { Body, Controller, Get, Post, Put } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import type {
  AuthenticatedUser,
  BusinessAssistantConfig,
  BusinessAssistantPreviewResponse,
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
  constructor(
    private readonly assistant: PortfolioAssistantService,
    private readonly recovery: PortfolioApprovedRecoveryService,
  ) {}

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

  @Get('recovery-copy')
  @RequireClinicPermissions('CLINIC_READ')
  getRecovery(@CurrentClinic() clinic: ClinicContext) {
    return this.recovery.get(clinic);
  }

  @Put('recovery-copy')
  @RequireClinicPermissions('CLINIC_UPDATE')
  approveRecovery(
    @CurrentClinic() clinic: ClinicContext,
    @CurrentUser() user: AuthenticatedUser,
    @Body() input: unknown,
  ) {
    return this.recovery.approve(clinic, user.id, input);
  }

  @Post('preview')
  @Throttle({ default: { limit: 5, ttl: 60_000 } })
  @RequireClinicPermissions('CLINIC_READ')
  @ApiOperation({
    summary: 'Preview a business reply without saving or sending it',
  })
  preview(
    @CurrentClinic() clinic: ClinicContext,
    @Body() input: unknown,
  ): Promise<BusinessAssistantPreviewResponse> {
    return this.assistant.preview(clinic.clinicId, clinic.role, input);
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
