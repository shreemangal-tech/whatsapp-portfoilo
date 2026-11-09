import { CanActivate, ExecutionContext, Injectable } from '@nestjs/common';
import { Reflector } from '@nestjs/core';

import { authenticationFailed, passwordChangeRequired } from './auth.errors.js';
import { AuthService } from './auth.service.js';
import type { AuthenticatedRequest } from './current-user.decorator.js';
import { ALLOW_PASSWORD_CHANGE_REQUIRED } from './password-change.decorator.js';

@Injectable()
export class AccessTokenGuard implements CanActivate {
  constructor(
    private readonly auth: AuthService,
    private readonly reflector: Reflector,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest<AuthenticatedRequest>();
    const authorization = request.headers.authorization;
    const [scheme, token, extra] = authorization?.split(' ') ?? [];
    if (scheme !== 'Bearer' || token === undefined || extra !== undefined) {
      throw authenticationFailed();
    }
    const authenticated = await this.auth.authenticateAccessSession(token);
    request.authenticatedSessionId = authenticated.sessionId;
    request.authenticatedUser = authenticated.user;
    const allowPasswordChange = this.reflector.getAllAndOverride<
      boolean | undefined
    >(ALLOW_PASSWORD_CHANGE_REQUIRED, [
      context.getHandler(),
      context.getClass(),
    ]);
    if (authenticated.user.mustChangePassword && allowPasswordChange !== true) {
      throw passwordChangeRequired();
    }
    return true;
  }
}
