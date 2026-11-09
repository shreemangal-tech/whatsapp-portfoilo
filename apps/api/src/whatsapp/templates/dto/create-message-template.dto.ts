import {
  ArrayMaxSize,
  IsArray,
  IsIn,
  IsOptional,
  IsString,
  Matches,
  MaxLength,
  MinLength,
} from 'class-validator';

import type { CreateMessageTemplate } from '@clinic/contracts';
import type { TemplateParameterSource } from '@clinic/contracts';

export class CreateMessageTemplateDto implements CreateMessageTemplate {
  @IsString()
  @MinLength(1)
  @MaxLength(1024)
  bodyText!: string;

  @IsIn(['UTILITY'])
  category = 'UTILITY' as const;

  @IsArray()
  @ArrayMaxSize(10)
  @IsString({ each: true })
  exampleValues!: string[];

  @IsOptional()
  @IsString()
  @MinLength(1)
  @MaxLength(60)
  footerText?: string;

  @IsString()
  @Matches(/^[a-z]{2,3}(?:_[A-Z]{2})?$/)
  languageCode!: string;

  @IsString()
  @Matches(/^[a-z0-9_]{1,512}$/)
  name!: string;

  @IsArray()
  @ArrayMaxSize(10)
  @IsIn(
    [
      'PATIENT_NAME',
      'APPOINTMENT_LOCAL_DATETIME',
      'DOCTOR_NAME',
      'CLINIC_NAME',
      'BOOKING_REFERENCE',
    ],
    { each: true },
  )
  parameterMappings: TemplateParameterSource[] = [];

  @IsIn(['UNASSIGNED', 'APPOINTMENT_REMINDER', 'PATIENT_CONTACT'])
  purpose = 'UNASSIGNED' as const;
}
