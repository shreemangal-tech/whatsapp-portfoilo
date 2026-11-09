import { createHash, timingSafeEqual } from 'node:crypto';
import { Filter, type Firestore } from 'firebase-admin/firestore';
import type { Request, Response, NextFunction } from 'express';
import { BackendError } from '../errors.js';

interface RequestMetric {
  count: number;
  durationSeconds: number;
}
const methods = new Set([
  'GET',
  'POST',
  'PUT',
  'PATCH',
  'DELETE',
  'HEAD',
  'OPTIONS',
]);
const label = (value: string) =>
  value.replaceAll('\\', '\\\\').replaceAll('"', '\\"').replaceAll('\n', '\\n');
export class FirebaseMetrics {
  private readonly requests = new Map<string, RequestMetric>();
  constructor(
    readonly db: Firestore,
    private readonly bearerToken: string | undefined,
    private readonly localAnonymous = false,
    readonly now = () => new Date(),
    private readonly deadlineMs = 10000,
  ) {}
  authorize(header: string | undefined) {
    const expected = this.bearerToken;
    if (
      (!expected && !this.localAnonymous) ||
      (expected &&
        !timingSafeEqual(
          createHash('sha256')
            .update(header ?? '')
            .digest(),
          createHash('sha256')
            .update('Bearer ' + expected)
            .digest(),
        ))
    )
      throw new BackendError(
        401,
        'METRICS_AUTHENTICATION_REQUIRED',
        'Metrics authentication is required.',
      );
  }
  middleware = (request: Request, response: Response, next: NextFunction) => {
    const started = performance.now();
    response.once('finish', () => {
      // Express supplies the registered pattern after routing. Never label by a
      // raw URL, query, authorization header or caller-supplied parameter value.
      const route: unknown = (request.route as { path?: unknown } | undefined)
        ?.path;
      const template = typeof route === 'string' ? route : '<unmatched>',
        method = methods.has(request.method) ? request.method : 'OTHER',
        key = JSON.stringify([method, template, response.statusCode]),
        before = this.requests.get(key) ?? { count: 0, durationSeconds: 0 };
      this.requests.set(key, {
        count: before.count + 1,
        durationSeconds:
          before.durationSeconds + (performance.now() - started) / 1000,
      });
    });
    next();
  };
  async render() {
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      return await Promise.race([
        this.collect(),
        new Promise<never>((_resolve, reject) => {
          timer = setTimeout(() => {
            reject(new Error('METRICS_READ_TIMEOUT'));
          }, this.deadlineMs);
          timer.unref();
        }),
      ]);
    } catch {
      throw new BackendError(
        503,
        'METRICS_DEPENDENCY_UNAVAILABLE',
        'Operational metrics are temporarily unavailable.',
      );
    } finally {
      if (timer) clearTimeout(timer);
    }
  }
  private async collect() {
    const messages = this.db.collectionGroup('messages'),
      warning = new Date(this.now().getTime() - 120000).toISOString(),
      critical = new Date(this.now().getTime() - 600000).toISOString(),
      waiting = (before: string) =>
        messages
          .where('direction', '==', 'OUTBOUND')
          .where('outboundSendState', '==', 'NOT_STARTED')
          .where('status', '==', 'QUEUED')
          .where('createdAt', '<', before);
    const queries = [
      messages.where(
        Filter.or(
          Filter.where('status', '==', 'FAILED'),
          Filter.where('outboundSendState', '==', 'UNCERTAIN'),
        ),
      ),
      messages
        .where('direction', '==', 'OUTBOUND')
        .where('outboundSendState', '==', 'UNCERTAIN'),
      waiting(warning),
      waiting(critical),
      this.db
        .collection('whatsappWebhookEvents')
        .where('processingStatus', '==', 'FAILED'),
      this.db.collectionGroup('reminders').where('status', '==', 'FAILED'),
      this.db
        .collectionGroup('conversations')
        .where('mode', '==', 'HUMAN')
        .where('handoffRequestedAt', '!=', null),
    ];
    const counts = await Promise.all(
      queries.map(async (query) => (await query.count().get()).data().count),
    );
    const lines = [
      '# HELP clinic_api_requests_total HTTP requests handled by route.',
      '# TYPE clinic_api_requests_total counter',
      '# HELP clinic_api_request_duration_seconds HTTP request duration in seconds.',
      '# TYPE clinic_api_request_duration_seconds summary',
    ];
    for (const [key, value] of [...this.requests].sort(([a], [b]) =>
      a.localeCompare(b),
    )) {
      const [method, route, status] = JSON.parse(key) as [
          string,
          string,
          number,
        ],
        labels = `method="${label(method)}",route="${label(route)}",status="${String(status)}"`;
      lines.push(
        `clinic_api_requests_total{${labels}} ${String(value.count)}`,
        `clinic_api_request_duration_seconds_sum{${labels}} ${String(value.durationSeconds)}`,
        `clinic_api_request_duration_seconds_count{${labels}} ${String(value.count)}`,
      );
    }
    const gauges = [
      ['clinic_failed_outbound_messages', 'Current failed outbound messages.'],
      [
        'clinic_uncertain_outbound_messages',
        'Current outbound sends with an ambiguous provider result.',
      ],
      [
        'clinic_pending_outbound_messages_warning',
        'Outbound messages pending dispatch for more than two minutes.',
      ],
      [
        'clinic_pending_outbound_messages_critical',
        'Outbound messages pending dispatch for more than ten minutes.',
      ],
      ['clinic_failed_webhook_events', 'Current failed webhook events.'],
      ['clinic_failed_reminders', 'Current failed reminder records.'],
      [
        'clinic_handoff_waiting',
        'Current conversations awaiting human handling.',
      ],
    ] as const;
    gauges.forEach(([name, description], i) =>
      lines.push(
        `# HELP ${name} ${description}`,
        `# TYPE ${name} gauge`,
        `${name} ${String(counts[i])}`,
      ),
    );
    return lines.join('\n') + '\n';
  }
}
