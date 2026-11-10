import { Body, Controller, Delete, Get, Post } from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiConflictResponse,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
} from '@nestjs/swagger';

import type {
  AuthenticatedUser,
  WhatsappConnection,
  WhatsappConnectionTestResult,
} from '@clinic/contracts';

import { CurrentUser } from '../../auth/current-user.decorator.js';
import { CurrentClinic } from '../../tenancy/clinic-context.decorator.js';
import type { ClinicContext } from '../../tenancy/clinic-context.types.js';
import { LegacyClinicOnly } from '../../tenancy/legacy-clinic-only.decorator.js';
import { RequireClinicPermissions } from '../../tenancy/required-permissions.decorator.js';
import { SaveWhatsappConnectionDto } from './dto/save-whatsapp-connection.dto.js';
import { TestWhatsappConnectionDto } from './dto/test-whatsapp-connection.dto.js';
import { UpdateWhatsappAccessTokenDto } from './dto/update-whatsapp-access-token.dto.js';
import { WhatsappConnectionService } from './whatsapp-connection.service.js';

@ApiBearerAuth()
@ApiTags('whatsapp')
@Controller({ path: 'whatsapp/connection', version: '1' })
export class WhatsappConnectionController {
  constructor(private readonly connections: WhatsappConnectionService) {}

  @Get()
  @RequireClinicPermissions('WHATSAPP_MANAGE')
  get(@CurrentClinic() clinic: ClinicContext): Promise<WhatsappConnection> {
    return this.connections.get(clinic.clinicId);
  }

  @Post()
  @RequireClinicPermissions('WHATSAPP_MANAGE')
  save(
    @CurrentClinic() clinic: ClinicContext,
    @CurrentUser() user: AuthenticatedUser,
    @Body() input: SaveWhatsappConnectionDto,
  ): Promise<WhatsappConnection> {
    return this.connections.save(clinic.clinicId, user.id, input);
  }

  @Post('access-token')
  @RequireClinicPermissions('WHATSAPP_MANAGE')
  updateAccessToken(
    @CurrentClinic() clinic: ClinicContext,
    @CurrentUser() user: AuthenticatedUser,
    @Body() input: UpdateWhatsappAccessTokenDto,
  ): Promise<WhatsappConnection> {
    return this.connections.updateAccessToken(clinic.clinicId, user.id, input);
  }

  @Post('test')
  @LegacyClinicOnly()
  @RequireClinicPermissions('WHATSAPP_MANAGE')
  test(
    @CurrentClinic() clinic: ClinicContext,
    @CurrentUser() user: AuthenticatedUser,
    @Body() input: TestWhatsappConnectionDto,
  ): Promise<WhatsappConnectionTestResult> {
    return this.connections.test(clinic.clinicId, user.id, input);
  }

  @Post('validate')
  @RequireClinicPermissions('WHATSAPP_MANAGE')
  validate(
    @CurrentClinic() clinic: ClinicContext,
    @CurrentUser() user: AuthenticatedUser,
  ): Promise<WhatsappConnection> {
    return this.connections.validate(clinic.clinicId, user.id);
  }

  @Post('subscribe')
  @RequireClinicPermissions('WHATSAPP_MANAGE')
  subscribe(
    @CurrentClinic() clinic: ClinicContext,
    @CurrentUser() user: AuthenticatedUser,
  ): Promise<WhatsappConnection> {
    return this.connections.subscribe(clinic.clinicId, user.id);
  }

  @Post('rotate-credentials')
  @RequireClinicPermissions('WHATSAPP_MANAGE')
  rotateCredentials(
    @CurrentClinic() clinic: ClinicContext,
    @CurrentUser() user: AuthenticatedUser,
  ): Promise<WhatsappConnection> {
    return this.connections.rotateCredentials(clinic.clinicId, user.id);
  }

  @Delete()
  @RequireClinicPermissions('WHATSAPP_MANAGE')
  @ApiOperation({
    summary: 'Unsubscribe and securely disable the clinic WhatsApp connection',
  })
  @ApiOkResponse({ description: 'The connection was safely disabled.' })
  @ApiConflictResponse({
    description: 'Meta did not confirm provider-side teardown.',
  })
  disconnect(
    @CurrentClinic() clinic: ClinicContext,
    @CurrentUser() user: AuthenticatedUser,
  ): Promise<WhatsappConnection> {
    return this.connections.disconnect(clinic.clinicId, user.id);
  }
}
