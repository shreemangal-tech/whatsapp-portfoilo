import {
  Body,
  Controller,
  Get,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
} from '@nestjs/common';
import { ApiBadRequestResponse, ApiBearerAuth, ApiTags } from '@nestjs/swagger';

import type { AuthenticatedUser, PlatformPlan } from '@clinic/contracts';

import { CurrentUser } from '../auth/current-user.decorator.js';
import { CreatePlanDto, UpdatePlanDto } from '../plans/dto/plan.dto.js';
import { PlanService } from '../plans/plan.service.js';
import { RequirePlatformOwner } from './require-platform-owner.decorator.js';

@ApiBearerAuth()
@ApiTags('platform plans')
@Controller({ path: 'platform/plans', version: '1' })
@RequirePlatformOwner()
export class PlatformPlansController {
  constructor(private readonly plans: PlanService) {}

  @Get()
  list(): Promise<PlatformPlan[]> {
    return this.plans.list();
  }

  @Post()
  @ApiBadRequestResponse({
    description:
      'PLAN_FEATURE_DEPENDENCIES_MISSING: selected modules require additional features; response includes missingFeatures.',
  })
  create(
    @CurrentUser() user: AuthenticatedUser,
    @Body() input: CreatePlanDto,
  ): Promise<PlatformPlan> {
    return this.plans.create(user.id, input);
  }

  @Patch(':planId')
  @ApiBadRequestResponse({
    description:
      'PLAN_FEATURE_DEPENDENCIES_MISSING: a supplied feature set must include its dependencies. Assigned plans remain immutable.',
  })
  update(
    @CurrentUser() user: AuthenticatedUser,
    @Param('planId', new ParseUUIDPipe()) planId: string,
    @Body() input: UpdatePlanDto,
  ): Promise<PlatformPlan> {
    return this.plans.update(planId, user.id, input);
  }

  @Post(':planId/archive')
  archive(
    @CurrentUser() user: AuthenticatedUser,
    @Param('planId', new ParseUUIDPipe()) planId: string,
  ): Promise<PlatformPlan> {
    return this.plans.archive(planId, user.id);
  }
}
