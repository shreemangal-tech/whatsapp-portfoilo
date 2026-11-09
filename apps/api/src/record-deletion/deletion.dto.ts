import {
  IsIn,
  IsOptional,
  IsString,
  IsUUID,
  MaxLength,
  MinLength,
} from 'class-validator';

export class DeletionQueryDto {
  @IsOptional() @IsUUID() after?: string;
  @IsOptional() @IsUUID() clinicId?: string;
  @IsOptional() @IsIn(['true', 'false']) archived?: 'true' | 'false';
}
export class PermanentDeletionDto {
  @IsString() @MinLength(1) @MaxLength(256) password!: string;
  @IsIn(['DELETE PERMANENTLY']) confirmation!: 'DELETE PERMANENTLY';
}
