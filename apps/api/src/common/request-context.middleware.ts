import { randomUUID } from 'node:crypto';

import { Injectable, type NestMiddleware } from '@nestjs/common';
import type { NextFunction, Request, Response } from 'express';

import { runWithRequestContext } from './request-context.js';

@Injectable()
export class RequestContextMiddleware implements NestMiddleware {
  use(request: Request, response: Response, next: NextFunction): void {
    const header = request.headers['x-request-id'];
    const requestId =
      typeof header === 'string' && /^[A-Za-z0-9._:-]{1,128}$/.test(header)
        ? header
        : typeof request.id === 'string'
          ? request.id
          : typeof request.id === 'number'
            ? String(request.id)
            : randomUUID();
    response.setHeader('X-Request-Id', requestId);
    runWithRequestContext(requestId, next);
  }
}
