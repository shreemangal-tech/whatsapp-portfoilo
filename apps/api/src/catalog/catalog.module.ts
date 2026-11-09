import { Module } from '@nestjs/common';

import { AuditModule } from '../audit/audit.module.js';
import { AuthModule } from '../auth/auth.module.js';
import { TenancyModule } from '../tenancy/tenancy.module.js';
import { DoctorServiceMutationService } from './doctor-service-mutation.service.js';
import { SpecializationsController } from './specializations.controller.js';
import { SpecializationsService } from './specializations.service.js';

@Module({
  controllers: [SpecializationsController],
  exports: [DoctorServiceMutationService],
  imports: [AuditModule, AuthModule, TenancyModule],
  providers: [DoctorServiceMutationService, SpecializationsService],
})
export class CatalogModule {}
