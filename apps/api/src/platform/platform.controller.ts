import {
  Body,
  Controller,
  Get,
  Headers,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
} from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';

import type {
  AuthenticatedUser,
  EmbeddedSignupSession,
  OwnerInvitation,
  PlatformClinic,
  ProviderMessageOption,
  ProviderMessageRefresh,
  ProvisionedClinic,
  WhatsappConnection,
} from '@clinic/contracts';

import { CurrentUser } from '../auth/current-user.decorator.js';
import {
  BootstrapPlatformOwnerDto,
  CompleteEmbeddedSignupDto,
  ProvisionClinicDto,
  UpdateOwnerInvitationEmailDto,
  UpdatePlatformClinicStatusDto,
} from './dto/platform.dto.js';
import { PlatformService } from './platform.service.js';
import { RequirePlatformOwner } from './require-platform-owner.decorator.js';

@ApiTags('platform')
@Controller({ path: 'platform', version: '1' })
export class PlatformController {
  constructor(private readonly platform: PlatformService) {}

  @Post('bootstrap')
  bootstrap(
    @Headers('x-platform-bootstrap-token') token: string | undefined,
    @Body() input: BootstrapPlatformOwnerDto,
  ): Promise<{ userId: string }> {
    return this.platform.bootstrap(token, input);
  }

  @Get('clinics')
  @ApiBearerAuth()
  @RequirePlatformOwner()
  listClinics(): Promise<PlatformClinic[]> {
    return this.platform.listClinics();
  }

  @Patch('clinics/:clinicId/status')
  @ApiBearerAuth()
  @RequirePlatformOwner()
  updateClinicStatus(
    @CurrentUser() user: AuthenticatedUser,
    @Param('clinicId', new ParseUUIDPipe()) clinicId: string,
    @Body() input: UpdatePlatformClinicStatusDto,
  ): Promise<PlatformClinic> {
    return this.platform.updateClinicStatus(clinicId, user.id, input);
  }

  @Post('clinics')
  @ApiBearerAuth()
  @RequirePlatformOwner()
  provisionClinic(
    @CurrentUser() user: AuthenticatedUser,
    @Body() input: ProvisionClinicDto,
  ): Promise<ProvisionedClinic> {
    return this.platform.provisionClinic(user.id, input);
  }

  @Post('businesses')
  @RequirePlatformOwner()
  provisionBusiness(
    @CurrentUser() user: AuthenticatedUser,
    @Body() input: ProvisionClinicDto,
  ): Promise<ProvisionedClinic> {
    return this.platform.provisionClinic(user.id, input, true);
  }

  @Post('clinics/:clinicId/owner-invitation/resend')
  @ApiBearerAuth()
  @RequirePlatformOwner()
  resendOwnerInvitation(
    @CurrentUser() user: AuthenticatedUser,
    @Param('clinicId', new ParseUUIDPipe()) clinicId: string,
  ): Promise<OwnerInvitation> {
    return this.platform.resendOwnerInvitation(clinicId, user.id);
  }

  @Patch('clinics/:clinicId/owner-invitation')
  @ApiBearerAuth()
  @RequirePlatformOwner()
  updateOwnerInvitationEmail(
    @CurrentUser() user: AuthenticatedUser,
    @Param('clinicId', new ParseUUIDPipe()) clinicId: string,
    @Body() input: UpdateOwnerInvitationEmailDto,
  ): Promise<OwnerInvitation> {
    return this.platform.updateOwnerInvitationEmail(clinicId, user.id, input);
  }

  @Post('clinics/:clinicId/whatsapp/signup-session')
  @ApiBearerAuth()
  @RequirePlatformOwner()
  createSignupSession(
    @CurrentUser() user: AuthenticatedUser,
    @Param('clinicId', new ParseUUIDPipe()) clinicId: string,
  ): Promise<EmbeddedSignupSession> {
    return this.platform.createSignupSession(clinicId, user.id);
  }

  @Get('clinics/:clinicId/whatsapp/message-options')
  @ApiBearerAuth()
  @RequirePlatformOwner()
  listClinicMessageOptions(
    @Param('clinicId', new ParseUUIDPipe()) clinicId: string,
  ): Promise<ProviderMessageOption[]> {
    return this.platform.listClinicMessageOptions(clinicId);
  }

  @Post('clinics/:clinicId/whatsapp/message-options/:optionId/setup')
  @ApiBearerAuth()
  @RequirePlatformOwner()
  setupClinicMessageOption(
    @CurrentUser() user: AuthenticatedUser,
    @Param('clinicId', new ParseUUIDPipe()) clinicId: string,
    @Param('optionId', new ParseUUIDPipe()) optionId: string,
  ): Promise<ProviderMessageOption> {
    return this.platform.setupClinicMessageOption(clinicId, optionId, user.id);
  }

  @Post('clinics/:clinicId/whatsapp/message-options/refresh')
  @ApiBearerAuth()
  @RequirePlatformOwner()
  refreshClinicMessageOptions(
    @CurrentUser() user: AuthenticatedUser,
    @Param('clinicId', new ParseUUIDPipe()) clinicId: string,
  ): Promise<ProviderMessageRefresh> {
    return this.platform.refreshClinicMessageOptions(clinicId, user.id);
  }

  @Post('clinics/:clinicId/whatsapp/complete-signup')
  @ApiBearerAuth()
  @RequirePlatformOwner()
  completeSignup(
    @CurrentUser() user: AuthenticatedUser,
    @Param('clinicId', new ParseUUIDPipe()) clinicId: string,
    @Body() input: CompleteEmbeddedSignupDto,
  ): Promise<WhatsappConnection> {
    return this.platform.completeSignup(clinicId, user.id, input);
  }
}
