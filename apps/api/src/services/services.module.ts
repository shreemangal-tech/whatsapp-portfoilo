import { Module } from '@nestjs/common';

import { AuditModule } from '../audit/audit.module.js';
import { AuthModule } from '../auth/auth.module.js';
import { CatalogModule } from '../catalog/catalog.module.js';
import { BookingRulesModule } from '../booking-rules/booking-rules.module.js';
import { TenancyModule } from '../tenancy/tenancy.module.js';
import { ServicesController } from './services.controller.js';
import { ServicesService } from './services.service.js';

@Module({
  exports: [ServicesService],
  controllers: [ServicesController],
  imports: [
    AuditModule,
    AuthModule,
    BookingRulesModule,
    CatalogModule,
    TenancyModule,
  ],
  providers: [ServicesService],
})
export class ServicesModule {}
