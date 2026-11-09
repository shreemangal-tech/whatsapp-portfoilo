import { CanActivate, ExecutionContext, Injectable } from '@nestjs/common';
import { Reflector } from '@nestjs/core';

import type { ClinicPermission } from '@clinic/contracts';

import type { ClinicContextRequest } from './clinic-context.types.js';
import { permissionsContain } from './permissions.js';
import {
  REQUIRED_BODY_PERMISSIONS,
  REQUIRED_PERMISSIONS,
} from './tenancy.constants.js';
import { permissionDenied } from './tenancy.errors.js';

@Injectable()
export class PermissionsGuard implements CanActivate {
  constructor(private readonly reflector: Reflector) {}

  canActivate(context: ExecutionContext): boolean {
    const required = this.reflector.getAllAndOverride<
      ClinicPermission[] | undefined
    >(REQUIRED_PERMISSIONS, [context.getHandler(), context.getClass()]);
    if (required === undefined) {
      throw new Error('PermissionsGuard requires permission metadata.');
    }
    const request = context.switchToHttp().getRequest<ClinicContextRequest>();
    if (request.clinicContext === undefined) {
      throw new Error('PermissionsGuard requires ClinicContextGuard first.');
    }
    if (!permissionsContain(request.clinicContext.permissions, required)) {
      throw permissionDenied();
    }
    const fields = this.reflector.getAllAndOverride<
      Readonly<Record<string, ClinicPermission>> | undefined
    >(REQUIRED_BODY_PERMISSIONS, [context.getHandler(), context.getClass()]);
    const body: unknown = request.body;
    if (fields !== undefined && typeof body === 'object' && body !== null) {
      for (const [field, permission] of Object.entries(fields)) {
        if (
          Object.hasOwn(body, field) &&
          !request.clinicContext.permissions.includes(permission)
        )
          throw permissionDenied();
      }
    }
    return true;
  }
}
