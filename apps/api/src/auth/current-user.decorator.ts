import { createParamDecorator, type ExecutionContext } from '@nestjs/common';
import type { Request } from 'express';

import type { AuthenticatedUser } from '@clinic/contracts';

export interface AuthenticatedRequest extends Request {
  authenticatedSessionId?: string;
  authenticatedUser?: AuthenticatedUser;
}

export const CurrentUser = createParamDecorator(
  (_data: unknown, context: ExecutionContext): AuthenticatedUser => {
    const request = context.switchToHttp().getRequest<AuthenticatedRequest>();
    if (request.authenticatedUser === undefined) {
      throw new Error('CurrentUser requires AccessTokenGuard.');
    }
    return request.authenticatedUser;
  },
);

export const CurrentSessionId = createParamDecorator(
  (_data: unknown, context: ExecutionContext): string => {
    const request = context.switchToHttp().getRequest<AuthenticatedRequest>();
    if (request.authenticatedSessionId === undefined) {
      throw new Error('CurrentSessionId requires AccessTokenGuard.');
    }
    return request.authenticatedSessionId;
  },
);
