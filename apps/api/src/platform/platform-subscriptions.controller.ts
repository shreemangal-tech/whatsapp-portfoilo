import {
  Body,
  Controller,
  Get,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
} from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';

import type { AuthenticatedUser, ClinicSubscription } from '@clinic/contracts';

import { CurrentUser } from '../auth/current-user.decorator.js';
import {
  CreateClinicSubscriptionDto,
  UpdateClinicSubscriptionDto,
} from '../subscriptions/dto/subscription.dto.js';
import { SubscriptionService } from '../subscriptions/subscription.service.js';
import { RequirePlatformOwner } from './require-platform-owner.decorator.js';

@ApiBearerAuth()
@ApiTags('platform subscriptions')
@Controller({ path: 'platform', version: '1' })
@RequirePlatformOwner()
export class PlatformSubscriptionsController {
  constructor(private readonly subscriptions: SubscriptionService) {}

  @Get('subscriptions')
  list(): Promise<ClinicSubscription[]> {
    return this.subscriptions.list();
  }

  @Get('clinics/:clinicId/subscription')
  getForClinic(
    @Param('clinicId', new ParseUUIDPipe()) clinicId: string,
  ): Promise<ClinicSubscription> {
    return this.subscriptions.getForClinic(clinicId);
  }

  @Post('clinics/:clinicId/subscription')
  create(
    @CurrentUser() user: AuthenticatedUser,
    @Param('clinicId', new ParseUUIDPipe()) clinicId: string,
    @Body() input: CreateClinicSubscriptionDto,
  ): Promise<ClinicSubscription> {
    return this.subscriptions.create(clinicId, user.id, input);
  }

  @Patch('clinics/:clinicId/subscription')
  update(
    @CurrentUser() user: AuthenticatedUser,
    @Param('clinicId', new ParseUUIDPipe()) clinicId: string,
    @Body() input: UpdateClinicSubscriptionDto,
  ): Promise<ClinicSubscription> {
    return this.subscriptions.update(clinicId, user.id, input);
  }
}
