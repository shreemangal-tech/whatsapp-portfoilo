import {
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  Injectable,
} from '@nestjs/common';

import type { AuthenticatedRequest } from '../auth/current-user.decorator.js';

@Injectable()
export class PlatformOwnerGuard implements CanActivate {
  canActivate(context: ExecutionContext): boolean {
    const request = context.switchToHttp().getRequest<AuthenticatedRequest>();
    if (request.authenticatedUser?.platformRole !== 'PLATFORM_OWNER') {
      throw new ForbiddenException({
        code: 'PLATFORM_OWNER_REQUIRED',
        message: 'Platform Owner access is required.',
      });
    }
    return true;
  }
}
