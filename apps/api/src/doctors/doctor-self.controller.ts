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
  Query,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';

import type {
  Appointment,
  AuthenticatedUser,
  Doctor,
  DoctorSchedule,
  ScheduleException,
  TokenQueueSession,
  TokenQueueActionResult,
  TokenQueueEntry,
  TokenQueueSnapshot,
} from '@clinic/contracts';

import { AppointmentsService } from '../appointments/appointments.service.js';
import { CurrentUser } from '../auth/current-user.decorator.js';
import { RequireClinicFeatures } from '../entitlements/required-features.decorator.js';
import { SchedulesService } from '../schedules/schedules.service.js';
import { CreateScheduleExceptionDto } from '../schedules/dto/create-schedule-exception.dto.js';
import { ReplaceDoctorOwnScheduleDto } from '../schedules/dto/replace-doctor-own-schedule.dto.js';
import { CurrentClinic } from '../tenancy/clinic-context.decorator.js';
import type { ClinicContext } from '../tenancy/clinic-context.types.js';
import { TokenQueueService } from '../token-queue/token-queue.service.js';
import { AdvanceTokenQueueDto } from '../token-queue/dto/token-queue.dto.js';
import { CurrentDoctor } from './doctor-context.decorator.js';
import type { DoctorContext } from './doctor-context.types.js';
import {
  DoctorAppointmentListQueryDto,
  DoctorAppointmentTransitionDto,
  DoctorQueueListQueryDto,
} from './dto/doctor-self.dto.js';
import { DoctorsService } from './doctors.service.js';
import { RequireDoctorContext } from './required-doctor-context.decorator.js';

@ApiBearerAuth()
@ApiTags('doctor self-service')
@LegacyClinicOnly()
@Controller({ path: 'doctor/me', version: '1' })
@RequireDoctorContext()
export class DoctorSelfController {
  constructor(
    private readonly doctors: DoctorsService,
    private readonly appointments: AppointmentsService,
    private readonly schedules: SchedulesService,
    private readonly queues: TokenQueueService,
  ) {}

  @Get()
  @RequireClinicFeatures('doctor_availability')
  @ApiOperation({ summary: 'Resolve the signed-in Doctor profile' })
  profile(
    @CurrentClinic() clinic: ClinicContext,
    @CurrentDoctor() doctor: DoctorContext,
  ): Promise<Doctor> {
    return this.doctors.get(clinic.clinicId, doctor.doctorId);
  }

  @Get('appointments')
  @RequireClinicFeatures('appointments')
  appointmentsList(
    @CurrentClinic() clinic: ClinicContext,
    @CurrentDoctor() doctor: DoctorContext,
    @Query() query: DoctorAppointmentListQueryDto,
  ): Promise<Appointment[]> {
    return this.appointments.list(clinic.clinicId, {
      ...(query.cursor === undefined ? {} : { cursor: query.cursor }),
      ...(query.dateFrom === undefined ? {} : { dateFrom: query.dateFrom }),
      ...(query.dateTo === undefined ? {} : { dateTo: query.dateTo }),
      doctorId: doctor.doctorId,
      limit: query.limit,
      ...(query.search === undefined ? {} : { search: query.search }),
      ...(query.status === undefined ? {} : { status: query.status }),
    });
  }

  @Post('appointments/:id/transition')
  @RequireClinicFeatures('appointments')
  @ApiOperation({
    summary:
      'Complete or mark no-show on an appointment assigned to this Doctor',
  })
  transitionAppointment(
    @CurrentClinic() clinic: ClinicContext,
    @CurrentDoctor() doctor: DoctorContext,
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', new ParseUUIDPipe()) appointmentId: string,
    @Body() input: DoctorAppointmentTransitionDto,
  ): Promise<Appointment> {
    return this.appointments.transitionForDoctor(
      clinic.clinicId,
      appointmentId,
      doctor.doctorId,
      user.id,
      input.status,
    );
  }

  @Get('schedule')
  @RequireClinicFeatures('doctor_availability')
  schedule(
    @CurrentClinic() clinic: ClinicContext,
    @CurrentDoctor() doctor: DoctorContext,
  ): Promise<DoctorSchedule> {
    return this.schedules.get(clinic.clinicId, doctor.doctorId);
  }

