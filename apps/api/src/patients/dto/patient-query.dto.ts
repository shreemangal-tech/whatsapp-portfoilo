import { IsOptional, IsString, MaxLength } from 'class-validator';

export class PatientQueryDto {
  @IsOptional()
  @IsString()
  @MaxLength(100)
  search?: string;
}
