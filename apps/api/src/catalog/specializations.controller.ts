import { LegacyClinicOnly } from '../tenancy/legacy-clinic-only.decorator.js';
import { Controller, Get } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';

import type { Specialization } from '@clinic/contracts';

import { RequireClinicPermissions } from '../tenancy/required-permissions.decorator.js';
import { SpecializationsService } from './specializations.service.js';

@ApiBearerAuth()
@ApiTags('specializations')
@LegacyClinicOnly()
@Controller({ path: 'specializations', version: '1' })
export class SpecializationsController {
  constructor(private readonly specializations: SpecializationsService) {}

  @Get()
  @RequireClinicPermissions('DOCTOR_READ')
  list(): Promise<Specialization[]> {
    return this.specializations.list();
  }
}
