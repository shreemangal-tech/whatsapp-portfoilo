import { createParamDecorator, type ExecutionContext } from '@nestjs/common';
import type { Request } from 'express';

import { REFRESH_COOKIE_NAME } from './auth.constants.js';

type RequestWithCookies = Omit<Request, 'cookies'> & {
  cookies: Record<string, unknown>;
};

export const RefreshToken = createParamDecorator(
  (_data: unknown, context: ExecutionContext): string | undefined => {
    const request = context.switchToHttp().getRequest<RequestWithCookies>();
    const value = request.cookies[REFRESH_COOKIE_NAME];
    return typeof value === 'string' ? value : undefined;
  },
);
