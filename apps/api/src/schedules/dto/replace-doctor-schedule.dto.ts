import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsBoolean,
  IsInt,
  IsOptional,
  IsIn,
  Matches,
  Max,
  Min,
  ValidateNested,
} from 'class-validator';

const LOCAL_TIME_PATTERN = /^([01]\d|2[0-3]):[0-5]\d$/;

class ScheduleRangeDto {
  @IsInt()
  @Min(0)
  @Max(6)
  weekday!: number;

  @Matches(LOCAL_TIME_PATTERN)
  startLocalTime!: string;

  @Matches(LOCAL_TIME_PATTERN)
  endLocalTime!: string;
}

class WeeklyScheduleRangeDto extends ScheduleRangeDto {
  @IsOptional()
  @IsBoolean()
  isActive?: boolean;
}

export class ReplaceDoctorScheduleDto {
  @IsOptional()
  @IsIn(['INHERIT_CLINIC', 'CUSTOM'])
  scheduleMode?: 'INHERIT_CLINIC' | 'CUSTOM';

  @IsArray()
  @ArrayMaxSize(56)
  @ValidateNested({ each: true })
  @Type(() => WeeklyScheduleRangeDto)
  weeklySchedules!: WeeklyScheduleRangeDto[];

  @IsArray()
  @ArrayMaxSize(56)
  @ValidateNested({ each: true })
  @Type(() => ScheduleRangeDto)
  breaks!: ScheduleRangeDto[];
}
