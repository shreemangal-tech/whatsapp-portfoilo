import { Controller, Get, Param, ParseUUIDPipe } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';

import type { MessageTemplate } from '@clinic/contracts';

import { MessageTemplateService } from '../whatsapp/templates/message-template.service.js';
import { RequirePlatformOwner } from './require-platform-owner.decorator.js';

type ProviderTemplateEvidence = Pick<
  MessageTemplate,
  | 'approvalStatus'
  | 'category'
  | 'id'
  | 'isActive'
  | 'languageCode'
  | 'provider'
  | 'providerTemplateName'
  | 'purpose'
  | 'updatedAt'
>;

@ApiBearerAuth()
@ApiTags('platform')
@Controller({ path: 'platform/clinics/:clinicId/whatsapp', version: '1' })
export class ProviderTemplateReviewController {
  constructor(private readonly templates: MessageTemplateService) {}

  @Get('templates')
  @RequirePlatformOwner()
  @ApiOperation({
    summary:
      'List safe WhatsApp template metadata for provider operations and verification',
  })
  async listTemplates(
    @Param('clinicId', new ParseUUIDPipe()) clinicId: string,
  ): Promise<ProviderTemplateEvidence[]> {
    const templates = await this.templates.list(clinicId);
    return templates.map(
      ({
        approvalStatus,
        category,
        id,
        isActive,
        languageCode,
        provider,
        providerTemplateName,
        purpose,
        updatedAt,
      }) => ({
        approvalStatus,
        category,
        id,
        isActive,
        languageCode,
        provider,
        providerTemplateName,
        purpose,
        updatedAt,
      }),
    );
  }
}
