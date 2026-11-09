import { Controller, Get } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';

import type { ClinicMessageCapabilities } from '@clinic/contracts';

import { CurrentClinic } from '../../tenancy/clinic-context.decorator.js';
import type { ClinicContext } from '../../tenancy/clinic-context.types.js';
import { RequireClinicPermissions } from '../../tenancy/required-permissions.decorator.js';
import { MessageTemplateService } from './message-template.service.js';

@ApiBearerAuth()
@ApiTags('whatsapp')
@Controller({ path: 'whatsapp/templates', version: '1' })
export class MessageTemplateController {
  constructor(private readonly templates: MessageTemplateService) {}

  @Get('capabilities')
  @RequireClinicPermissions('CLINIC_READ')
  @ApiOperation({
    summary:
      'Get clinic-safe patient-message readiness without template details',
  })
  capabilities(
    @CurrentClinic() clinic: ClinicContext,
  ): Promise<ClinicMessageCapabilities> {
    return this.templates.capabilities(clinic.clinicId);
  }
}
