import { Inject, Injectable } from '@nestjs/common';

import {
  operationalFailuresSchema,
  operationalReplayResultSchema,
  type OperationalFailures,
  type OperationalReplayResult,
} from '@clinic/contracts';

import { AuditService } from '../audit/audit.service.js';
import { currentRequestId } from '../common/request-context.js';
import { DatabaseService } from '../database/database.service.js';
import {
  REMINDER_QUEUE,
  type ReminderQueue,
} from '../reminders/reminder-queue.js';
import {
  OUTBOUND_MESSAGE_QUEUE,
  type OutboundMessageJobData,
  type OutboundMessageQueue,
} from '../whatsapp/outbound/outbound-message-queue.js';
import {
  WEBHOOK_QUEUE,
  type WebhookJobData,
  type WebhookQueue,
} from '../whatsapp/webhooks/webhook-queue.js';
import {
  operationalFailureNotFound,
  operationalFailureNotReplayable,
  operationalReplayUnavailable,
} from './operations.errors.js';

@Injectable()
export class OperationsService {
  constructor(
    private readonly database: DatabaseService,
    private readonly audit: AuditService,
    @Inject(WEBHOOK_QUEUE) private readonly webhooks: WebhookQueue,
    @Inject(OUTBOUND_MESSAGE_QUEUE)
    private readonly outbound: OutboundMessageQueue,
    @Inject(REMINDER_QUEUE) private readonly reminders: ReminderQueue,
  ) {}

  async failures(
    clinicId: string,
    limit: number,
  ): Promise<OperationalFailures> {
    const [messages, webhooks, reminders] = await Promise.all([
      this.database.client.message.findMany({
        include: {
          conversation: { select: { patient: { select: { name: true } } } },
        },
        orderBy: [{ updatedAt: 'desc' }, { id: 'desc' }],
        take: limit,
        where: {
          clinicId,
          direction: 'OUTBOUND',
          reminder: null,
          OR: [{ status: 'FAILED' }, { outboundSendState: 'UNCERTAIN' }],
        },
      }),
      this.database.client.webhookEvent.findMany({
        orderBy: [{ receivedAt: 'desc' }, { id: 'desc' }],
        take: limit,
        where: { clinicId, processingStatus: 'FAILED' },
      }),
      this.database.client.reminderRecord.findMany({
        include: { appointment: { select: { bookingReference: true } } },
        orderBy: [{ updatedAt: 'desc' }, { id: 'desc' }],
        take: limit,
        where: { clinicId, status: 'FAILED' },
      }),
    ]);
    return operationalFailuresSchema.parse({
      messages: messages.map((message) => ({
        code: message.failureCode,
        conversationId: message.conversationId,
        createdAt: message.createdAt.toISOString(),
        id: message.id,
        patientName: message.conversation.patient.name,
      })),
      reminders: reminders.map((reminder) => ({
        appointmentReference: reminder.appointment.bookingReference,
        code: reminder.lastError,
        id: reminder.id,
        reminderType: reminder.reminderType,
        scheduledFor: reminder.scheduledFor.toISOString(),
      })),
      webhooks: webhooks.map((webhook) => ({
        code: webhook.error,
        id: webhook.id,
        receivedAt: webhook.receivedAt.toISOString(),
        retryCount: webhook.retryCount,
      })),
    });
  }

  async replayWebhook(
    clinicId: string,
    webhookEventId: string,
    actorUserId: string,
  ): Promise<OperationalReplayResult> {
    const event = await this.database.client.webhookEvent.findFirst({
      where: { clinicId, id: webhookEventId },
    });
    if (event === null) throw operationalFailureNotFound();
    if (
      event.processingStatus !== 'FAILED' ||
      (typeof event.payloadJson === 'object' &&
        event.payloadJson !== null &&
        !Array.isArray(event.payloadJson) &&
        event.payloadJson.retained === false)
    ) {
      throw operationalFailureNotReplayable();
    }
    const job: WebhookJobData = {
      clinicId,
      webhookEventId: event.id,
      whatsappConnectionId: event.whatsappConnectionId,
    };
    const claimed = await this.database.client.webhookEvent.updateMany({
      data: { error: null, processedAt: null, processingStatus: 'RECEIVED' },
      where: { clinicId, id: event.id, processingStatus: 'FAILED' },
    });
    if (claimed.count !== 1) throw operationalFailureNotReplayable();
    try {
      await (this.webhooks.replay?.(job) ?? this.webhooks.enqueue(job));
    } catch {
      await this.database.client.webhookEvent.updateMany({
        data: {
          error: 'WEBHOOK_REPLAY_QUEUE_UNAVAILABLE',
          processingStatus: 'FAILED',
        },
        where: { clinicId, id: event.id, processingStatus: 'RECEIVED' },
      });
      throw operationalReplayUnavailable();
    }
    await this.auditReplay(clinicId, actorUserId, event.id, 'WEBHOOK_EVENT');
    return operationalReplayResultSchema.parse({
      id: event.id,
      status: 'QUEUED',
    });
  }

