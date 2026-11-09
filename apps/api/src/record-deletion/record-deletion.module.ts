import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module.js';
import { DoctorsModule } from '../doctors/doctors.module.js';
import { PlansModule } from '../plans/plans.module.js';
import { PlatformOwnerGuard } from '../platform/platform-owner.guard.js';
import { ServicesModule } from '../services/services.module.js';
import { TeamModule } from '../team/team.module.js';
import { TenancyModule } from '../tenancy/tenancy.module.js';
import {
  RecordDeletionController,
  PlatformRecordDeletionController,
} from './record-deletion.controller.js';
import { RecordDeletionService } from './record-deletion.service.js';

@Module({
  imports: [
    AuthModule,
    DoctorsModule,
    ServicesModule,
    TeamModule,
    PlansModule,
    TenancyModule,
  ],
  controllers: [RecordDeletionController, PlatformRecordDeletionController],
  providers: [RecordDeletionService, PlatformOwnerGuard],
})
export class RecordDeletionModule {}
