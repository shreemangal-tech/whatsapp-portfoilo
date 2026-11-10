import { IsBoolean, IsOptional, IsUUID } from 'class-validator';

import type { SendConversationTemplate } from '@clinic/contracts';

export class SendConversationTemplateDto implements SendConversationTemplate {
  @IsUUID()
  templateId!: string;

  @IsOptional()
  @IsBoolean()
  customerConsentConfirmed?: boolean;
}
