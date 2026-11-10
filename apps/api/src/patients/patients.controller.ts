import { LegacyClinicOnly } from '../tenancy/legacy-clinic-only.decorator.js';
import {
  Body,
  Controller,
  Get,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
} from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';

import type {
  AuthenticatedUser,
  PatientDetail,
  PatientSummary,
} from '@clinic/contracts';

import { CurrentUser } from '../auth/current-user.decorator.js';
import { CurrentClinic } from '../tenancy/clinic-context.decorator.js';
import type { ClinicContext } from '../tenancy/clinic-context.types.js';
import { RequireClinicPermissions } from '../tenancy/required-permissions.decorator.js';
import { CreatePatientDto } from './dto/create-patient.dto.js';
import { PatientQueryDto } from './dto/patient-query.dto.js';
import { PatientsService } from './patients.service.js';

@ApiBearerAuth()
@ApiTags('patients')
@LegacyClinicOnly()
@Controller({ path: 'patients', version: '1' })
export class PatientsController {
  constructor(private readonly patients: PatientsService) {}

  @Get()
  @RequireClinicPermissions('PATIENT_READ')
  list(
    @CurrentClinic() clinic: ClinicContext,
    @Query() query: PatientQueryDto,
  ): Promise<PatientSummary[]> {
    return this.patients.list(clinic.clinicId, query.search);
  }

  @Post()
  @RequireClinicPermissions('PATIENT_WRITE')
  create(
    @CurrentClinic() clinic: ClinicContext,
    @CurrentUser() user: AuthenticatedUser,
    @Body() input: CreatePatientDto,
  ): Promise<PatientSummary> {
    return this.patients.create(clinic.clinicId, user.id, input);
  }

  @Get(':id')
  @RequireClinicPermissions('PATIENT_READ')
  get(
    @CurrentClinic() clinic: ClinicContext,
    @Param('id', new ParseUUIDPipe()) patientId: string,
  ): Promise<PatientDetail> {
    return this.patients.get(clinic.clinicId, patientId);
  }
}