  async replayMessage(
    clinicId: string,
    messageId: string,
    actorUserId: string,
  ): Promise<OperationalReplayResult> {
    const message = await this.database.client.message.findFirst({
      include: { conversation: true, reminder: true },
      where: { clinicId, direction: 'OUTBOUND', id: messageId },
    });
    if (message === null) throw operationalFailureNotFound();
    if (
      message.status !== 'FAILED' ||
      message.outboundSendState === 'SENDING' ||
      message.outboundSendState === 'UNCERTAIN'
    ) {
      throw operationalFailureNotReplayable();
    }
    if (message.reminder !== null) throw operationalFailureNotReplayable();
    const connection = await this.database.client.whatsAppConnection.findFirst({
      where: {
        clinicId,
        connectionStatus: 'CONNECTED',
        phoneNumberId: message.conversation.whatsappPhoneNumberId,
      },
    });
    if (connection === null) throw operationalFailureNotReplayable();
    const job: OutboundMessageJobData = {
      clinicId,
      messageId: message.id,
      whatsappConnectionId: connection.id,
    };
    const claimed = await this.database.client.message.updateMany({
      data: {
        failureCode: null,
        failureMessage: null,
        outboundSendStartedAt: null,
        outboundSendState: 'NOT_STARTED',
        status: 'QUEUED',
      },
      where: {
        clinicId,
        id: message.id,
        status: 'FAILED',
        outboundSendState: message.outboundSendState,
      },
    });
    if (claimed.count !== 1) throw operationalFailureNotReplayable();
    try {
      await (this.outbound.replay?.(job) ?? this.outbound.enqueue(job));
    } catch {
      await this.database.client.message.updateMany({
        data: {
          failureCode: 'OUTBOUND_REPLAY_QUEUE_UNAVAILABLE',
          failureMessage: 'The outbound replay queue is unavailable.',
          outboundSendState: 'REJECTED',
          status: 'FAILED',
        },
        where: {
          clinicId,
          id: message.id,
          status: 'QUEUED',
          outboundSendState: 'NOT_STARTED',
        },
      });
      throw operationalReplayUnavailable();
    }
    await this.auditReplay(clinicId, actorUserId, message.id, 'MESSAGE');
    return operationalReplayResultSchema.parse({
      id: message.id,
      status: 'QUEUED',
    });
  }

  async replayReminder(
    clinicId: string,
    reminderId: string,
    actorUserId: string,
  ): Promise<OperationalReplayResult> {
    const reminder = await this.database.client.reminderRecord.findFirst({
      include: { message: true },
      where: { clinicId, id: reminderId },
    });
    if (reminder === null) throw operationalFailureNotFound();
    if (reminder.status !== 'FAILED') throw operationalFailureNotReplayable();
    await this.database.client.$transaction(async (transaction) => {
      const claimed = await transaction.reminderRecord.updateMany({
        data: { lastError: null, status: 'SCHEDULED' },
        where: { clinicId, id: reminder.id, status: 'FAILED' },
      });
      if (claimed.count !== 1) throw operationalFailureNotReplayable();
      if (reminder.message !== null) {
        const reset = await transaction.message.updateMany({
          data: {
            failureCode: null,
            failureMessage: null,
            outboundSendStartedAt: null,
            outboundSendState: 'NOT_STARTED',
            status: 'QUEUED',
          },
          where: {
            clinicId,
            id: reminder.message.id,
            status: 'FAILED',
            outboundSendState: { notIn: ['SENDING', 'UNCERTAIN'] },
          },
        });
        if (reset.count !== 1) throw operationalFailureNotReplayable();
      }
    });
    try {
      await this.reminders.cancel(reminder.id);
      await this.reminders.enqueue(
        { clinicId, reminderId: reminder.id },
        new Date(),
      );
    } catch {
      await this.database.client.reminderRecord.updateMany({
        data: {
          lastError: 'REMINDER_REPLAY_QUEUE_UNAVAILABLE',
          status: 'FAILED',
        },
        where: { clinicId, id: reminder.id, status: 'SCHEDULED' },
      });
      if (reminder.message !== null) {
        await this.database.client.message.updateMany({
          data: {
            failureCode:
              reminder.message.failureCode ??
              'REMINDER_REPLAY_QUEUE_UNAVAILABLE',
            failureMessage: reminder.message.failureMessage,
            outboundSendState: 'REJECTED',
            status: 'FAILED',
          },
          where: {
            clinicId,
            id: reminder.message.id,
            status: 'QUEUED',
            outboundSendState: 'NOT_STARTED',
          },
        });
      }
      throw operationalReplayUnavailable();
    }
    await this.auditReplay(clinicId, actorUserId, reminder.id, 'REMINDER');
    return operationalReplayResultSchema.parse({
      id: reminder.id,
      status: 'QUEUED',
    });
  }

  private async auditReplay(
    clinicId: string,
    actorUserId: string,
    entityId: string,
    entityType: string,
  ): Promise<void> {
    await this.audit.record(this.database.client, {
      action: 'OPERATION_REPLAY_QUEUED',
      actorUserId,
      after: { status: 'QUEUED' },
      before: { status: 'FAILED' },
      clinicId,
      entityId,
      entityType,
      requestId: currentRequestId(),
    });
  }
}
