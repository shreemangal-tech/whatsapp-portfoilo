import { randomUUID } from 'node:crypto';

import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';

export interface ReportedErrorContext {
  requestId: string;
  statusCode: number;
}

@Injectable()
export class ErrorReporter {
  private readonly dsn: URL | undefined;
  private readonly environment: string;
  private readonly release: string | undefined;

  constructor(config: ConfigService) {
    const configured = config.get<string>('SENTRY_DSN');
    this.dsn =
      configured === undefined || configured === ''
        ? undefined
        : new URL(configured);
    this.environment = config.get<string>('NODE_ENV') ?? 'development';
    this.release = config.get<string>('APP_RELEASE');
  }

  async report(error: unknown, context: ReportedErrorContext): Promise<void> {
    if (this.dsn === undefined) return;
    const projectId = this.dsn.pathname.split('/').filter(Boolean).at(-1);
    if (projectId === undefined || this.dsn.username === '') return;
    const endpoint = new URL(
      `/api/${projectId}/envelope/`,
      `${this.dsn.protocol}//${this.dsn.host}`,
    );
    const eventId = randomUUID().replaceAll('-', '');
    const envelopeHeader = {
      dsn: this.dsn.toString(),
      event_id: eventId,
      sent_at: new Date().toISOString(),
    };
    const exception =
      error instanceof Error ? error : new Error('Unknown error');
    const event = {
      event_id: eventId,
      environment: this.environment,
      ...(this.release === undefined ? {} : { release: this.release }),
      exception: {
        values: [
          {
            type: exception.name,
            value: safeErrorValue(exception.message),
          },
        ],
      },
      level: 'error',
      tags: { request_id: context.requestId, status_code: context.statusCode },
      timestamp: Date.now() / 1_000,
    };
    const body = `${JSON.stringify(envelopeHeader)}\n${JSON.stringify({ type: 'event' })}\n${JSON.stringify(event)}`;
    try {
      await fetch(endpoint, {
        body,
        headers: {
          'Content-Type': 'application/x-sentry-envelope',
          'X-Sentry-Auth': `Sentry sentry_key=${this.dsn.username}, sentry_version=7, sentry_client=clinic-api/1.0`,
        },
        method: 'POST',
        signal: AbortSignal.timeout(2_000),
      });
    } catch {
      // Error reporting must never destabilize the request path.
    }
  }
}

function safeErrorValue(value: string): string {
  return value
    .replace(/Bearer\s+\S+/gi, 'Bearer [REDACTED]')
    .replace(/(?:token|password|secret)=?\S*/gi, '[REDACTED]')
    .slice(0, 500);
}
