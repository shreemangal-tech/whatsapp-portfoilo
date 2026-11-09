import {
  CallHandler,
  ExecutionContext,
  Injectable,
  NestInterceptor,
} from '@nestjs/common';
import type { Observable } from 'rxjs';
import { finalize } from 'rxjs/operators';

import { MetricsService } from './metrics.service.js';

@Injectable()
export class RequestMetricsInterceptor implements NestInterceptor {
  constructor(private readonly metrics: MetricsService) {}

  intercept(context: ExecutionContext, next: CallHandler): Observable<unknown> {
    if (context.getType() !== 'http') return next.handle();
    const started = performance.now();
    const request = context.switchToHttp().getRequest<{ method: string }>();
    const response = context
      .switchToHttp()
      .getResponse<{ statusCode: number }>();
    const route = `${context.getClass().name}.${context.getHandler().name}`;
    return next.handle().pipe(
      finalize(() => {
        this.metrics.recordRequest(
          route,
          request.method,
          response.statusCode,
          performance.now() - started,
        );
      }),
    );
  }
}
