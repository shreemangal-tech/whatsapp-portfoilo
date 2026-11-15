import { Body, Controller, Get, Put } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import type {
  AuthenticatedUser,
  BusinessBookingPolicy,
} from '@clinic/contracts';
import { CurrentUser } from '../auth/current-user.decorator.js';
import { CurrentClinic } from '../tenancy/clinic-context.decorator.js';
import type { ClinicContext } from '../tenancy/clinic-context.types.js';
import { RequireClinicPermissions } from '../tenancy/required-permissions.decorator.js';
import { PortfolioBookingService } from './portfolio-booking.service.js';

@ApiBearerAuth()
@ApiTags('portfolio-booking')
@Controller({ path: 'business/current/booking-policy', version: '1' })
export class PortfolioBookingController {
  constructor(private readonly booking: PortfolioBookingService) {}

  @Get()
  @RequireClinicPermissions('CLINIC_READ')
  @ApiOperation({
    summary: 'Get the current business single-owner booking policy',
  })
  get(@CurrentClinic() clinic: ClinicContext): Promise<BusinessBookingPolicy> {
    return this.booking.get(clinic.clinicId);
  }

  @Put()
  @RequireClinicPermissions('CLINIC_UPDATE')
  @ApiOperation({ summary: 'Replace the owner calendar booking policy' })
  put(
    @CurrentClinic() clinic: ClinicContext,
    @CurrentUser() user: AuthenticatedUser,
    @Body() input: unknown,
  ): Promise<BusinessBookingPolicy> {
    return this.booking.put(clinic.clinicId, clinic.role, input, user.id);
  }
}
