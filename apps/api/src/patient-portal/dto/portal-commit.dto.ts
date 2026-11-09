import { IsUUID } from 'class-validator';

export class PortalCommitDto {
  @IsUUID()
  intentId!: string;
}
