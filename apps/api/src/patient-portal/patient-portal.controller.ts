import {
  Body,
  Controller,
  Get,
  Headers,
  HttpCode,
  Post,
  Query,
  Res,
} from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import type { Response } from 'express';

import type { PatientPortalAppointment } from '@clinic/contracts';
import type {
  PortalActionIntent,
  PortalCsrf,
  PortalMutationResult,
  PortalStepUp,
  PortalVerificationChallenge,
  PortalRescheduleOptions,
} from '@clinic/contracts';

import { PortalExchangeDto } from './dto/portal-exchange.dto.js';
import { PortalCommitDto } from './dto/portal-commit.dto.js';
import { PortalRescheduleOptionsDto } from './dto/portal-reschedule-options.dto.js';
import {
  PortalEmptyDto,
  PortalReschedulePrepareDto,
  PortalVerifyCodeDto,
} from './dto/portal-security.dto.js';
import { PORTAL_SESSION_COOKIE_NAME } from './patient-portal.constants.js';
import { PortalActionIntentService } from './portal-action-intent.service.js';
import { PortalAvailabilityService } from './portal-availability.service.js';
import { PortalMutationService } from './portal-mutation.service.js';
import { PortalSecurityService } from './portal-security.service.js';
import { PortalSessionService } from './portal-session.service.js';
import { PortalVerificationService } from './portal-verification.service.js';

@ApiTags('patient portal')
@Controller({ path: 'patient-portal', version: '1' })
export class PatientPortalController {
  constructor(
    private readonly sessions: PortalSessionService,
    private readonly security: PortalSecurityService,
    private readonly verification: PortalVerificationService,
    private readonly intents: PortalActionIntentService,
    private readonly mutations: PortalMutationService,
    private readonly availability: PortalAvailabilityService,
  ) {}

  @Post('exchange')
  @HttpCode(200)
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @ApiOperation({
    summary: 'Exchange an appointment-link grant for a browser session',
  })
  async exchange(
    @Body() input: PortalExchangeDto,
    @Res({ passthrough: true }) response: Response,
  ): Promise<PatientPortalAppointment> {
    const result = await this.sessions.exchange(input);
    response.cookie(PORTAL_SESSION_COOKIE_NAME, result.sessionToken, {
      expires: result.cookieExpiresAt,
      httpOnly: true,
      path: '/',
      sameSite: 'strict',
      secure: true,
    });
    return result.appointment;
  }

  @Get('reschedule/options')
  rescheduleOptions(
    @Query() query: PortalRescheduleOptionsDto,
    @Headers('cookie') cookie: string | undefined,
  ): Promise<PortalRescheduleOptions> {
    return this.availability.options(this.sessionToken(cookie), query);
  }

  @Get('appointment')
  appointment(
    @Headers('cookie') cookie: string | undefined,
  ): Promise<PatientPortalAppointment> {
    return this.sessions.read(this.sessionToken(cookie));
  }

  @Get('csrf')
  csrf(
    @Headers('cookie') cookie: string | undefined,
    @Headers('origin') origin: string | undefined,
  ): Promise<PortalCsrf> {
    return this.security.createCsrf(this.sessionToken(cookie), origin);
  }

  @Post('verification/request')
  @HttpCode(201)
  @Throttle({ default: { limit: 3, ttl: 15 * 60_000 } })
  requestCode(
    @Body() _input: PortalEmptyDto,
    @Headers('content-type') contentType: string | undefined,
    @Headers('cookie') cookie: string | undefined,
    @Headers('origin') origin: string | undefined,
    @Headers('x-portal-csrf') csrfToken: string | undefined,
  ): Promise<PortalVerificationChallenge> {
    return this.verification.requestCode({
      contentType,
      csrfToken,
      origin,
      sessionToken: this.sessionToken(cookie),
    });
  }

