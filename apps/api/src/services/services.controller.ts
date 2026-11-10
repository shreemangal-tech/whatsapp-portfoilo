import { LegacyClinicOnly } from '../tenancy/legacy-clinic-only.decorator.js';
import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Put,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';

import type { AuthenticatedUser, Service } from '@clinic/contracts';

import { CurrentUser } from '../auth/current-user.decorator.js';
import { CurrentClinic } from '../tenancy/clinic-context.decorator.js';
import type { ClinicContext } from '../tenancy/clinic-context.types.js';
import { RequireClinicPermissions } from '../tenancy/required-permissions.decorator.js';
import { CreateServiceDto } from './dto/create-service.dto.js';
import { ReplaceServiceDoctorsDto } from './dto/replace-service-doctors.dto.js';
import { UpdateServiceDto } from './dto/update-service.dto.js';
import { ServicesService } from './services.service.js';

@ApiBearerAuth()
@ApiTags('services')
@LegacyClinicOnly()
@Controller({ path: 'services', version: '1' })
export class ServicesController {
  constructor(private readonly services: ServicesService) {}

  @Get()
  @RequireClinicPermissions('SERVICE_READ')
  list(@CurrentClinic() clinic: ClinicContext): Promise<Service[]> {
    return this.services.list(clinic.clinicId);
  }

  @Post()
  @RequireClinicPermissions('SERVICE_WRITE')
  create(
    @CurrentClinic() clinic: ClinicContext,
    @CurrentUser() user: AuthenticatedUser,
    @Body() input: CreateServiceDto,
  ): Promise<Service> {
    return this.services.create(clinic.clinicId, user.id, input);
  }

  @Patch(':id')
  @RequireClinicPermissions('SERVICE_WRITE')
  update(
    @CurrentClinic() clinic: ClinicContext,
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', new ParseUUIDPipe()) serviceId: string,
    @Body() input: UpdateServiceDto,
  ): Promise<Service> {
    return this.services.update(clinic.clinicId, serviceId, user.id, input);
  }

  @Delete(':id')
  @RequireClinicPermissions('SERVICE_WRITE')
  @ApiOperation({ summary: 'Deactivate a service without deleting history' })
  deactivate(
    @CurrentClinic() clinic: ClinicContext,
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', new ParseUUIDPipe()) serviceId: string,
  ): Promise<Service> {
    return this.services.deactivate(clinic.clinicId, serviceId, user.id);
  }

  @Put(':id/doctors')
  @RequireClinicPermissions('SERVICE_WRITE', 'DOCTOR_WRITE')
  @ApiOperation({ summary: 'Atomically replace service doctor assignments' })
  replaceDoctors(
    @CurrentClinic() clinic: ClinicContext,
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', new ParseUUIDPipe()) serviceId: string,
    @Body() input: ReplaceServiceDoctorsDto,
  ): Promise<Service> {
    return this.services.replaceDoctors(
      clinic.clinicId,
      serviceId,
      user.id,
      input,
    );
  }
}
