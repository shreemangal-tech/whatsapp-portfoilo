import { Module } from '@nestjs/common';

import { AuthModule } from '../auth/auth.module.js';
import { EntitlementsModule } from '../entitlements/entitlements.module.js';
import { ClinicContextGuard } from './clinic-context.guard.js';
import { PermissionService } from './permission.service.js';
import { PermissionsGuard } from './permissions.guard.js';
import { TenancyController } from './tenancy.controller.js';
import { TenancyService } from './tenancy.service.js';

@Module({
  controllers: [TenancyController],
  exports: [
    ClinicContextGuard,
    EntitlementsModule,
    PermissionService,
    PermissionsGuard,
    TenancyService,
  ],
  imports: [AuthModule, EntitlementsModule],
  providers: [
    ClinicContextGuard,
    PermissionService,
    PermissionsGuard,
    TenancyService,
  ],
})
export class TenancyModule {}
