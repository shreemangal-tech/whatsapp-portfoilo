import { Module } from '@nestjs/common';

import { AuditModule } from '../audit/audit.module.js';
import { AuthModule } from '../auth/auth.module.js';
import { EntitlementsModule } from '../entitlements/entitlements.module.js';
import { TenancyModule } from '../tenancy/tenancy.module.js';
import { TeamController } from './team.controller.js';
import { TeamService } from './team.service.js';

@Module({
  exports: [TeamService],
  controllers: [TeamController],
  imports: [AuditModule, AuthModule, EntitlementsModule, TenancyModule],
  providers: [TeamService],
})
export class TeamModule {}
