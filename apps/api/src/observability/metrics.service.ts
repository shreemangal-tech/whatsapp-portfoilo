import { Injectable } from '@nestjs/common';

import { DatabaseService } from '../database/database.service.js';

interface RequestMetric {
  count: number;
  durationSeconds: number;
}

@Injectable()
export class MetricsService {
  private readonly requests = new Map<string, RequestMetric>();

  constructor(private readonly database: DatabaseService) {}

  recordRequest(route: string, method: string, status: number, ms: number) {
    const key = `${method}|${route}|${String(status)}`;
    const metric = this.requests.get(key) ?? {
      count: 0,
      durationSeconds: 0,
    };
    metric.count += 1;
    metric.durationSeconds += ms / 1_000;
    this.requests.set(key, metric);
  }

  async render(): Promise<string> {
    const warningBefore = new Date(Date.now() - 2 * 60 * 1_000);
    const criticalBefore = new Date(Date.now() - 10 * 60 * 1_000);
    const [
      failedMessages,
      uncertainMessages,
      outboundPendingWarning,
      outboundPendingCritical,
      failedWebhooks,
      failedReminders,
      handoffs,
    ] = await Promise.all([
      this.database.client.message.count({
        where: {
          OR: [{ status: 'FAILED' }, { outboundSendState: 'UNCERTAIN' }],
        },
      }),
      this.database.client.message.count({
        where: { direction: 'OUTBOUND', outboundSendState: 'UNCERTAIN' },
      }),
      this.database.client.message.count({
        where: {
          createdAt: { lt: warningBefore },
          direction: 'OUTBOUND',
          outboundSendState: 'NOT_STARTED',
          status: 'QUEUED',
        },
      }),
      this.database.client.message.count({
        where: {
          createdAt: { lt: criticalBefore },
          direction: 'OUTBOUND',
          outboundSendState: 'NOT_STARTED',
          status: 'QUEUED',
        },
      }),
      this.database.client.webhookEvent.count({
        where: { processingStatus: 'FAILED' },
      }),
      this.database.client.reminderRecord.count({
        where: { status: 'FAILED' },
      }),
      this.database.client.conversation.count({
        where: { handoffRequestedAt: { not: null }, mode: 'HUMAN' },
      }),
    ]);
    const lines = [
      '# HELP clinic_api_requests_total HTTP requests handled by controller route.',
      '# TYPE clinic_api_requests_total counter',
    ];
    for (const [key, value] of [...this.requests].sort(([left], [right]) =>
      left.localeCompare(right),
    )) {
      const [method = '', route = '', status = ''] = key.split('|');
      const labels = `method="${escapeLabel(method)}",route="${escapeLabel(route)}",status="${escapeLabel(status)}"`;
      lines.push(`clinic_api_requests_total{${labels}} ${String(value.count)}`);
      lines.push(
        `clinic_api_request_duration_seconds_sum{${labels}} ${String(value.durationSeconds)}`,
      );
      lines.push(
        `clinic_api_request_duration_seconds_count{${labels}} ${String(value.count)}`,
      );
    }
    lines.push(
      '# HELP clinic_failed_outbound_messages Current failed outbound messages.',
      '# TYPE clinic_failed_outbound_messages gauge',
      `clinic_failed_outbound_messages ${String(failedMessages)}`,
      '# HELP clinic_uncertain_outbound_messages Current outbound sends with an ambiguous provider result.',
      '# TYPE clinic_uncertain_outbound_messages gauge',
      `clinic_uncertain_outbound_messages ${String(uncertainMessages)}`,
      '# HELP clinic_pending_outbound_messages_warning Outbound messages pending dispatch for more than two minutes.',
      '# TYPE clinic_pending_outbound_messages_warning gauge',
      `clinic_pending_outbound_messages_warning ${String(outboundPendingWarning)}`,
      '# HELP clinic_pending_outbound_messages_critical Outbound messages pending dispatch for more than ten minutes.',
      '# TYPE clinic_pending_outbound_messages_critical gauge',
      `clinic_pending_outbound_messages_critical ${String(outboundPendingCritical)}`,
      '# HELP clinic_failed_webhook_events Current failed webhook events.',
      '# TYPE clinic_failed_webhook_events gauge',
      `clinic_failed_webhook_events ${String(failedWebhooks)}`,
      '# HELP clinic_failed_reminders Current failed reminder records.',
      '# TYPE clinic_failed_reminders gauge',
      `clinic_failed_reminders ${String(failedReminders)}`,
      '# HELP clinic_handoff_waiting Current conversations awaiting human handling.',
      '# TYPE clinic_handoff_waiting gauge',
      `clinic_handoff_waiting ${String(handoffs)}`,
    );
    return `${lines.join('\n')}\n`;
  }
}

function escapeLabel(value: string): string {
  return value.replaceAll('\\', '\\\\').replaceAll('"', '\\"');
}
