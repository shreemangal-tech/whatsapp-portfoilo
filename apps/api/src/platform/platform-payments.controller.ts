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

import type {
  AuthenticatedUser,
  OfflinePayment,
  OfflinePaymentList,
} from '@clinic/contracts';

import { CurrentUser } from '../auth/current-user.decorator.js';
import {
  CreateOfflinePaymentDto,
  ListOfflinePaymentsQueryDto,
} from '../payments/dto/payment.dto.js';
import { PaymentService } from '../payments/payment.service.js';
import { RequirePlatformOwner } from './require-platform-owner.decorator.js';

@ApiBearerAuth()
@ApiTags('platform payments')
@Controller({ path: 'platform', version: '1' })
@RequirePlatformOwner()
export class PlatformPaymentsController {
  constructor(private readonly payments: PaymentService) {}

  @Get('payments')
  list(
    @Query() query: ListOfflinePaymentsQueryDto,
  ): Promise<OfflinePaymentList> {
    return this.payments.list(query);
  }

  @Get('payments/:paymentId')
  get(
    @Param('paymentId', new ParseUUIDPipe()) paymentId: string,
  ): Promise<OfflinePayment> {
    return this.payments.get(paymentId);
  }

  @Post('clinics/:clinicId/payments')
  create(
    @CurrentUser() user: AuthenticatedUser,
    @Param('clinicId', new ParseUUIDPipe()) clinicId: string,
    @Body() input: CreateOfflinePaymentDto,
  ): Promise<OfflinePayment> {
    return this.payments.create(clinicId, user.id, input);
  }
}
