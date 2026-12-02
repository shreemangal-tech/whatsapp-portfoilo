import {
  Body,
  Controller,
  Get,
  HttpCode,
  Post,
  Res,
  UseGuards,
} from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import type { Response } from 'express';

import type {
  AuthenticatedUser,
  AuthResponse,
  ChangePasswordResponse,
} from '@clinic/contracts';

import { AccessTokenGuard } from './access-token.guard.js';
import { REFRESH_COOKIE_NAME } from './auth.constants.js';
import { AuthService } from './auth.service.js';
import { CurrentSessionId, CurrentUser } from './current-user.decorator.js';
import { ChangePasswordDto } from './dto/change-password.dto.js';
import { LoginDto } from './dto/login.dto.js';
import {
  OwnerActivationConfirmDto,
  OwnerActivationRequestDto,
} from './dto/owner-activation.dto.js';
import {
  ForgotPasswordDto,
  ResetPasswordDto,
} from './dto/password-reset.dto.js';
import { OwnerActivationService } from './owner-activation.service.js';
import { PasswordResetService } from './password-reset.service.js';
import { AllowPasswordChangeRequired } from './password-change.decorator.js';
import { RefreshToken } from './refresh-token.decorator.js';

@ApiTags('auth')
@Controller({ path: 'auth', version: '1' })
export class AuthController {
  constructor(
    private readonly auth: AuthService,
    private readonly ownerActivation: OwnerActivationService,
    private readonly passwordReset: PasswordResetService,
  ) {}

  @Post('login')
  @HttpCode(200)
  @Throttle({ default: { limit: 5, ttl: 60_000 } })
  @ApiOperation({ summary: 'Authenticate a user and create a refresh session' })
  @ApiOkResponse({
    description: 'Authenticated; refresh token is set as a secure cookie.',
  })
  @ApiUnauthorizedResponse({ description: 'Credentials are invalid.' })
  async login(
    @Body() input: LoginDto,
    @Res({ passthrough: true }) response: Response,
  ): Promise<AuthResponse> {
    const result = await this.auth.login(input.identifier, input.password);
    this.setRefreshCookie(
      response,
      result.refreshToken,
      result.refreshExpiresAt,
    );
    return this.publicResult(result);
  }

  @Post('business/register')
  @HttpCode(202)
  @Throttle({ default: { limit: 3, ttl: 60_000 } })
  registerBusinessOwner(@Body() input: unknown) {
    return this.ownerActivation.register(input);
  }

  @Post('owner/activate/request')
  @HttpCode(202)
  @Throttle({ default: { limit: 3, ttl: 60_000 } })
  @ApiOperation({
    summary: 'Request or resend a Clinic Owner activation email',
  })
  requestOwnerActivation(@Body() input: OwnerActivationRequestDto) {
    return this.ownerActivation.request(input.email);
  }

  @Post('owner/activate/confirm')
  @HttpCode(200)
  @Throttle({ default: { limit: 5, ttl: 60_000 } })
  @ApiOperation({
    summary: 'Verify a Clinic Owner email and create its password',
  })
  confirmOwnerActivation(@Body() input: OwnerActivationConfirmDto) {
    return this.ownerActivation.confirm(input.token, input.password);
  }

  @Post('forgot-password')
  @HttpCode(202)
  @Throttle({ default: { limit: 3, ttl: 60_000 } })
  @ApiOperation({ summary: 'Request a Clinic Owner password reset email' })
  forgotPassword(@Body() input: ForgotPasswordDto) {
    return this.passwordReset.request(input.email);
  }

  @Post('reset-password')
  @HttpCode(200)
  @Throttle({ default: { limit: 5, ttl: 60_000 } })
  @ApiOperation({ summary: 'Set a new password with a password reset token' })
  resetPassword(@Body() input: ResetPasswordDto) {
    return this.passwordReset.reset(input.token, input.password);
  }

  @Post('change-password')
  @HttpCode(200)
  @UseGuards(AccessTokenGuard)
  @AllowPasswordChangeRequired()
  @ApiBearerAuth()
  @Throttle({ default: { limit: 5, ttl: 60_000 } })
  @ApiOperation({ summary: 'Replace a required temporary staff password' })
  changePassword(
    @CurrentUser() user: AuthenticatedUser,
    @CurrentSessionId() sessionId: string,
    @Body() input: ChangePasswordDto,
  ): Promise<ChangePasswordResponse> {
    return this.auth.changeRequiredPassword(user.id, sessionId, input.password);
  }

  @Post('refresh')
  @HttpCode(200)
  @Throttle({ default: { limit: 20, ttl: 60_000 } })
  @ApiOperation({
    summary: 'Rotate a refresh token and issue a new access token',
  })
  async refresh(
    @RefreshToken() refreshToken: string | undefined,
    @Res({ passthrough: true }) response: Response,
  ): Promise<AuthResponse> {
    const result = await this.auth.refresh(refreshToken);
    this.setRefreshCookie(
      response,
      result.refreshToken,
      result.refreshExpiresAt,
    );
    return this.publicResult(result);
  }

  @Post('logout')
  @HttpCode(204)
  @ApiOperation({ summary: 'Revoke the current refresh session' })
  async logout(
    @RefreshToken() refreshToken: string | undefined,
    @Res({ passthrough: true }) response: Response,
  ): Promise<void> {
    await this.auth.logout(refreshToken);
    response.clearCookie(REFRESH_COOKIE_NAME, this.cookieOptions());
  }

  @Get('me')
  @UseGuards(AccessTokenGuard)
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Return the currently authenticated user' })
  @ApiOkResponse({ description: 'Current authenticated user.' })
  me(@CurrentUser() user: AuthenticatedUser): AuthenticatedUser {
    return user;
  }

  private publicResult(
    result: Awaited<ReturnType<AuthService['login']>>,
  ): AuthResponse {
    return {
      accessToken: result.accessToken,
      expiresInSeconds: result.expiresInSeconds,
      user: result.user,
    };
  }

  private setRefreshCookie(
    response: Response,
    value: string,
    expires: Date,
  ): void {
    response.cookie(REFRESH_COOKIE_NAME, value, {
      ...this.cookieOptions(),
      expires,
    });
  }

  private cookieOptions() {
    return {
      httpOnly: true,
      path: '/api/v1/auth',
      sameSite: 'strict' as const,
      secure: process.env.NODE_ENV === 'production',
    };
  }
}
