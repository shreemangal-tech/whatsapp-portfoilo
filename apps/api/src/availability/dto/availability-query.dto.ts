import { IsOptional, IsUUID, Matches } from 'class-validator';

const LOCAL_DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

export class AvailabilityQueryDto {
  @IsUUID()
  doctorId!: string;

  @IsOptional()
  @IsUUID()
  serviceId?: string;

  @Matches(LOCAL_DATE_PATTERN)
  date!: string;
}

export class EarliestAvailabilityQueryDto {
  @IsUUID()
  serviceId!: string;

  @IsOptional()
  @IsUUID()
  doctorId?: string;

  @Matches(LOCAL_DATE_PATTERN)
  dateFrom!: string;
}
