import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsInt,
  IsOptional,
  IsUUID,
  Max,
  Min,
  ValidateNested,
} from 'class-validator';

class DoctorServiceAssignmentDto {
  @IsUUID()
  serviceId!: string;

  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(100_000_000)
  feeOverrideMinor?: number | null;

  @IsOptional()
  @IsInt()
  @Min(5)
  @Max(480)
  durationOverrideMinutes?: number | null;
}

export class ReplaceDoctorServicesDto {
  @IsArray()
  @ArrayMaxSize(500)
  @ValidateNested({ each: true })
  @Type(() => DoctorServiceAssignmentDto)
  services!: DoctorServiceAssignmentDto[];
}
