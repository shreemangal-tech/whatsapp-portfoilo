import { IsUUID } from 'class-validator';

export class TestWhatsappConnectionDto {
  @IsUUID()
  conversationId!: string;

  @IsUUID()
  templateId!: string;
}
