import { IsOptional, IsUUID } from 'class-validator';

export class AssignConversationDto {
  @IsOptional()
  @IsUUID()
  userId?: string | null;
}
