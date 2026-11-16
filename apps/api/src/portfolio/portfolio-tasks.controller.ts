import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
} from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import type { AuthenticatedUser } from '@clinic/contracts';
import { CurrentUser } from '../auth/current-user.decorator.js';
import { CurrentClinic } from '../tenancy/clinic-context.decorator.js';
import type { ClinicContext } from '../tenancy/clinic-context.types.js';
import { RequireClinicPermissions } from '../tenancy/required-permissions.decorator.js';
import { PortfolioTasksService } from './portfolio-tasks.service.js';

@ApiBearerAuth()
@ApiTags('portfolio-dashboard')
@Controller({ path: 'business/current/tasks', version: '1' })
export class PortfolioTasksController {
  constructor(private readonly tasks: PortfolioTasksService) {}

  @Get()
  @RequireClinicPermissions('CLINIC_READ')
  list(
    @CurrentClinic() clinic: ClinicContext,
    @CurrentUser() user: AuthenticatedUser,
    @Query('day') day: unknown,
  ) {
    return this.tasks.list(
      {
        clinicId: clinic.clinicId,
        role: clinic.role,
        ownerId: user.id,
        readOnlySupport: clinic.readOnlySupport,
      },
      day,
    );
  }

  @Post()
  @RequireClinicPermissions('CLINIC_UPDATE')
  create(
    @CurrentClinic() clinic: ClinicContext,
    @CurrentUser() user: AuthenticatedUser,
    @Body() input: unknown,
  ) {
    return this.tasks.create(
      {
        clinicId: clinic.clinicId,
        role: clinic.role,
        ownerId: user.id,
        readOnlySupport: clinic.readOnlySupport,
      },
      input,
    );
  }

  @Post('plan')
  @RequireClinicPermissions('CLINIC_UPDATE')
  @Throttle({ default: { limit: 5, ttl: 60_000 } })
  savePlan(
    @CurrentClinic() clinic: ClinicContext,
    @CurrentUser() user: AuthenticatedUser,
    @Body() input: unknown,
  ) {
    return this.tasks.savePlan(
      {
        clinicId: clinic.clinicId,
        role: clinic.role,
        ownerId: user.id,
        readOnlySupport: clinic.readOnlySupport,
      },
      input,
    );
  }

  @Patch(':id')
  @RequireClinicPermissions('CLINIC_UPDATE')
  update(
    @CurrentClinic() clinic: ClinicContext,
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body() input: unknown,
  ) {
    return this.tasks.update(
      {
        clinicId: clinic.clinicId,
        role: clinic.role,
        ownerId: user.id,
        readOnlySupport: clinic.readOnlySupport,
      },
      id,
      input,
    );
  }

  @Delete(':id')
  @RequireClinicPermissions('CLINIC_UPDATE')
  async remove(
    @CurrentClinic() clinic: ClinicContext,
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', new ParseUUIDPipe()) id: string,
  ) {
    await this.tasks.remove(
      {
        clinicId: clinic.clinicId,
        role: clinic.role,
        ownerId: user.id,
        readOnlySupport: clinic.readOnlySupport,
      },
      id,
    );
    return { deleted: true };
  }
}
