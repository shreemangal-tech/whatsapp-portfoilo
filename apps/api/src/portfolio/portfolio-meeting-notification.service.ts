import {
  Injectable,
  Logger,
  type OnApplicationBootstrap,
  type OnApplicationShutdown,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { businessMeetingTemplateMappings } from '@clinic/contracts';
import type { Prisma } from '@clinic/database';
import type { OutboundMessageContent } from '../whatsapp/outbound/outbound-message.types.js';
import type { OutboundMessageJobData } from '../whatsapp/outbound/outbound-message-queue.js';

import { DatabaseService } from '../database/database.service.js';
import { OutboundMessageService } from '../whatsapp/outbound/outbound-message.service.js';
import {
  isPortfolioNoticeCurrent,
  isPortfolioReminder,
  planPortfolioReminders,
} from './portfolio-reminder-policy.js';

interface Meeting {
  id: string;
  clinicId: string;
  status: string;
}
export type MeetingCustomerNotification =
  | { state: 'QUEUED' | 'SENT'; messageId: string }
  | { state: 'PENDING'; reason: string }
  | { state: 'MANUAL_REQUIRED'; reason: string }
  | { state: 'FAILED'; reason: string };

interface DispatchResult {
  notification: MeetingCustomerNotification;
  job?: OutboundMessageJobData;
  recover?: boolean;
}
const STATUS_KINDS = ['CONFIRMED', 'REJECTED', 'CANCELLED'];

/**
 * Durable, tenant-scoped dispatcher. A status change and its notice are committed
 * together. Staging the outbound message and linking it to its notice are also
 * atomic. The reconciler re-enqueues the SAME message ID after a crash.
 * Never bypass the proven WhatsApp policy or promise delivery before provider ACK.
 */
@Injectable()
export class PortfolioMeetingNotificationService
  implements OnApplicationBootstrap, OnApplicationShutdown
{
  private readonly logger = new Logger(
    PortfolioMeetingNotificationService.name,
  );
  private interval?: ReturnType<typeof setInterval>;
  private reconciling = false;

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
    if (
      flag === 'false' ||
      (flag === undefined && this.config.get<string>('NODE_ENV') === 'test')
    )
      return;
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
    try {
      const notice =
        await this.database.client.portfolioMeetingNotice.findFirst({
          where: {
            clinicId: meeting.clinicId,
            meetingId: meeting.id,
            kind: meeting.status,
          },
          select: { id: true },
        });
      if (notice) return await this.deliver(meeting.clinicId, notice.id);
    } catch {
      this.logger.warn(
        'Business meeting notice lookup will retry during reconciliation.',
      );
    }
    return { state: 'PENDING', reason: 'Customer update is being prepared.' };
  }

  async reconcile(): Promise<void> {
    if (this.reconciling) return;
    this.reconciling = true;
    try {
      const now = new Date();
      const records =
        await this.database.client.portfolioMeetingNotice.findMany({
          where: {
            OR: [
              {
                status: 'PENDING',
                scheduledFor: { lte: now },
                nextAttemptAt: { lte: now },
              },
              { status: 'QUEUED', nextAttemptAt: { lte: now } },
            ],
          },
          select: { id: true, clinicId: true },
          orderBy: [{ nextAttemptAt: 'asc' }, { id: 'asc' }],
          take: 100,
        });
      for (const notice of records)
        await this.deliver(notice.clinicId, notice.id);
      await this.backfillExistingReminders(now);
    } catch {
      this.logger.warn(
        'Business meeting outbox reconciliation will retry on the next cycle.',
      );
    } finally {
      this.reconciling = false;
    }
  }

  /** Bounded recovery scans only meetings still missing eligible reminders. */
  private async backfillExistingReminders(now: Date): Promise<void> {
    const meetings = await this.database.client.portfolioMeeting.findMany({
      where: {
        status: 'CONFIRMED',
        OR: [
          {
            startsAt: { gt: new Date(now.getTime() + 86_400_000) },
            notices: { none: { kind: 'DAY_BEFORE' } },
          },
          {
            startsAt: { gt: new Date(now.getTime() + 3_600_000) },
            notices: { none: { kind: 'HOUR_BEFORE' } },
          },
        ],
      },
      select: {
        id: true,
        clinicId: true,
        status: true,
        startsAt: true,
        updatedAt: true,
      },
      orderBy: [{ startsAt: 'asc' }, { id: 'asc' }],
      take: 500,
    });
    const notices = meetings.flatMap((meeting) =>
      planPortfolioReminders(meeting, now).map(({ kind, scheduledFor }) => ({
        clinicId: meeting.clinicId,
        meetingId: meeting.id,
        kind,
        scheduledFor,
        nextAttemptAt: scheduledFor,
      })),
    );
    if (notices.length) {
      await this.database.client.portfolioMeetingNotice.createMany({
        data: notices,
        skipDuplicates: true,
      });
    }
  }

  private async deliver(
    clinicId: string,
    id: string,
  ): Promise<MeetingCustomerNotification> {
    try {
      const result = await this.database.client.$transaction((tx) =>
        this.prepare(tx, clinicId, id),
      );
      if (result.job) {
        if (result.recover) await this.outbound.enqueueStaged(result.job, true);
        else await this.outbound.enqueueStaged(result.job);
      }
      return result.notification;
    } catch {
      // A transient error leaves PENDING rows retryable; a staged message, if any,
      // remains linked to its notice so the next cycle does not stage a duplicate.
      this.logger.warn(
        'Business meeting notice delivery encountered a retryable error.',
      );
      return {
        state: 'PENDING',
        reason: 'WhatsApp update is queued for retry.',
      };
    }
  }

  private async prepare(
    tx: Prisma.TransactionClient,
    clinicId: string,
    id: string,
  ): Promise<DispatchResult> {
    // Decisions take an exclusive tenant lock before they change the meeting.
    await tx.$queryRaw`SELECT id FROM clinics WHERE id = ${clinicId}::uuid FOR SHARE`;
    await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtextextended(${id}, 0))::text`;
    const notice = await tx.portfolioMeetingNotice.findFirst({
      where: { id, clinicId },
      include: { meeting: true },
    });
    if (!notice || notice.status === 'CANCELLED') {
      return {
        notification: {
          state: 'PENDING',
          reason: 'No active notification is scheduled.',
        },
      };
    }
    const current = notice.meeting;
    if (notice.status === 'SENT' && notice.messageId) {
      return { notification: { state: 'SENT', messageId: notice.messageId } };
    }
    if (notice.status === 'FAILED' || notice.status === 'MANUAL_REQUIRED') {
      return {
        notification: {
          state: notice.status,
          reason: notice.lastError ?? 'WhatsApp follow-up needed.',
        },
      };
    }
    if (
      !isPortfolioNoticeCurrent(
        notice.kind,
        current,
        new Date(),
        notice.scheduledFor,
      )
    ) {
      // Prevent a queued-but-not-yet-sent message from going out after cancellation.
      if (notice.messageId) {
        const message = await tx.message.findFirst({
          where: { id: notice.messageId, clinicId },
          select: { status: true, outboundSendState: true },
        });
        if (
          message &&
          (message.status === 'FAILED' ||
            message.outboundSendState !== 'NOT_STARTED')
        ) {
          return this.reconcileStaged(
            tx,
            id,
            clinicId,
            notice.messageId,
            false,
          );
        }
        await tx.message.updateMany({
          where: {
            id: notice.messageId,
            clinicId,
            status: 'QUEUED',
            outboundSendState: 'NOT_STARTED',
          },
          data: { status: 'FAILED', failureCode: 'BUSINESS_MEETING_CHANGED' },
        });
      }
      await tx.portfolioMeetingNotice.update({
        where: { id },
        data: { status: 'CANCELLED' },
      });
      return {
        notification: {
          state: 'PENDING',
          reason: 'Notification cancelled because the meeting changed.',
        },
      };
    }
    if (notice.status === 'QUEUED' && notice.messageId) {
      return this.reconcileStaged(tx, id, clinicId, notice.messageId, true);
    }
    return this.stage(tx, notice);
  }

  private async reconcileStaged(
    tx: Prisma.TransactionClient,
    id: string,
    clinicId: string,
    messageId: string,
    canRecover: boolean,
  ): Promise<DispatchResult> {
    const message = await tx.message.findFirst({
      where: { id: messageId, clinicId },
    });
    if (!message)
      return this.issue(tx, id, 'FAILED', 'STAGED_MESSAGE_NOT_FOUND');
    if (['SENT', 'DELIVERED', 'READ'].includes(message.status)) {
      await tx.portfolioMeetingNotice.update({
        where: { id },
        data: { status: 'SENT', lastError: null },
      });
      return { notification: { state: 'SENT', messageId: message.id } };
    }
    const reconnectFailure =
      message.status === 'FAILED' &&
      message.outboundSendState === 'REJECTED' &&
      message.providerMessageId === null &&
      (message.failureCode === 'WHATSAPP_CONNECTION_UNAVAILABLE' ||
        message.failureCode === 'PROVIDER_AUTHENTICATION_FAILED');
    if (
      message.status === 'FAILED' &&
      !canRecover &&
      (reconnectFailure || message.failureCode === 'OUTBOUND_QUEUE_UNAVAILABLE')
    ) {
      await tx.portfolioMeetingNotice.update({
        where: { id },
        data: { status: 'CANCELLED' },
      });
      return {
        notification: {
          state: 'PENDING',
          reason: 'Notification expired or was cancelled.',
        },
      };
    }
    if (
      message.status === 'FAILED' &&
      !reconnectFailure &&
      message.failureCode !== 'OUTBOUND_QUEUE_UNAVAILABLE'
    ) {
      if (message.failureCode === 'BUSINESS_MEETING_CHANGED') {
        await tx.portfolioMeetingNotice.update({
          where: { id },
          data: { status: 'CANCELLED' },
        });
        return {
          notification: {
            state: 'PENDING',
            reason: 'Notification expired or was cancelled.',
          },
        };
      }
      if (
        message.failureCode === 'MESSAGING_WINDOW_CLOSED' ||
        message.failureCode === 'BUSINESS_TEMPLATE_UNAVAILABLE'
      ) {
        return this.issue(
          tx,
          id,
          'MANUAL_REQUIRED',
          'Review WhatsApp utility template approval and send a customer update if needed.',
        );
      }
      return this.issue(
        tx,
        id,
        'FAILED',
        message.failureCode ?? 'WHATSAPP_DELIVERY_FAILED',
      );
    }
    if (
      message.status === 'FAILED' &&
      message.failureCode === 'OUTBOUND_QUEUE_UNAVAILABLE'
    ) {
      await tx.message.updateMany({
        where: {
          id: message.id,
          clinicId,
          status: 'FAILED',
          outboundSendState: 'NOT_STARTED',
        },
        data: { status: 'QUEUED', failureCode: null, failureMessage: null },
      });
    }
    const nextAttemptAt = new Date(Date.now() + 60_000);
    if (message.outboundSendState === 'UNCERTAIN') {
      await tx.portfolioMeetingNotice.update({
        where: { id },
        data: { lastError: 'OUTBOUND_DELIVERY_UNCERTAIN', nextAttemptAt },
      });
      return {
        notification: {
          state: 'PENDING',
          reason: 'Waiting for a provider delivery update.',
        },
      };
    }
    if (
      !reconnectFailure &&
      message.outboundSendState !== 'NOT_STARTED' &&
      message.outboundSendState !== 'SENDING'
    ) {
      await tx.portfolioMeetingNotice.update({
        where: { id },
        data: { nextAttemptAt },
      });
      return { notification: { state: 'QUEUED', messageId: message.id } };
    }
    const conversation = await tx.conversation.findFirst({
      where: { clinicId, id: message.conversationId },
      select: { whatsappPhoneNumberId: true },
    });
    const connection =
      conversation &&
      (await tx.whatsAppConnection.findFirst({
        where: {
          clinicId,
          provider: 'META',
          connectionStatus: 'CONNECTED',
          phoneNumberId: conversation.whatsappPhoneNumberId,
        },
        select: { id: true, credentialsStatus: true },
      }));
    if (
      !connection ||
      (reconnectFailure && connection.credentialsStatus !== 'VALIDATED')
    ) {
      await tx.portfolioMeetingNotice.update({
        where: { id },
        data: { nextAttemptAt },
      });
      return {
        notification: {
          state: 'PENDING',
          reason: 'Waiting for WhatsApp to reconnect.',
        },
      };
    }
    if (reconnectFailure) {
      const reset = await tx.message.updateMany({
        where: {
          clinicId,
          id: message.id,
          status: 'FAILED',
          outboundSendState: 'REJECTED',
          providerMessageId: null,
          failureCode: message.failureCode,
        },
        data: {
          status: 'QUEUED',
          outboundSendState: 'NOT_STARTED',
          failureCode: 'OUTBOUND_QUEUE_UNAVAILABLE',
          failureMessage: null,
        },
      });
      if (!reset.count)
        return {
          notification: {
            state: 'PENDING',
            reason: 'Waiting for message status.',
          },
        };
    }
    await tx.portfolioMeetingNotice.update({
      where: { id },
      data: { nextAttemptAt },
    });
    return {
      notification: { state: 'QUEUED', messageId: message.id },
      job: {
        clinicId,
        messageId: message.id,
        whatsappConnectionId: connection.id,
      },
      recover: true,
    };
  }

  private async stage(
    tx: Prisma.TransactionClient,
    notice: Prisma.PortfolioMeetingNoticeGetPayload<{
      include: { meeting: true };
    }>,
  ): Promise<DispatchResult> {
    const { clinicId, id, meeting: current } = notice;
    const isReminder = isPortfolioReminder(notice.kind);
    if (
      notice.status !== 'PENDING' ||
      notice.scheduledFor > new Date() ||
      notice.nextAttemptAt > new Date()
    ) {
      return {
        notification: {
          state: 'PENDING',
          reason: 'Notification is scheduled.',
        },
      };
    }

    const patient = await tx.patient.findFirst({
      where: { clinicId, whatsappE164: current.customerPhone, deletedAt: null },
      select: { id: true },
    });
    if (!patient)
      return this.issue(
        tx,
        id,
        'MANUAL_REQUIRED',
        'No WhatsApp customer is registered for this meeting.',
      );
    const conversation = await tx.conversation.findFirst({
      where: { clinicId, patientId: patient.id, status: 'OPEN' },
      orderBy: [{ lastInboundAt: 'desc' }, { id: 'asc' }],
      select: { id: true },
    });
    if (!conversation)
      return this.issue(
        tx,
        id,
        'MANUAL_REQUIRED',
        'No open WhatsApp conversation exists.',
      );
    const [calendar, clinic] = await Promise.all([
      tx.portfolioCalendar.findUnique({
        where: { clinicId },
        select: { timezone: true },
      }),
      tx.clinic.findUniqueOrThrow({
        where: { id: clinicId },
        select: { timezone: true, portfolioActivatedAt: true },
      }),
    ]);
    if (!clinic.portfolioActivatedAt) {
      return this.issue(
        tx,
        id,
        'MANUAL_REQUIRED',
        'Activate business replies before sending meeting updates.',
      );
    }
    const timezone = calendar?.timezone ?? clinic.timezone;
    const meetingStatus = current.status as
      'CONFIRMED' | 'REJECTED' | 'CANCELLED';
    // No canned customer-facing status/reminder text is ever dispatched.
    // Only business-configured Meta-approved utility templates may be used,
    // including inside the 24-hour service window. Missing configuration
    // must request an owner follow-up instead of silently sending a script.
    const purpose = isReminder
      ? 'BUSINESS_MEETING_REMINDER'
      : 'BUSINESS_MEETING_STATUS';
    const template = await tx.messageTemplate.findFirst({
      where: {
        clinicId,
        provider: 'META',
        approvalStatus: 'APPROVED',
        category: 'UTILITY',
        isActive: true,
        purpose,
      },
      orderBy: [{ updatedAt: 'desc' }, { id: 'asc' }],
    });
    if (!template)
      return this.issue(
        tx,
        id,
        'MANUAL_REQUIRED',
        'The business must approve and configure a Meta utility template for meeting updates.',
      );
    const mappings = businessMeetingTemplateMappings(
      template.componentsJson,
      template.parameterMappingJson,
      purpose,
    );
    if (!mappings)
      return this.issue(
        tx,
        id,
        'MANUAL_REQUIRED',
        'Business utility template parameters must be configured correctly.',
      );
    const values = {
      MEETING_DATETIME: this.localDateTime(current.startsAt, timezone),
      MEETING_STATUS: meetingStatus,
    };
    const content: OutboundMessageContent = {
      type: 'TEMPLATE',
      templateName: template.providerTemplateName,
      languageCode: template.languageCode,
      components: [
        {
          type: 'BODY',
          parameters: mappings.map((key) => ({
            type: 'TEXT',
            text: values[key],
          })),
        },
      ],
    };
    let job: OutboundMessageJobData;
    try {
      job = await this.outbound.stageMessage(tx, {
        clinicId,
        conversationId: conversation.id,
        senderType: 'SYSTEM',
        content,
      });
    } catch {
      return this.issue(
        tx,
        id,
        'FAILED',
        'APPROVED_TEMPLATE_SEND_UNAVAILABLE',
      );
    }
    await tx.portfolioMeetingNotice.update({
          where: { id },
          data: {
            attempts: { increment: 1 },
            nextAttemptAt: new Date(
              Date.now() + Math.min(3_600_000, 60_000 * 2 ** notice.attempts),
            ),
            lastError: 'WHATSAPP_STAGING_RETRY',
          },
        });
        return {
          notification: {
            state: 'PENDING',
            reason: 'WhatsApp connection will be retried.',
          },
        };
      }
      const purpose = isReminder
        ? 'BUSINESS_MEETING_REMINDER'
        : 'BUSINESS_MEETING_STATUS';
      const template = await tx.messageTemplate.findFirst({
        where: {
          clinicId,
          provider: 'META',
          approvalStatus: 'APPROVED',
          category: 'UTILITY',
          isActive: true,
          purpose,
        },
        orderBy: [{ updatedAt: 'desc' }, { id: 'asc' }],
      });
      if (!template)
        return this.issue(
          tx,
          id,
          'MANUAL_REQUIRED',
          'Approve and configure a Meta utility template for messages outside the 24-hour window.',
        );
      const mappings = businessMeetingTemplateMappings(
        template.componentsJson,
        template.parameterMappingJson,
        purpose,
      );
      if (!mappings) {
        return this.issue(
          tx,
          id,
          'MANUAL_REQUIRED',
          'Business utility template parameters must be configured correctly.',
        );
      }
      const values = {
        MEETING_DATETIME: this.localDateTime(current.startsAt, timezone),
        MEETING_STATUS: meetingStatus,
      };
      try {
        job = await this.outbound.stageMessage(tx, {
          clinicId,
          conversationId: conversation.id,
          senderType: 'SYSTEM',
          content: {
            type: 'TEMPLATE',
            templateName: template.providerTemplateName,
            languageCode: template.languageCode,
            components: [
              {
                type: 'BODY',
                parameters: mappings.map((key) => ({
                  type: 'TEXT',
                  text: values[key],
                })),
              },
            ],
          },
        });
      } catch {
        return this.issue(
          tx,
          id,
          'FAILED',
          'APPROVED_TEMPLATE_SEND_UNAVAILABLE',
        );
      }
    }
    await tx.portfolioMeetingNotice.update({
      where: { id },
      data: {
        messageId: job.messageId,
        status: 'QUEUED',
        lastError: null,
        attempts: { increment: 1 },
        nextAttemptAt: new Date(Date.now() + 60_000),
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
    await tx.portfolioMeetingNotice.update({
      where: { id },
      data: { status, lastError: reason },
    });
    return { notification: { state: status, reason } };
  }

  private localDateTime(value: Date, timezone: string): string {
    return new Intl.DateTimeFormat('en-IN', {
      timeZone: timezone,
      year: 'numeric',
      month: 'short',
      day: 'numeric',
      hour: 'numeric',
      minute: '2-digit',
      timeZoneName: 'shortOffset',
    }).format(value);
  }
}
