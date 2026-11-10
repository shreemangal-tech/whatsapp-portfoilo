import { LegacyClinicOnly } from '../tenancy/legacy-clinic-only.decorator.js';
import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Post,
  Put,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';

import type {
  AuthenticatedUser,
  DoctorSchedule,
  ScheduleException,
} from '@clinic/contracts';

import { CurrentUser } from '../auth/current-user.decorator.js';
import { CurrentClinic } from '../tenancy/clinic-context.decorator.js';
import type { ClinicContext } from '../tenancy/clinic-context.types.js';
import {
  RequireBodyPermissions,
  RequireClinicPermissions,
} from '../tenancy/required-permissions.decorator.js';
import { CreateScheduleExceptionDto } from './dto/create-schedule-exception.dto.js';
import { ReplaceDoctorScheduleDto } from './dto/replace-doctor-schedule.dto.js';
import { SchedulesService } from './schedules.service.js';

@ApiBearerAuth()
@ApiTags('schedules')
@LegacyClinicOnly()
@Controller({ path: 'doctors/:doctorId', version: '1' })
export class SchedulesController {
  constructor(private readonly schedules: SchedulesService) {}

  @Get('schedule')
  @RequireClinicPermissions('SCHEDULE_READ')
  get(
    @CurrentClinic() clinic: ClinicContext,
    @Param('doctorId', new ParseUUIDPipe()) doctorId: string,
  ): Promise<DoctorSchedule> {
    return this.schedules.get(clinic.clinicId, doctorId);
  }

  @Put('schedule')
  @RequireClinicPermissions('SCHEDULE_WRITE')
  @RequireBodyPermissions({ scheduleMode: 'DOCTOR_WRITE' })
  @ApiOperation({ summary: 'Atomically replace weekly hours and breaks' })
  replace(
    @CurrentClinic() clinic: ClinicContext,
    @CurrentUser() user: AuthenticatedUser,
    @Param('doctorId', new ParseUUIDPipe()) doctorId: string,
    @Body() input: ReplaceDoctorScheduleDto,
  ): Promise<DoctorSchedule> {
    if (input.scheduleMode === undefined) {
      return this.schedules.replaceForDoctor(
        clinic.clinicId,
        doctorId,
        user.id,
        {
          breaks: input.breaks,
          weeklySchedules: input.weeklySchedules,
        },
      );
    }
    return this.schedules.replace(clinic.clinicId, doctorId, user.id, {
      breaks: input.breaks,
      scheduleMode: input.scheduleMode,
      weeklySchedules: input.weeklySchedules,
    });
  }

  @Post('exceptions')
  @RequireClinicPermissions('SCHEDULE_WRITE')
  createException(
    @CurrentClinic() clinic: ClinicContext,
    @CurrentUser() user: AuthenticatedUser,
    @Param('doctorId', new ParseUUIDPipe()) doctorId: string,
    @Body() input: CreateScheduleExceptionDto,
  ): Promise<ScheduleException> {
    return this.schedules.createException(
      clinic.clinicId,
      doctorId,
      user.id,
      input,
    );
  }

  @Delete('exceptions/:exceptionId')
  @HttpCode(204)
  @RequireClinicPermissions('SCHEDULE_WRITE')
  async deleteException(
    @CurrentClinic() clinic: ClinicContext,
    @CurrentUser() user: AuthenticatedUser,
    @Param('doctorId', new ParseUUIDPipe()) doctorId: string,
    @Param('exceptionId', new ParseUUIDPipe()) exceptionId: string,
  ): Promise<void> {
    await this.schedules.deleteException(
      clinic.clinicId,
      doctorId,
      exceptionId,
      user.id,
    );
  }
}
