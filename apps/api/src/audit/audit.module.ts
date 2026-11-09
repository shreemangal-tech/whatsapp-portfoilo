import { Module } from '@nestjs/common';

import { AuditService } from './audit.service.js';

@Module({ exports: [AuditService], providers: [AuditService] })
export class AuditModule {}
