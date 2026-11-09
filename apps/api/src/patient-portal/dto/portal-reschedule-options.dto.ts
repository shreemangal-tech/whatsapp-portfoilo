import { IsDateString } from 'class-validator';

export class PortalRescheduleOptionsDto {
  @IsDateString({ strict: true })
  localDate!: string;
}
