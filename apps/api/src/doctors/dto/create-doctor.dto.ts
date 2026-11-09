import {
  ArrayMaxSize,
  IsArray,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  Length,
  Max,
  Min,
} from 'class-validator';

export class CreateDoctorDto {
  @IsString()
  @Length(1, 120)
  name!: string;

  @IsOptional()
  @IsString()
  @Length(1, 160)
  specialization?: string | null;

  @IsOptional()
  @IsString()
  @Length(1, 100)
  specializationId?: string | null;

  @IsOptional()
  @IsString()
  @Length(1, 160)
  specializationCustom?: string | null;

  @IsOptional()
  @IsIn(['INHERIT_CLINIC', 'CUSTOM'])
  scheduleMode?: 'INHERIT_CLINIC' | 'CUSTOM';

  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(100_000_000)
  consultationFeeMinor?: number;

  @IsOptional()
  @IsInt()
  @Min(5)
  @Max(480)
  defaultSlotDurationMinutes?: number;

  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(365)
  bookingHorizonDays?: number | null;

  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(10_080)
  leadTimeMinutes?: number | null;

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(500)
  @IsString({ each: true })
  serviceIds?: string[];
}
