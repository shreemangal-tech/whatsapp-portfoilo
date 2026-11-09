import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsInt,
  Matches,
  Max,
  Min,
  ValidateNested,
} from 'class-validator';

const LOCAL_TIME_PATTERN = /^([01]\d|2[0-3]):[0-5]\d$/;

class OpeningHourDto {
  @IsInt()
  @Min(0)
  @Max(6)
  weekday!: number;

  @Matches(LOCAL_TIME_PATTERN)
  startLocalTime!: string;

  @Matches(LOCAL_TIME_PATTERN)
  endLocalTime!: string;
}

export class UpdateOpeningHoursDto {
  @IsArray()
  @ArrayMaxSize(28)
  @ValidateNested({ each: true })
  @Type(() => OpeningHourDto)
  openingHours!: OpeningHourDto[];
}
