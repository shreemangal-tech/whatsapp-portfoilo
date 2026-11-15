import {
  BadRequestException,
  Body,
  Controller,
  Get,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Put,
  Query,
} from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import type {
  AuthenticatedUser,
  BusinessPayment,
  BusinessPlan,
  BusinessSubscription,
} from '@clinic/contracts';
import { CurrentUser } from '../auth/current-user.decorator.js';
import { RequirePlatformOwner } from '../platform/require-platform-owner.decorator.js';
import { BusinessCommerceService } from './business-commerce.service.js';

@ApiBearerAuth()
@ApiTags('portfolio business commerce')
@Controller({ path: 'platform', version: '1' })
@RequirePlatformOwner()
export class BusinessCommerceController {
  constructor(private readonly commerce: BusinessCommerceService) {}

  @Get('business-plans')
  plans(): Promise<BusinessPlan[]> {
    return this.commerce.plans();
  }

  @Post('business-plans')
  createPlan(
    @CurrentUser() user: AuthenticatedUser,
    @Body() body: unknown,
  ): Promise<BusinessPlan> {
    return this.commerce.createPlan(user.id, body);
  }

  @Patch('business-plans/:id')
  updatePlan(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body() body: unknown,
  ): Promise<BusinessPlan> {
    return this.commerce.updatePlan(id, user.id, body);
  }

  @Post('business-plans/:id/archive')
  archivePlan(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', new ParseUUIDPipe()) id: string,
  ): Promise<BusinessPlan> {
    return this.commerce.archivePlan(id, user.id);
  }

  @Get('business-subscriptions')
  subscriptions(): Promise<BusinessSubscription[]> {
    return this.commerce.subscriptions();
  }

  @Put('businesses/:businessId/subscription')
  saveSubscription(
    @CurrentUser() user: AuthenticatedUser,
    @Param('businessId', new ParseUUIDPipe()) businessId: string,
    @Body() body: unknown,
  ): Promise<BusinessSubscription> {
    return this.commerce.saveSubscription(businessId, user.id, body);
  }

  @Get('business-payments')
  payments(
    @Query('businessId') businessId?: string,
  ): Promise<BusinessPayment[]> {
    if (
      businessId &&
      !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(
        businessId,
      )
    ) {
      // Query is optional, but must never accept arbitrary filter strings.
      throw new BadRequestException('Invalid businessId filter.');
    }
    return this.commerce.payments(businessId);
  }

  @Post('businesses/:businessId/payments')
  recordPayment(
    @CurrentUser() user: AuthenticatedUser,
    @Param('businessId', new ParseUUIDPipe()) businessId: string,
    @Body() body: unknown,
  ): Promise<BusinessPayment> {
    return this.commerce.recordPayment(businessId, user.id, body);
  }
}
