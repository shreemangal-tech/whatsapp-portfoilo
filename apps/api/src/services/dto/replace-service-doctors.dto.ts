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

class ServiceDoctorAssignmentDto {
  @IsUUID()
  doctorId!: string;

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

export class ReplaceServiceDoctorsDto {
  @IsArray()
  @ArrayMaxSize(500)
  @ValidateNested({ each: true })
  @Type(() => ServiceDoctorAssignmentDto)
  doctors!: ServiceDoctorAssignmentDto[];
}
