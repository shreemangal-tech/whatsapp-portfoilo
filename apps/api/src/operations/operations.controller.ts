import {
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
  OperationalFailures,
  OperationalReplayResult,
  PayloadRetentionResult,
} from '@clinic/contracts';

import { CurrentUser } from '../auth/current-user.decorator.js';
import { RequireClinicFeatures } from '../entitlements/required-features.decorator.js';
import { CurrentClinic } from '../tenancy/clinic-context.decorator.js';
import type { ClinicContext } from '../tenancy/clinic-context.types.js';
import { RequireClinicPermissions } from '../tenancy/required-permissions.decorator.js';
import { FailureQueryDto } from './dto/failure-query.dto.js';
import { OperationsService } from './operations.service.js';
import { PayloadRetentionService } from './payload-retention.service.js';

@ApiBearerAuth()
@ApiTags('operations')
@Controller({ path: 'operations', version: '1' })
export class OperationsController {
  constructor(
    private readonly operations: OperationsService,
    private readonly retention: PayloadRetentionService,
  ) {}

  @Get('failures')
  @RequireClinicPermissions('DASHBOARD_READ')
  failures(
    @CurrentClinic() clinic: ClinicContext,
    @Query() query: FailureQueryDto,
  ): Promise<OperationalFailures> {
    return this.operations.failures(clinic.clinicId, query.limit);
  }

  @Post('webhooks/:id/replay')
  @RequireClinicPermissions('WHATSAPP_MANAGE')
  replayWebhook(
    @CurrentClinic() clinic: ClinicContext,
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', new ParseUUIDPipe()) id: string,
  ): Promise<OperationalReplayResult> {
    return this.operations.replayWebhook(clinic.clinicId, id, user.id);
  }

  @Post('messages/:id/replay')
  @RequireClinicPermissions('WHATSAPP_MANAGE')
  replayMessage(
    @CurrentClinic() clinic: ClinicContext,
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', new ParseUUIDPipe()) id: string,
  ): Promise<OperationalReplayResult> {
    return this.operations.replayMessage(clinic.clinicId, id, user.id);
  }

  @Post('reminders/:id/replay')
  @RequireClinicPermissions('WHATSAPP_MANAGE')
  @RequireClinicFeatures('reminders')
  replayReminder(
    @CurrentClinic() clinic: ClinicContext,
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', new ParseUUIDPipe()) id: string,
  ): Promise<OperationalReplayResult> {
    return this.operations.replayReminder(clinic.clinicId, id, user.id);
  }

  @Post('retention/run')
  @RequireClinicPermissions('WHATSAPP_MANAGE')
  runRetention(
    @CurrentClinic() clinic: ClinicContext,
  ): Promise<PayloadRetentionResult> {
    return this.retention.run(clinic.clinicId);
  }
}
