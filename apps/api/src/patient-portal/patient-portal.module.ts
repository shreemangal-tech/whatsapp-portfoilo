import { Module } from '@nestjs/common';

import { AuditModule } from '../audit/audit.module.js';
import { AuthModule } from '../auth/auth.module.js';
import { AppointmentsModule } from '../appointments/appointments.module.js';
import { TokenQueueModule } from '../token-queue/token-queue.module.js';
import { TenancyModule } from '../tenancy/tenancy.module.js';
import { WhatsAppModule } from '../whatsapp/whatsapp.module.js';
import { PatientPortalController } from './patient-portal.controller.js';
import { AppointmentNotificationReconciler } from './appointment-notification-reconciler.service.js';
import { AppointmentNotificationService } from './appointment-notification.service.js';
import { AppointmentNotificationController } from './appointment-notification.controller.js';
import { PortalActionIntentService } from './portal-action-intent.service.js';
import { PortalAvailabilityService } from './portal-availability.service.js';
import { PortalGrantModule } from './portal-grant.module.js';
import { PortalIdempotencyService } from './portal-idempotency.service.js';
import { PortalMutationService } from './portal-mutation.service.js';
import { PortalSecurityService } from './portal-security.service.js';
import { PortalSessionService } from './portal-session.service.js';
import { PortalVerificationService } from './portal-verification.service.js';

@Module({
  controllers: [AppointmentNotificationController, PatientPortalController],
  exports: [
    PortalActionIntentService,
    PortalAvailabilityService,
    PortalGrantModule,
    PortalIdempotencyService,
    PortalMutationService,
    PortalSecurityService,
    PortalSessionService,
    PortalVerificationService,
    AppointmentNotificationService,
  ],
  imports: [
    AppointmentsModule,
    AuditModule,
    AuthModule,
    PortalGrantModule,
    TokenQueueModule,
    TenancyModule,
    WhatsAppModule,
  ],
  providers: [
    AppointmentNotificationReconciler,
    AppointmentNotificationService,
    PortalActionIntentService,
    PortalAvailabilityService,
    PortalIdempotencyService,
    PortalMutationService,
    PortalSecurityService,
    PortalSessionService,
    PortalVerificationService,
  ],
})
export class PatientPortalModule {}
