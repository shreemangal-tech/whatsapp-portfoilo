import {
  ArrayMaxSize,
  IsArray,
  IsBoolean,
  IsIn,
  IsOptional,
} from 'class-validator';

import type {
  TemplateParameterSource,
  TemplatePurpose,
} from '@clinic/contracts';

export class UpdateMessageTemplateDto {
  @IsOptional()
  @IsBoolean()
  isActive?: boolean;

  @IsOptional()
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
  parameterMappings?: TemplateParameterSource[];

  @IsOptional()
  @IsIn(['UNASSIGNED', 'APPOINTMENT_REMINDER', 'PATIENT_CONTACT'])
  purpose?: TemplatePurpose;
}
