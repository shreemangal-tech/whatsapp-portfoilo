import { Body, Controller, ForbiddenException, Post } from '@nestjs/common';
import type { AuthenticatedUser } from '@clinic/contracts';

import { CurrentUser } from '../auth/current-user.decorator.js';
import { CurrentClinic } from '../tenancy/clinic-context.decorator.js';
import type { ClinicContext } from '../tenancy/clinic-context.types.js';
import { RequireClinicPermissions } from '../tenancy/required-permissions.decorator.js';
import { CompleteEmbeddedSignupDto } from './dto/platform.dto.js';
import { PlatformService } from './platform.service.js';

@Controller({ path: 'whatsapp/connection', version: '1' })
export class BusinessWhatsAppSignupController {
  constructor(private readonly platform: PlatformService) {}

  @Post('signup-session')
  @RequireClinicPermissions('WHATSAPP_MANAGE')
  begin(
    @CurrentClinic() clinic: ClinicContext,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    this.requireBusinessOwner(clinic);
    return this.platform.createSignupSession(clinic.clinicId, user.id);
  }

  @Post('complete-signup')
  @RequireClinicPermissions('WHATSAPP_MANAGE')
  complete(
    @CurrentClinic() clinic: ClinicContext,
    @CurrentUser() user: AuthenticatedUser,
    @Body() input: CompleteEmbeddedSignupDto,
  ) {
    this.requireBusinessOwner(clinic);
    return this.platform.completeSignup(clinic.clinicId, user.id, input);
  }

  private requireBusinessOwner(clinic: ClinicContext) {
    if (clinic.role !== 'OWNER' || !clinic.portfolioWorkspace) {
      throw new ForbiddenException('Business owner access required.');
    }
  }
}
