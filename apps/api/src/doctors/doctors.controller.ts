import { LegacyClinicOnly } from '../tenancy/legacy-clinic-only.decorator.js';
import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Put,
} from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiForbiddenResponse,
  ApiOperation,
  ApiTags,
} from '@nestjs/swagger';

import type { AuthenticatedUser, Doctor } from '@clinic/contracts';

import { CurrentUser } from '../auth/current-user.decorator.js';
import { CurrentClinic } from '../tenancy/clinic-context.decorator.js';
import type { ClinicContext } from '../tenancy/clinic-context.types.js';
import {
  RequireBodyPermissions,
  RequireClinicPermissions,
} from '../tenancy/required-permissions.decorator.js';
import { DoctorsService } from './doctors.service.js';
import { CreateDoctorDto } from './dto/create-doctor.dto.js';
import { ReplaceDoctorServicesDto } from './dto/replace-doctor-services.dto.js';
import { UpdateDoctorDto } from './dto/update-doctor.dto.js';
import { UpdateDoctorBookingModeDto } from './dto/update-doctor-booking-mode.dto.js';

@ApiBearerAuth()
@ApiTags('doctors')
@LegacyClinicOnly()
@Controller({ path: 'doctors', version: '1' })
export class DoctorsController {
  constructor(private readonly doctors: DoctorsService) {}

  @Get()
  @RequireClinicPermissions('DOCTOR_READ')
  list(@CurrentClinic() clinic: ClinicContext): Promise<Doctor[]> {
    return this.doctors.list(clinic.clinicId);
  }

  @Post()
  @RequireClinicPermissions('DOCTOR_WRITE')
  @RequireBodyPermissions({
    scheduleMode: 'SCHEDULE_WRITE',
    serviceIds: 'SERVICE_WRITE',
  })
  @ApiOperation({ summary: 'Create a doctor in the current clinic' })
  create(
    @CurrentClinic() clinic: ClinicContext,
    @CurrentUser() user: AuthenticatedUser,
    @Body() input: CreateDoctorDto,
  ): Promise<Doctor> {
    return this.doctors.create(clinic.clinicId, user.id, input);
  }

  @Get(':id')
  @RequireClinicPermissions('DOCTOR_READ')
  get(
    @CurrentClinic() clinic: ClinicContext,
    @Param('id', new ParseUUIDPipe()) doctorId: string,
  ): Promise<Doctor> {
    return this.doctors.get(clinic.clinicId, doctorId);
  }

  @Patch(':id')
  @RequireClinicPermissions('DOCTOR_WRITE')
  @RequireBodyPermissions({ scheduleMode: 'SCHEDULE_WRITE' })
  @ApiForbiddenResponse({
    description:
      'FORBIDDEN: requires DOCTOR_WRITE and additionally SCHEDULE_WRITE whenever scheduleMode is supplied. Plan access is also required.',
  })
  update(
    @CurrentClinic() clinic: ClinicContext,
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', new ParseUUIDPipe()) doctorId: string,
    @Body() input: UpdateDoctorDto,
  ): Promise<Doctor> {
    return this.doctors.update(clinic.clinicId, doctorId, user.id, input);
  }

  @Put(':id/services')
  @RequireClinicPermissions('DOCTOR_WRITE', 'SERVICE_WRITE')
  @ApiOperation({ summary: 'Atomically replace doctor service assignments' })
  replaceServices(
    @CurrentClinic() clinic: ClinicContext,
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', new ParseUUIDPipe()) doctorId: string,
    @Body() input: ReplaceDoctorServicesDto,
  ): Promise<Doctor> {
    return this.doctors.replaceServices(
      clinic.clinicId,
      doctorId,
      user.id,
      input,
    );
  }

  @Patch(':id/booking-mode')
  @RequireClinicPermissions('DOCTOR_WRITE')
  @ApiOperation({ summary: 'Change a doctor booking mode when safely idle' })
  updateBookingMode(
    @CurrentClinic() clinic: ClinicContext,
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', new ParseUUIDPipe()) doctorId: string,
    @Body() input: UpdateDoctorBookingModeDto,
  ): Promise<Doctor> {
    return this.doctors.updateBookingMode(
      clinic.clinicId,
      doctorId,
      user.id,
      input,
    );
  }

  @Delete(':id')
  @RequireClinicPermissions('DOCTOR_WRITE')
  @ApiOperation({ summary: 'Deactivate a doctor without deleting history' })
  deactivate(
    @CurrentClinic() clinic: ClinicContext,
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', new ParseUUIDPipe()) doctorId: string,
  ): Promise<Doctor> {
    return this.doctors.deactivate(clinic.clinicId, doctorId, user.id);
  }
}
