import { randomUUID } from 'node:crypto';
import { resolve } from 'node:path';

import { MiddlewareConsumer, Module, type NestModule } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { APP_GUARD } from '@nestjs/core';
import { ThrottlerGuard, ThrottlerModule } from '@nestjs/throttler';
import { LoggerModule } from 'nestjs-pino';
import cookieParser from 'cookie-parser';

import { AuthModule } from './auth/auth.module.js';
import { AnalyticsModule } from './analytics/analytics.module.js';
import { AvailabilityModule } from './availability/availability.module.js';
import { AppointmentsModule } from './appointments/appointments.module.js';
import { AutomationModule } from './automation/automation.module.js';
import { ClinicModule } from './clinic/clinic.module.js';
import { RequestContextMiddleware } from './common/request-context.middleware.js';
import { ConversationsModule } from './conversations/conversations.module.js';
import { DatabaseModule } from './database/database.module.js';
import { DoctorsModule } from './doctors/doctors.module.js';
import { HealthModule } from './health/health.module.js';
import { ObservabilityModule } from './observability/observability.module.js';
import { createLogRedaction } from './observability/logging.config.js';
import { OperationsModule } from './operations/operations.module.js';
import { PatientsModule } from './patients/patients.module.js';
import { PatientPortalModule } from './patient-portal/patient-portal.module.js';
import { PlatformModule } from './platform/platform.module.js';
import { PortfolioBookingModule } from './portfolio/portfolio-booking.module.js';
import { PortfolioProfileModule } from './portfolio/portfolio-profile.module.js';
import { PortfolioInquiryModule } from './portfolio/portfolio-inquiry.module.js';
import { ReminderModule } from './reminders/reminder.module.js';
import { ReportsModule } from './reports/reports.module.js';
import { SchedulesModule } from './schedules/schedules.module.js';
import { ServicesModule } from './services/services.module.js';
import { TenancyModule } from './tenancy/tenancy.module.js';
import { TeamModule } from './team/team.module.js';
import { WhatsAppModule } from './whatsapp/whatsapp.module.js';
import { TokenQueueModule } from './token-queue/token-queue.module.js';
import { RecordDeletionModule } from './record-deletion/record-deletion.module.js';

@Module({
  imports: [
    ConfigModule.forRoot({
      envFilePath: resolve(import.meta.dirname, '../../../.env'),
      ignoreEnvFile: process.env.NODE_ENV === 'test',
      isGlobal: true,
    }),
    ThrottlerModule.forRoot([
      {
        limit: Number(process.env.API_RATE_LIMIT_PER_MINUTE ?? '300'),
        ttl: 60_000,
      },
    ]),
    DatabaseModule,
    AnalyticsModule,
    AutomationModule,
    AppointmentsModule,
    AvailabilityModule,
    DoctorsModule,
    AuthModule,
    ClinicModule,
    ConversationsModule,
    LoggerModule.forRoot({
      pinoHttp: {
        genReqId: (request, response) => {
          const provided = request.headers['x-request-id'];
          const requestId =
            typeof provided === 'string' &&
            /^[A-Za-z0-9._:-]{1,128}$/.test(provided)
              ? provided
              : randomUUID();
          response.setHeader('X-Request-Id', requestId);
          return requestId;
        },
        level: process.env.LOG_LEVEL ?? 'info',
        redact: createLogRedaction(),
        ...(process.env.NODE_ENV === 'development'
          ? {
              transport: {
                target: 'pino-pretty',
                options: { singleLine: true },
              },
            }
          : {}),
      },
    }),
    HealthModule,
    ObservabilityModule,
    OperationsModule,
    PatientsModule,
    PatientPortalModule,
    PlatformModule,
    PortfolioBookingModule,
    PortfolioProfileModule,
    PortfolioInquiryModule,
    ReminderModule,
    ReportsModule,
    RecordDeletionModule,
    SchedulesModule,
    ServicesModule,
    TeamModule,
    TenancyModule,
    TokenQueueModule,
    WhatsAppModule,
  ],
  providers: [
    RequestContextMiddleware,
    { provide: APP_GUARD, useClass: ThrottlerGuard },
  ],
})
export class AppModule implements NestModule {
  configure(consumer: MiddlewareConsumer): void {
    consumer.apply(RequestContextMiddleware, cookieParser()).forRoutes('*');
  }
}
