import { IsIn, IsOptional, Matches, MaxLength } from 'class-validator';

const LOCAL_DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;
const LOCAL_TIME_PATTERN = /^([01]\d|2[0-3]):[0-5]\d$/;

export class CreateScheduleExceptionDto {
  @Matches(LOCAL_DATE_PATTERN)
  localDate!: string;

  @IsIn(['CLOSED', 'CUSTOM_HOURS'])
  type!: 'CLOSED' | 'CUSTOM_HOURS';

  @IsOptional()
  @Matches(LOCAL_TIME_PATTERN)
  customStartLocalTime?: string | null;

  @IsOptional()
  @Matches(LOCAL_TIME_PATTERN)
  customEndLocalTime?: string | null;

  @IsOptional()
  @MaxLength(500)
  reason?: string | null;
}
