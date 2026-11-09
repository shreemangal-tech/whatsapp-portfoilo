import {
  ArgumentsHost,
  Catch,
  HttpException,
  HttpStatus,
  type ExceptionFilter,
} from '@nestjs/common';
import { PinoLogger } from 'nestjs-pino';

import { ErrorReporter } from './error-reporter.service.js';

@Catch()
export class ReportingExceptionFilter implements ExceptionFilter {
  constructor(
    private readonly reporter: ErrorReporter,
    private readonly logger: PinoLogger,
  ) {
    logger.setContext(ReportingExceptionFilter.name);
  }

  catch(exception: unknown, host: ArgumentsHost): void {
    const context = host.switchToHttp();
    const request = context.getRequest<{ id?: string }>();
    const response = context.getResponse<{
      headersSent: boolean;
      status(code: number): { json(body: unknown): void };
    }>();
    const status =
      exception instanceof HttpException
        ? exception.getStatus()
        : HttpStatus.INTERNAL_SERVER_ERROR;
    const requestId = request.id ?? 'unavailable';
    if (status >= 500) {
      this.logger.error(
        { err: exception, requestId, statusCode: status },
        'Request failed',
      );
      void this.reporter.report(exception, { requestId, statusCode: status });
    }
    if (response.headersSent) return;
    const body =
      exception instanceof HttpException
        ? exception.getResponse()
        : {
            code: 'INTERNAL_SERVER_ERROR',
            message: 'An unexpected error occurred.',
            statusCode: status,
          };
    response
      .status(status)
      .json(
        typeof body === 'string' ? { message: body, statusCode: status } : body,
      );
  }
}
