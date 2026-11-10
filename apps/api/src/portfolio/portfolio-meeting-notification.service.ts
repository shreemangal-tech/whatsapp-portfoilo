import {
  Injectable,
  Logger,
  type OnApplicationBootstrap,
  type OnApplicationShutdown,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { formatBusinessMeetingNotice } from '@clinic/contracts';
import type { Prisma } from '@clinic/database';
import type { OutboundMessageContent } from '../whatsapp/outbound/outbound-message.types.js';
import type { OutboundMessageJobData } from '../whatsapp/outbound/outbound-message-queue.js';

import { DatabaseService } from '../database/database.service.js';
import { MessagingWindowClosedError } from '../whatsapp/outbound/messaging-policy.service.js';
import { OutboundMessageService } from '../whatsapp/outbound/outbound-message.service.js';
import { planPortfolioReminders } from './portfolio-reminder-policy.js';

type Meeting = {
  id: string;
  clinicId: string;
  status: string;
};
type TemplateComponents = NonNullable<Extract<OutboundMessageContent, { type: 'TEMPLATE' }>['components']>;
export type MeetingCustomerNotification =
  | { state: 'QUEUED'; messageId: string }
  | { state: 'PENDING'; reason: string }
  | { state: 'MANUAL_REQUIRED'; reason: string }
  | { state: 'FAILED'; reason: string };

type DispatchResult = { notification: MeetingCustomerNotification; job?: OutboundMessageJobData };
const STATUS_KINDS = ['CONFIRMED', 'REJECTED', 'CANCELLED'];
const REMINDER_KINDS = ['DAY_BEFORE', 'HOUR_BEFORE'];

/**
 * Durable, tenant-scoped dispatcher. A status change and its notice are committed
 * together. Staging the outbound message and linking it to its notice are also
 * atomic. The reconciler re-enqueues the SAME message ID after a crash.
 * Never bypass the proven WhatsApp policy or promise delivery before provider ACK.
 */
@Injectable()
export class PortfolioMeetingNotificationService
  implements OnApplicationBootstrap, OnApplicationShutdown {
  private readonly logger = new Logger(PortfolioMeetingNotificationService.name);
  private interval?: ReturnType<typeof setInterval>;
  private reconciling = false;
  private lastBackfillAt = 0;

  constructor(
    private readonly database: DatabaseService,
    private readonly outbound: OutboundMessageService,
    private readonly config: ConfigService,
  ) {}

  onApplicationBootstrap(): void {
    const flag = this.config.get<string>('QUEUE_WORKERS_ENABLED');
    if (flag !== undefined && flag !== 'true' && flag !== 'false') {
      throw new Error('QUEUE_WORKERS_ENABLED must be true or false.');
    }
    if (flag === 'false' || (flag === undefined && this.config.get<string>('NODE_ENV') === 'test')) return;
    void this.reconcile();
    this.interval = setInterval(() => void this.reconcile(), 30_000);
    this.interval.unref();
  }

  onApplicationShutdown(): void {
    if (this.interval) clearInterval(this.interval);
  }

  /** Called after the owner's transaction has committed; the row already exists. */
  async notify(meeting: Meeting): Promise<MeetingCustomerNotification> {
    if (!STATUS_KINDS.includes(meeting.status)) {
      return { state: 'PENDING', reason: 'The owner has not decided yet.' };
    }
    const notice = await this.database.client.portfolioMeetingNotice.findFirst({
      where: { clinicId: meeting.clinicId, meetingId: meeting.id, kind: meeting.status },
      select: { id: true },
    });
    if (!notice) return { state: 'PENDING', reason: 'Customer update is being prepared.' };
    return this.deliver(meeting.clinicId, notice.id);
  }

  async reconcile(): Promise<void> {
    if (this.reconciling) return;
    this.reconciling = true;
    try {
      const now = new Date();
      if (now.getTime() - this.lastBackfillAt >= 3_600_000) {
        await this.backfillExistingReminders(now);
        this.lastBackfillAt = now.getTime();
      }
      const records = await this.database.client.portfolioMeetingNotice.findMany({
        where: { OR: [
          { status: 'PENDING', scheduledFor: { lte: now }, nextAttemptAt: { lte: now } },
          { status: 'QUEUED', updatedAt: { lt: new Date(now.getTime() - 30_000) } },
        ] },
        select: { id: true, clinicId: true },
        orderBy: [{ scheduledFor: 'asc' }, { id: 'asc' }],
        take: 100,
      });
      for (const notice of records) await this.deliver(notice.clinicId, notice.id);
    } catch {
      this.logger.warn('Business meeting outbox reconciliation will retry on the next cycle.');
    } finally {
      this.reconciling = false;
    }
  }

  /** One-time/hourly idempotent coverage for meetings confirmed before rollout. */
  private async backfillExistingReminders(now: Date): Promise<void> {
    const meetings = await this.database.client.portfolioMeeting.findMany({
      where: { status: 'CONFIRMED', startsAt: { gt: now } },
      select: { id: true, clinicId: true, status: true, startsAt: true, updatedAt: true },
      orderBy: [{ startsAt: 'asc' }, { id: 'asc' }],
      take: 500,
    });
    const notices = meetings.flatMap((meeting) =>
      planPortfolioReminders(meeting, now).map(({ kind, scheduledFor }) => ({
        clinicId: meeting.clinicId, meetingId: meeting.id, kind,
        scheduledFor, nextAttemptAt: scheduledFor,
      })),
    );
    if (notices.length) {
      await this.database.client.portfolioMeetingNotice.createMany({
        data: notices, skipDuplicates: true,
      });
    }
  }

  private async deliver(clinicId: string, id: string): Promise<MeetingCustomerNotification> {
    try {
      const result = await this.database.client.$transaction((tx) => this.prepare(tx, clinicId, id));
      if (result.job) await this.outbound.enqueueStaged(result.job);
      return result.notification;
    } catch {
      // A transient error leaves PENDING rows retryable; a staged message, if any,
      // remains linked to its notice so the next cycle does not stage a duplicate.
      this.logger.warn('Business meeting notice delivery encountered a retryable error.');
      return { state: 'PENDING', reason: 'WhatsApp update is queued for retry.' };
    }
  }

  private async prepare(tx: Prisma.TransactionClient, clinicId: string, id: string): Promise<DispatchResult> {
    await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtextextended(${id}, 0))::text`;
    const notice = await tx.portfolioMeetingNotice.findFirst({
      where: { id, clinicId }, include: { meeting: true },
    });
    if (!notice || notice.status === 'CANCELLED') {
      return { notification: { state: 'PENDING', reason: 'No active notification is scheduled.' } };
    }
    const current = notice.meeting;
    const isReminder = REMINDER_KINDS.includes(notice.kind);
    const outdated = isReminder
      ? current.status !== 'CONFIRMED' || current.startsAt <= new Date()
      : current.status !== notice.kind;
    if (outdated) {
      // Prevent a queued-but-not-yet-sent message from going out after cancellation.
      if (notice.messageId) {
        const message = await tx.message.findFirst({
          where: { id: notice.messageId, clinicId },
          select: { status: true, outboundSendState: true },
        });
        if (message && ['SENT', 'DELIVERED', 'READ'].includes(message.status)) {
          await tx.portfolioMeetingNotice.update({ where: { id }, data: { status: 'SENT' } });
          return { notification: { state: 'QUEUED', messageId: notice.messageId } };
        }
        if (message && message.outboundSendState !== 'NOT_STARTED') {
          // Provider delivery may already be in progress; do not falsify its outcome.
          return { notification: { state: 'QUEUED', messageId: notice.messageId } };
        }
        await tx.message.updateMany({
          where: { id: notice.messageId, clinicId, status: 'QUEUED', outboundSendState: 'NOT_STARTED' },
          data: { status: 'FAILED', failureCode: 'BUSINESS_MEETING_CHANGED' },
        });
      }
      await tx.portfolioMeetingNotice.update({ where: { id }, data: { status: 'CANCELLED' } });
      return { notification: { state: 'PENDING', reason: 'Notification cancelled because the meeting changed.' } };
    }
    if (notice.status === 'QUEUED' && notice.messageId) {
      const message = await tx.message.findFirst({ where: { id: notice.messageId, clinicId } });
      if (!message) return this.issue(tx, id, 'FAILED', 'STAGED_MESSAGE_NOT_FOUND');
      if (['SENT', 'DELIVERED', 'READ'].includes(message.status)) {
        await tx.portfolioMeetingNotice.update({ where: { id }, data: { status: 'SENT', lastError: null } });
        return { notification: { state: 'QUEUED', messageId: message.id } };
      }
      if (message.status === 'FAILED' && message.failureCode !== 'OUTBOUND_QUEUE_UNAVAILABLE') {
        return this.issue(tx, id, 'FAILED', message.failureCode ?? 'WHATSAPP_DELIVERY_FAILED');
      }
      if (message.status === 'FAILED' && message.failureCode === 'OUTBOUND_QUEUE_UNAVAILABLE') {
        await tx.message.updateMany({
          where: { id: message.id, clinicId, status: 'FAILED', outboundSendState: 'NOT_STARTED' },
          data: { status: 'QUEUED', failureCode: null, failureMessage: null },
        });
      }
      if (message.outboundSendState !== 'NOT_STARTED') {
        return { notification: { state: 'QUEUED', messageId: message.id } };
      }
      const conversation = await tx.conversation.findFirst({
        where: { clinicId, id: message.conversationId }, select: { whatsappPhoneNumberId: true },
      });
      const connection = conversation && await tx.whatsAppConnection.findFirst({
        where: { clinicId, provider: 'META', connectionStatus: 'CONNECTED', phoneNumberId: conversation.whatsappPhoneNumberId },
        select: { id: true },
      });
      if (!connection) return this.issue(tx, id, 'FAILED', 'WHATSAPP_CONNECTION_UNAVAILABLE');
      return {
        notification: { state: 'QUEUED', messageId: message.id },
        job: { clinicId, messageId: message.id, whatsappConnectionId: connection.id },
      };
    }
    if (notice.status !== 'PENDING' || notice.scheduledFor > new Date() || notice.nextAttemptAt > new Date()) {
      return { notification: { state: 'PENDING', reason: 'Notification is scheduled.' } };
    }

    const patient = await tx.patient.findFirst({
      where: { clinicId, whatsappE164: current.customerPhone, deletedAt: null }, select: { id: true },
    });
    if (!patient) return this.issue(tx, id, 'MANUAL_REQUIRED', 'No WhatsApp customer is registered for this meeting.');
    const conversation = await tx.conversation.findFirst({
      where: { clinicId, patientId: patient.id, status: 'OPEN' },
      orderBy: [{ lastInboundAt: 'desc' }, { id: 'asc' }], select: { id: true },
    });
    if (!conversation) return this.issue(tx, id, 'MANUAL_REQUIRED', 'No open WhatsApp conversation exists.');
    const [calendar, clinic] = await Promise.all([
      tx.portfolioCalendar.findUnique({ where: { clinicId }, select: { timezone: true } }),
      tx.clinic.findUniqueOrThrow({ where: { id: clinicId }, select: { timezone: true, name: true } }),
    ]);
    const timezone = calendar?.timezone ?? clinic.timezone;
    const meetingStatus = current.status as 'CONFIRMED' | 'REJECTED' | 'CANCELLED';
    const confirmation = formatBusinessMeetingNotice({
      startsAt: current.startsAt, endsAt: current.endsAt, status: meetingStatus,
    }, timezone);
    const content: OutboundMessageContent = {
      type: 'TEXT',
      text: isReminder ? `Reminder: ${confirmation}` : confirmation,
    };

    let job: OutboundMessageJobData;
    try {
      job = await this.outbound.stageMessage(tx, { clinicId, conversationId: conversation.id, senderType: 'SYSTEM', content });
    } catch (error) {
      if (!(error instanceof MessagingWindowClosedError)) {
        if (notice.attempts >= 4) return this.issue(tx, id, 'FAILED', 'WHATSAPP_STAGING_FAILED');
        await tx.portfolioMeetingNotice.update({
          where: { id }, data: {
            attempts: { increment: 1 },
            nextAttemptAt: new Date(Date.now() + Math.min(3_600_000, 60_000 * 2 ** notice.attempts)),
            lastError: 'WHATSAPP_STAGING_RETRY',
          },
        });
        return { notification: { state: 'PENDING', reason: 'WhatsApp connection will be retried.' } };
      }
      const template = await tx.messageTemplate.findFirst({
        where: {
          clinicId, provider: 'META', approvalStatus: 'APPROVED',
          category: 'UTILITY', isActive: true,
          purpose: isReminder ? 'BUSINESS_MEETING_REMINDER' : 'BUSINESS_MEETING_STATUS',
        },
        orderBy: [{ updatedAt: 'desc' }, { id: 'asc' }],
      });
      if (!template) return this.issue(tx, id, 'MANUAL_REQUIRED', 'Approve and configure a Meta utility template for messages outside the 24-hour window.');
      let components: TemplateComponents;
      try {
        components = this.mapTemplate(template.componentsJson, template.parameterMappingJson, {
          BUSINESS_NAME: clinic.name,
          CUSTOMER_NAME: current.customerName,
          MEETING_DATETIME: this.localDateTime(current.startsAt, timezone),
          MEETING_STATUS: isReminder ? 'REMINDER' : meetingStatus,
        });
      } catch {
        return this.issue(tx, id, 'MANUAL_REQUIRED', 'Business utility template parameters must be configured correctly.');
      }
      try {
        job = await this.outbound.stageMessage(tx, {
          clinicId, conversationId: conversation.id, senderType: 'SYSTEM',
          content: {
            type: 'TEMPLATE', templateName: template.providerTemplateName,
            languageCode: template.languageCode,
            ...(components.length ? { components } : {}),
          },
        });
      } catch {
        return this.issue(tx, id, 'FAILED', 'APPROVED_TEMPLATE_SEND_UNAVAILABLE');
      }
    }
    await tx.portfolioMeetingNotice.update({
      where: { id }, data: {
        messageId: job.messageId, status: 'QUEUED', lastError: null, attempts: { increment: 1 },
      },
    });
    return { notification: { state: 'QUEUED', messageId: job.messageId }, job };
  }

  private async issue(
    tx: Prisma.TransactionClient,
    id: string,
    status: 'FAILED' | 'MANUAL_REQUIRED',
    reason: string,
  ): Promise<DispatchResult> {
    await tx.portfolioMeetingNotice.update({ where: { id }, data: { status, lastError: reason } });
    return { notification: { state: status, reason } };
  }

  private localDateTime(value: Date, timezone: string): string {
    return new Intl.DateTimeFormat('en-IN', {
      timeZone: timezone, dateStyle: 'medium', timeStyle: 'short',
    }).format(value);
  }

  /** Explicit mapping: a template may never silently add a video URL or any marketing CTA. */
  private mapTemplate(
    componentsJson: Prisma.JsonValue,
    mappingJson: Prisma.JsonValue,
    values: Record<'BUSINESS_NAME' | 'CUSTOMER_NAME' | 'MEETING_DATETIME' | 'MEETING_STATUS', string>,
  ): TemplateComponents {
    if (!Array.isArray(componentsJson) || componentsJson.length !== 1) throw new Error('BODY_ONLY_TEMPLATE_REQUIRED');
    const [body] = componentsJson;
    if (!body || typeof body !== 'object' || Array.isArray(body) ||
        typeof body.type !== 'string' || body.type.toUpperCase() !== 'BODY' ||
        typeof body.text !== 'string' || /https?:\/\/|zoom\.|meet\.google|teams\.microsoft/i.test(body.text)) {
      throw new Error('INVALID_BUSINESS_UTILITY_TEMPLATE');
    }
    const slots = [...new Set([...body.text.matchAll(/\{\{(\d+)\}\}/g)].map((match) => Number(match[1])))].sort((a, b) => a - b);
    if (!Array.isArray(mappingJson) || slots.length !== mappingJson.length ||
        slots.some((slot, index) => slot !== index + 1) ||
        mappingJson.some((key) => typeof key !== 'string' || !(key in values))) {
      throw new Error('INVALID_BUSINESS_TEMPLATE_PARAMETERS');
    }
    if (!mappingJson.length) return [];
    return [{
      type: 'BODY',
      parameters: mappingJson.map((key) => ({ type: 'TEXT' as const, text: values[key as keyof typeof values] })),
    }];
  }
}
