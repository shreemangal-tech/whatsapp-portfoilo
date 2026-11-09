import { Transform } from 'class-transformer';
import {
  IsEmail,
  IsOptional,
  IsString,
  Matches,
  MaxLength,
  MinLength,
} from 'class-validator';

function trimStringValue({ value }: { value: unknown }): unknown {
  return typeof value === 'string' ? value.trim() : value;
}

function trimOptionalStringValue({ value }: { value: unknown }): unknown {
  if (typeof value !== 'string') return value;
  const trimmed = value.trim();
  return trimmed === '' ? undefined : trimmed;
}

export class CreatePatientDto {
  @Transform(trimStringValue)
  @IsString()
  @MinLength(1)
  @MaxLength(160)
  name!: string;

  @Transform(trimStringValue)
  @IsString()
  @Matches(/^\+[1-9]\d{7,14}$/, {
    message:
      'whatsappE164 must be an international number such as +919876543210',
  })
  whatsappE164!: string;

  @Transform(trimOptionalStringValue)
  @IsOptional()
  @IsEmail()
  @MaxLength(254)
  email?: string;
}
