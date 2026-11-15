import {
  BadRequestException,
  Body,
  Controller,
  ForbiddenException,
  Get,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';

import {
  businessTemplatePurposeSchema,
  updateMessageTemplateSchema,
  type ClinicMessageCapabilities,
} from '@clinic/contracts';
import type { AuthenticatedUser } from '@clinic/contracts';
import { CurrentUser } from '../../auth/current-user.decorator.js';

import { CurrentClinic } from '../../tenancy/clinic-context.decorator.js';
import type { ClinicContext } from '../../tenancy/clinic-context.types.js';
import { LegacyClinicOnly } from '../../tenancy/legacy-clinic-only.decorator.js';
import { RequireClinicPermissions } from '../../tenancy/required-permissions.decorator.js';
import {
  isBusinessTemplateCandidate,
  MessageTemplateService,
} from './message-template.service.js';

@ApiBearerAuth()
@ApiTags('whatsapp')
@Controller({ path: 'whatsapp/templates', version: '1' })
export class MessageTemplateController {
  constructor(private readonly templates: MessageTemplateService) {}

  @Get('business')
  @RequireClinicPermissions('WHATSAPP_MANAGE')
  async listBusiness(@CurrentClinic() clinic: ClinicContext) {
    this.requireOwner(clinic);
    return (await this.templates.list(clinic.clinicId)).filter(
      isBusinessTemplateCandidate,
    );
  }

  @Post('business/sync')
  @RequireClinicPermissions('WHATSAPP_MANAGE')
  async syncBusiness(
    @CurrentClinic() clinic: ClinicContext,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    this.requireOwner(clinic);
    const result = await this.templates.sync(clinic.clinicId, user.id, true);
    return result.templates.filter(isBusinessTemplateCandidate);
  }

  @Patch('business/:id')
  @RequireClinicPermissions('WHATSAPP_MANAGE')
  assignBusinessTemplate(
    @CurrentClinic() clinic: ClinicContext,
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body() input: unknown,
  ) {
    this.requireOwner(clinic);
    const parsed = updateMessageTemplateSchema.safeParse(input);
    if (
      !parsed.success ||
      !businessTemplatePurposeSchema.safeParse(parsed.data.purpose).success
    ) {
      throw new BadRequestException(
        'Choose a business template purpose and matching parameters.',
      );
    }
    return this.templates.update(
      clinic.clinicId,
      id,
      user.id,
      parsed.data,
      true,
    );
  }

  private requireOwner(clinic: ClinicContext): void {
    if (clinic.role !== 'OWNER')
      throw new ForbiddenException('Business owner access required.');
  }

  @Get('capabilities')
  @LegacyClinicOnly()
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
