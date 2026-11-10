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
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';

import type {
  AuthenticatedUser,
  TokenQueueAvailability,
  TokenQueueActionResult,
  TokenQueueBookingResult,
  TokenQueueEntry,
  TokenQueueSnapshot,
  TokenQueueSession,
} from '@clinic/contracts';

import { CurrentUser } from '../auth/current-user.decorator.js';
import { CurrentClinic } from '../tenancy/clinic-context.decorator.js';
import type { ClinicContext } from '../tenancy/clinic-context.types.js';
import { RequireClinicPermissions } from '../tenancy/required-permissions.decorator.js';
import {
  AdvanceTokenQueueDto,
  CreateTokenQueueBookingDto,
  TokenQueueAvailabilityQueryDto,
  TokenQueueSessionListQueryDto,
} from './dto/token-queue.dto.js';
import { TokenQueueService } from './token-queue.service.js';

@ApiBearerAuth()
@ApiTags('token queue')
@LegacyClinicOnly()
@Controller({ path: 'token-queue', version: '1' })
export class TokenQueueController {
  constructor(private readonly queue: TokenQueueService) {}

  @Get('availability')
  @RequireClinicPermissions('TOKEN_QUEUE_READ')
  availability(
    @CurrentClinic() clinic: ClinicContext,
    @Query() query: TokenQueueAvailabilityQueryDto,
  ): Promise<TokenQueueAvailability> {
    return this.queue.availability(clinic.clinicId, query);
  }

  @Get('sessions')
  @RequireClinicPermissions('TOKEN_QUEUE_READ')
  listSessions(
    @CurrentClinic() clinic: ClinicContext,
    @Query() query: TokenQueueSessionListQueryDto,
  ): Promise<TokenQueueSession[]> {
    return this.queue.listSessions(clinic.clinicId, query);
  }

  @Post('bookings')
  @RequireClinicPermissions('TOKEN_QUEUE_WRITE', 'APPOINTMENT_WRITE')
  @ApiOperation({ summary: 'Create a reception token booking' })
  book(
    @CurrentClinic() clinic: ClinicContext,
    @CurrentUser() user: AuthenticatedUser,
    @Body() input: CreateTokenQueueBookingDto,
  ): Promise<TokenQueueBookingResult> {
    return this.queue.bookForStaff(clinic.clinicId, user.id, input);
  }

  @Get('sessions/:id')
  @RequireClinicPermissions('TOKEN_QUEUE_READ')
  snapshot(
    @CurrentClinic() clinic: ClinicContext,
    @Param('id', new ParseUUIDPipe()) queueSessionId: string,
  ): Promise<TokenQueueSnapshot> {
    return this.queue.snapshot(clinic.clinicId, queueSessionId);
  }

  @Post('sessions/:id/call-first')
  @RequireClinicPermissions('TOKEN_QUEUE_WRITE')
  callFirst(
    @CurrentClinic() clinic: ClinicContext,
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', new ParseUUIDPipe()) queueSessionId: string,
  ): Promise<TokenQueueEntry | null> {
    return this.queue.callFirstForStaff(
      clinic.clinicId,
      queueSessionId,
      user.id,
    );
  }

  @Post('sessions/:id/complete-next')
  @RequireClinicPermissions('TOKEN_QUEUE_WRITE')
  completeAndNext(
    @CurrentClinic() clinic: ClinicContext,
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', new ParseUUIDPipe()) queueSessionId: string,
    @Body() input: AdvanceTokenQueueDto,
  ): Promise<TokenQueueActionResult> {
    return this.queue.completeAndNextForStaff(
      clinic.clinicId,
      queueSessionId,
      input.expectedCurrentEntryId,
      user.id,
    );
  }

  @Post('sessions/:id/no-show-next')
  @RequireClinicPermissions('TOKEN_QUEUE_WRITE')
  noShowAndNext(
    @CurrentClinic() clinic: ClinicContext,
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', new ParseUUIDPipe()) queueSessionId: string,
    @Body() input: AdvanceTokenQueueDto,
  ): Promise<TokenQueueActionResult> {
    return this.queue.noShowAndNextForStaff(
      clinic.clinicId,
      queueSessionId,
      input.expectedCurrentEntryId,
      user.id,
    );
  }

  @Post('sessions/:id/close')
  @RequireClinicPermissions('TOKEN_QUEUE_WRITE')
  close(
    @CurrentClinic() clinic: ClinicContext,
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', new ParseUUIDPipe()) queueSessionId: string,
  ): Promise<TokenQueueSession> {
    return this.queue.closeSessionForStaff(
      clinic.clinicId,
      queueSessionId,
      user.id,
    );
  }
}
