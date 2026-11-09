import { Module } from '@nestjs/common';
import { APP_FILTER, APP_INTERCEPTOR } from '@nestjs/core';

import { ErrorReporter } from './error-reporter.service.js';
import { MetricsController } from './metrics.controller.js';
import { MetricsService } from './metrics.service.js';
import { ReportingExceptionFilter } from './reporting-exception.filter.js';
import { RequestMetricsInterceptor } from './request-metrics.interceptor.js';

@Module({
  controllers: [MetricsController],
  providers: [
    ErrorReporter,
    MetricsService,
    { provide: APP_FILTER, useClass: ReportingExceptionFilter },
    { provide: APP_INTERCEPTOR, useClass: RequestMetricsInterceptor },
  ],
})
export class ObservabilityModule {}
