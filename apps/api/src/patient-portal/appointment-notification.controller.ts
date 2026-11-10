import { LegacyClinicOnly } from '../tenancy/legacy-clinic-only.decorator.js';
import { Controller, Get, Param, ParseUUIDPipe, Post } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';

import type {
  AppointmentNotificationDispatch,
  AppointmentNotificationStatus,
  AuthenticatedUser,
} from '@clinic/contracts';

import { CurrentUser } from '../auth/current-user.decorator.js';
import { CurrentClinic } from '../tenancy/clinic-context.decorator.js';
import type { ClinicContext } from '../tenancy/clinic-context.types.js';
import { RequireClinicPermissions } from '../tenancy/required-permissions.decorator.js';
import { AppointmentNotificationService } from './appointment-notification.service.js';

@ApiBearerAuth()
@ApiTags('appointment notifications')
@LegacyClinicOnly()
@Controller({ path: 'appointments', version: '1' })
export class AppointmentNotificationController {
  constructor(private readonly notifications: AppointmentNotificationService) {}

  @Get(':id/notification')
  @RequireClinicPermissions('APPOINTMENT_READ')
  status(
    @CurrentClinic() clinic: ClinicContext,
    @Param('id', new ParseUUIDPipe()) appointmentId: string,
  ): Promise<AppointmentNotificationStatus | null> {
    return this.notifications.latestStatus(clinic.clinicId, appointmentId);
  }

  @Post(':id/send-new-link')
  @RequireClinicPermissions('APPOINTMENT_WRITE')
  sendNewLink(
    @CurrentClinic() clinic: ClinicContext,
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', new ParseUUIDPipe()) appointmentId: string,
  ): Promise<AppointmentNotificationDispatch> {
    return this.notifications.sendNewLink(
      clinic.clinicId,
      appointmentId,
      user.id,
    );
  }
}
