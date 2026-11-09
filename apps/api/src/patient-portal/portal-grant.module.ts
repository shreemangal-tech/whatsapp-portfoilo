import { Module } from '@nestjs/common';

import { AuditModule } from '../audit/audit.module.js';
import { PortalGrantService } from './portal-grant.service.js';
import { CredentialCipher } from '../whatsapp/credentials/credential-cipher.js';
import { AppointmentNotificationStager } from './appointment-notification-stager.service.js';

@Module({
  exports: [AppointmentNotificationStager, PortalGrantService],
  imports: [AuditModule],
  providers: [
    AppointmentNotificationStager,
    CredentialCipher,
    PortalGrantService,
  ],
})
export class PortalGrantModule {}
