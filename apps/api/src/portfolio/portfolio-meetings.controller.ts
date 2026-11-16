import {
  Body,
  Controller,
  ForbiddenException,
  Get,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { CurrentClinic } from '../tenancy/clinic-context.decorator.js';
import type { ClinicContext } from '../tenancy/clinic-context.types.js';
import { RequireClinicPermissions } from '../tenancy/required-permissions.decorator.js';
import { PortfolioMeetingsService } from './portfolio-meetings.service.js';
import { PortfolioMeetingNotificationService } from './portfolio-meeting-notification.service.js';

@ApiBearerAuth()
@ApiTags('portfolio-meetings')
@Controller({ path: 'business/current/meetings', version: '1' })
export class PortfolioMeetingsController {
  constructor(
    private readonly meetings: PortfolioMeetingsService,
    private readonly notifications: PortfolioMeetingNotificationService,
  ) {}

  @Get()
  @RequireClinicPermissions('CLINIC_READ')
  @ApiOperation({
    summary: 'List meetings for the authenticated business only',
  })
  async list(@CurrentClinic() clinic: ClinicContext, @Query() query: unknown) {
    const meetings = await this.meetings.list(clinic.clinicId, query);
    if (clinic.role === 'OWNER' && !clinic.readOnlySupport) return meetings;
    return meetings.map((meeting) => ({
      ...meeting,
      customerEmail: null,
      purpose: null,
    }));
  }

  @Get('slots')
  @RequireClinicPermissions('CLINIC_READ')
  @ApiOperation({
    summary: 'Get available UTC start times for a meeting type and local date',
  })
  slots(
    @CurrentClinic() clinic: ClinicContext,
    @Query('meetingTypeId') meetingTypeId: string,
    @Query('date') date: string,
  ) {
    return this.meetings.slots(clinic.clinicId, { meetingTypeId, date });
  }

  @Post()
  @RequireClinicPermissions('CLINIC_UPDATE')
  @ApiOperation({
    summary: 'Create a meeting request on the one owner calendar',
  })
  request(@CurrentClinic() clinic: ClinicContext, @Body() input: unknown) {
    if (clinic.role !== 'OWNER') {
      throw new ForbiddenException(
        'Only the owner can create meetings from the workspace.',
      );
    }
    return this.meetings.request(clinic.clinicId, input);
  }

  @Post(':id/reschedule')
  @RequireClinicPermissions('CLINIC_UPDATE')
  @ApiOperation({
    summary:
      'Replace a future meeting with a confirmed time and invalidate its previous reminders',
  })
  async reschedule(
    @CurrentClinic() clinic: ClinicContext,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body() input: unknown,
  ) {
    const meeting = await this.meetings.reschedule(
      clinic.clinicId,
      clinic.role,
      id,
      input,
    );
    return {
      ...meeting,
      customerNotification: await this.notifications.notify(meeting),
    };
  }

  @Patch(':id/decision')
  @RequireClinicPermissions('CLINIC_UPDATE')
  @ApiOperation({ summary: 'Owner approves, rejects or cancels a meeting' })
  async decide(
    @CurrentClinic() clinic: ClinicContext,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body() input: unknown,
  ) {
    const { meeting, changed } = await this.meetings.decideWithTransition(
      clinic.clinicId,
      clinic.role,
      id,
      input,
    );
    if (!changed)
      return { ...meeting, customerNotification: { state: 'UNCHANGED' } };
    const customerNotification = await this.notifications.notify(meeting);
    return { ...meeting, customerNotification };
  }
}