  @Post('verification/verify')
  @HttpCode(200)
  @Throttle({ default: { limit: 10, ttl: 15 * 60_000 } })
  verifyCode(
    @Body() input: PortalVerifyCodeDto,
    @Headers('content-type') contentType: string | undefined,
    @Headers('cookie') cookie: string | undefined,
    @Headers('origin') origin: string | undefined,
    @Headers('x-portal-csrf') csrfToken: string | undefined,
  ): Promise<PortalStepUp> {
    return this.verification.verify(input, {
      contentType,
      csrfToken,
      origin,
      sessionToken: this.sessionToken(cookie),
    });
  }

  @Post('actions/cancel/prepare')
  @HttpCode(201)
  prepareCancel(
    @Body() input: PortalEmptyDto,
    @Headers('content-type') contentType: string | undefined,
    @Headers('cookie') cookie: string | undefined,
    @Headers('origin') origin: string | undefined,
    @Headers('x-portal-csrf') csrfToken: string | undefined,
  ): Promise<PortalActionIntent> {
    return this.intents.prepareCancel(input, {
      contentType,
      csrfToken,
      origin,
      sessionToken: this.sessionToken(cookie),
    });
  }

  @Post('actions/reschedule/prepare')
  @HttpCode(201)
  prepareReschedule(
    @Body() input: PortalReschedulePrepareDto,
    @Headers('content-type') contentType: string | undefined,
    @Headers('cookie') cookie: string | undefined,
    @Headers('origin') origin: string | undefined,
    @Headers('x-portal-csrf') csrfToken: string | undefined,
  ): Promise<PortalActionIntent> {
    return this.intents.prepareReschedule(input, {
      contentType,
      csrfToken,
      origin,
      sessionToken: this.sessionToken(cookie),
    });
  }

  @Post('actions/cancel/commit')
  @HttpCode(200)
  commitCancel(
    @Body() input: PortalCommitDto,
    @Headers('content-type') contentType: string | undefined,
    @Headers('cookie') cookie: string | undefined,
    @Headers('idempotency-key') idempotencyKey: string | undefined,
    @Headers('origin') origin: string | undefined,
    @Headers('x-portal-csrf') csrfToken: string | undefined,
  ): Promise<PortalMutationResult> {
    return this.mutations.cancel(input, {
      contentType,
      csrfToken,
      idempotencyKey,
      origin,
      sessionToken: this.sessionToken(cookie),
    });
  }

  @Post('actions/reschedule/commit')
  @HttpCode(200)
  commitReschedule(
    @Body() input: PortalCommitDto,
    @Headers('content-type') contentType: string | undefined,
    @Headers('cookie') cookie: string | undefined,
    @Headers('idempotency-key') idempotencyKey: string | undefined,
    @Headers('origin') origin: string | undefined,
    @Headers('x-portal-csrf') csrfToken: string | undefined,
  ): Promise<PortalMutationResult> {
    return this.mutations.reschedule(input, {
      contentType,
      csrfToken,
      idempotencyKey,
      origin,
      sessionToken: this.sessionToken(cookie),
    });
  }

  @Post('logout')
  @HttpCode(204)
  async logout(
    @Body() _input: PortalEmptyDto,
    @Headers('content-type') contentType: string | undefined,
    @Headers('cookie') cookie: string | undefined,
    @Headers('origin') origin: string | undefined,
    @Headers('x-portal-csrf') csrfToken: string | undefined,
    @Res({ passthrough: true }) response: Response,
  ): Promise<void> {
    const sessionToken = this.sessionToken(cookie);
    await this.security.authorizeMutation({
      contentType,
      csrfToken,
      origin,
      requireStepUp: false,
      sessionToken,
    });
    await this.sessions.logout(sessionToken);
    response.clearCookie(PORTAL_SESSION_COOKIE_NAME, {
      httpOnly: true,
      path: '/',
      sameSite: 'strict',
      secure: true,
    });
  }

  private sessionToken(cookieHeader: string | undefined): string | undefined {
    if (cookieHeader === undefined) return undefined;
    for (const part of cookieHeader.split(';')) {
      const separator = part.indexOf('=');
      if (separator < 0) continue;
      const name = part.slice(0, separator).trim();
      if (name !== PORTAL_SESSION_COOKIE_NAME) continue;
      const value = part.slice(separator + 1).trim();
      return value === '' ? undefined : value;
    }
    return undefined;
  }
}