  @Put('schedule')
  @RequireClinicFeatures('doctor_availability')
  replaceSchedule(
    @CurrentClinic() clinic: ClinicContext,
    @CurrentDoctor() doctor: DoctorContext,
    @CurrentUser() user: AuthenticatedUser,
    @Body() input: ReplaceDoctorOwnScheduleDto,
  ): Promise<DoctorSchedule> {
    return this.schedules.replaceForDoctor(
      clinic.clinicId,
      doctor.doctorId,
      user.id,
      {
        breaks: input.breaks,
        weeklySchedules: input.weeklySchedules,
      },
    );
  }

  @Post('exceptions')
  @RequireClinicFeatures('doctor_availability')
  createException(
    @CurrentClinic() clinic: ClinicContext,
    @CurrentDoctor() doctor: DoctorContext,
    @CurrentUser() user: AuthenticatedUser,
    @Body() input: CreateScheduleExceptionDto,
  ): Promise<ScheduleException> {
    return this.schedules.createException(
      clinic.clinicId,
      doctor.doctorId,
      user.id,
      input,
    );
  }

  @Delete('exceptions/:exceptionId')
  @HttpCode(204)
  @RequireClinicFeatures('doctor_availability')
  async deleteException(
    @CurrentClinic() clinic: ClinicContext,
    @CurrentDoctor() doctor: DoctorContext,
    @CurrentUser() user: AuthenticatedUser,
    @Param('exceptionId', new ParseUUIDPipe()) exceptionId: string,
  ): Promise<void> {
    await this.schedules.deleteException(
      clinic.clinicId,
      doctor.doctorId,
      exceptionId,
      user.id,
    );
  }

  @Get('queue')
  @RequireClinicFeatures('token_queue')
  queue(
    @CurrentClinic() clinic: ClinicContext,
    @CurrentDoctor() doctor: DoctorContext,
    @Query() query: DoctorQueueListQueryDto,
  ): Promise<TokenQueueSession[]> {
    return this.queues.listSessions(clinic.clinicId, {
      doctorId: doctor.doctorId,
      localDate: query.localDate,
    });
  }

  @Get('queue/:id')
  @RequireClinicFeatures('token_queue')
  async queueSnapshot(
    @CurrentClinic() clinic: ClinicContext,
    @CurrentDoctor() doctor: DoctorContext,
    @Param('id', new ParseUUIDPipe()) queueSessionId: string,
  ): Promise<TokenQueueSnapshot> {
    return this.queues.snapshot(
      clinic.clinicId,
      queueSessionId,
      doctor.doctorId,
    );
  }

  @Post('queue/:id/call-first')
  @RequireClinicFeatures('token_queue')
  async callFirst(
    @CurrentClinic() clinic: ClinicContext,
    @CurrentDoctor() doctor: DoctorContext,
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', new ParseUUIDPipe()) queueSessionId: string,
  ): Promise<TokenQueueEntry | null> {
    return this.queues.callFirstForStaff(
      clinic.clinicId,
      queueSessionId,
      user.id,
      doctor.doctorId,
    );
  }

  @Post('queue/:id/complete-next')
  @RequireClinicFeatures('token_queue')
  async completeAndNext(
    @CurrentClinic() clinic: ClinicContext,
    @CurrentDoctor() doctor: DoctorContext,
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', new ParseUUIDPipe()) queueSessionId: string,
    @Body() input: AdvanceTokenQueueDto,
  ): Promise<TokenQueueActionResult> {
    return this.queues.completeAndNextForStaff(
      clinic.clinicId,
      queueSessionId,
      input.expectedCurrentEntryId,
      user.id,
      doctor.doctorId,
    );
  }

  @Post('queue/:id/no-show-next')
  @RequireClinicFeatures('token_queue')
  async noShowAndNext(
    @CurrentClinic() clinic: ClinicContext,
    @CurrentDoctor() doctor: DoctorContext,
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', new ParseUUIDPipe()) queueSessionId: string,
    @Body() input: AdvanceTokenQueueDto,
  ): Promise<TokenQueueActionResult> {
    return this.queues.noShowAndNextForStaff(
      clinic.clinicId,
      queueSessionId,
      input.expectedCurrentEntryId,
      user.id,
      doctor.doctorId,
    );
  }

  @Post('queue/:id/close')
  @RequireClinicFeatures('token_queue')
  async closeQueue(
    @CurrentClinic() clinic: ClinicContext,
    @CurrentDoctor() doctor: DoctorContext,
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', new ParseUUIDPipe()) queueSessionId: string,
  ): Promise<TokenQueueSession> {
    return this.queues.closeSessionForStaff(
      clinic.clinicId,
      queueSessionId,
      user.id,
      doctor.doctorId,
    );
  }
}
