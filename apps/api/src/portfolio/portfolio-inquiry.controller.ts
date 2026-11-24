import {
  Body,
  Controller,
  Get,
  Param,
  ParseUUIDPipe,
  Patch,
  Query,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import type { AuthenticatedUser } from '@clinic/contracts';
import { CurrentUser } from '../auth/current-user.decorator.js';
import { CurrentClinic } from '../tenancy/clinic-context.decorator.js';
import type { ClinicContext } from '../tenancy/clinic-context.types.js';
import { RequireClinicPermissions } from '../tenancy/required-permissions.decorator.js';
import { PortfolioInquiryService } from './portfolio-inquiry.service.js';

@ApiBearerAuth()
@ApiTags('portfolio-inquiries')
@Controller({ path: 'business/current/inquiries', version: '1' })
export class PortfolioInquiryController {
  constructor(private readonly inquiries: PortfolioInquiryService) {}

  @Get()
  @RequireClinicPermissions('CLINIC_READ')
  @ApiOperation({ summary: 'List inquiries for the authenticated business' })
  list(@CurrentClinic() clinic: ClinicContext, @Query() query: unknown) {
    return this.inquiries.list(clinic.clinicId, query);
  }

  @Get('stats')
  @RequireClinicPermissions('CLINIC_READ')
  stats(@CurrentClinic() clinic: ClinicContext) {
    return this.inquiries.stats(clinic.clinicId);
  }

  @Get(':id')
  @RequireClinicPermissions('CLINIC_READ')
  get(
    @CurrentClinic() clinic: ClinicContext,
    @Param('id', new ParseUUIDPipe()) id: string,
  ) {
    return this.inquiries.get(clinic.clinicId, id, clinic.role === 'OWNER');
  }

  @Patch(':id')
  @RequireClinicPermissions('CLINIC_UPDATE')
  update(
    @CurrentClinic() clinic: ClinicContext,
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body() input: unknown,
  ) {
    return this.inquiries.update(
      clinic.clinicId,
      clinic.role,
      id,
      input,
      user.id,
    );
  }
}
