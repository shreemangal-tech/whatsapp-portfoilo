import { CanActivate, ExecutionContext, Injectable } from '@nestjs/common';

import { DatabaseService } from '../database/database.service.js';
import { doctorProfileAccessDenied } from './doctor.errors.js';
import type { DoctorContextRequest } from './doctor-context.types.js';

@Injectable()
export class DoctorContextGuard implements CanActivate {
  constructor(private readonly database: DatabaseService) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest<DoctorContextRequest>();
    if (
      request.authenticatedUser === undefined ||
      request.clinicContext === undefined
    ) {
      throw new Error(
        'DoctorContextGuard requires authentication and clinic context first.',
      );
    }
    if (request.clinicContext.role !== 'DOCTOR') {
      throw doctorProfileAccessDenied();
    }
    const doctor = await this.database.client.doctor.findFirst({
      select: { id: true },
      where: {
        clinicId: request.clinicContext.clinicId,
        isActive: true,
        userId: request.authenticatedUser.id,
        userMembership: { status: 'ACTIVE', role: 'DOCTOR' },
      },
    });
    if (doctor === null) throw doctorProfileAccessDenied();
    request.doctorContext = { doctorId: doctor.id };
    return true;
  }
}
