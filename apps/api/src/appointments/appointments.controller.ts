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

import type { Appointment, AuthenticatedUser } from '@clinic/contracts';

import { CurrentUser } from '../auth/current-user.decorator.js';
import { CurrentClinic } from '../tenancy/clinic-context.decorator.js';
import type { ClinicContext } from '../tenancy/clinic-context.types.js';
import { RequireClinicPermissions } from '../tenancy/required-permissions.decorator.js';
import {
  AppointmentListQueryDto,
  CancelAppointmentDto,
  CreateAppointmentDto,
  RescheduleAppointmentDto,
} from './dto/appointment.dto.js';
import { AppointmentsService } from './appointments.service.js';

@ApiBearerAuth()
@ApiTags('appointments')
@LegacyClinicOnly()
@Controller({ path: 'appointments', version: '1' })
export class AppointmentsController {
  constructor(private readonly appointments: AppointmentsService) {}

  @Get()
  @RequireClinicPermissions('APPOINTMENT_READ')
  list(
    @CurrentClinic() clinic: ClinicContext,
    @Query() query: AppointmentListQueryDto,
  ): Promise<Appointment[]> {
    return this.appointments.list(clinic.clinicId, query);
  }

  @Post()
  @RequireClinicPermissions('APPOINTMENT_WRITE')
  create(
    @CurrentClinic() clinic: ClinicContext,
    @CurrentUser() user: AuthenticatedUser,
    @Body() input: CreateAppointmentDto,
  ): Promise<Appointment> {
    return this.appointments.create(clinic.clinicId, user.id, input);
  }

  @Get(':id')
  @RequireClinicPermissions('APPOINTMENT_READ')
  get(
    @CurrentClinic() clinic: ClinicContext,
    @Param('id', new ParseUUIDPipe()) appointmentId: string,
  ): Promise<Appointment> {
    return this.appointments.get(clinic.clinicId, appointmentId);
  }

  @Post(':id/reschedule')
  @RequireClinicPermissions('APPOINTMENT_WRITE')
  reschedule(
    @CurrentClinic() clinic: ClinicContext,
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', new ParseUUIDPipe()) appointmentId: string,
    @Body() input: RescheduleAppointmentDto,
  ): Promise<Appointment> {
    return this.appointments.reschedule(
      clinic.clinicId,
      appointmentId,
      user.id,
      input,
    );
  }

  @Post(':id/cancel')
  @RequireClinicPermissions('APPOINTMENT_WRITE')
  cancel(
    @CurrentClinic() clinic: ClinicContext,
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', new ParseUUIDPipe()) appointmentId: string,
    @Body() input: CancelAppointmentDto,
  ): Promise<Appointment> {
    return this.appointments.cancel(
      clinic.clinicId,
      appointmentId,
      user.id,
      input,
    );
  }

  @Post(':id/confirm')
  @RequireClinicPermissions('APPOINTMENT_WRITE')
  confirm(
    @CurrentClinic() clinic: ClinicContext,
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', new ParseUUIDPipe()) appointmentId: string,
  ): Promise<Appointment> {
    return this.appointments.transition(
      clinic.clinicId,
      appointmentId,
      user.id,
      'CONFIRMED',
    );
  }

  @Post(':id/complete')
  @RequireClinicPermissions('APPOINTMENT_WRITE')
  complete(
    @CurrentClinic() clinic: ClinicContext,
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', new ParseUUIDPipe()) appointmentId: string,
  ): Promise<Appointment> {
    return this.appointments.transition(
      clinic.clinicId,
      appointmentId,
      user.id,
      'COMPLETED',
    );
  }

  @Post(':id/no-show')
  @RequireClinicPermissions('APPOINTMENT_WRITE')
  noShow(
    @CurrentClinic() clinic: ClinicContext,
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', new ParseUUIDPipe()) appointmentId: string,
  ): Promise<Appointment> {
    return this.appointments.transition(
      clinic.clinicId,
      appointmentId,
      user.id,
      'NO_SHOW',
    );
  }
}
