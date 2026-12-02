import { Injectable } from '@nestjs/common';
import { UnrecoverableError } from 'bullmq';
import { DateTime } from 'luxon';

import { templateParameterSourceSchema } from '@clinic/contracts';
import type { Prisma } from '@clinic/database';

import { DatabaseService } from '../database/database.service.js';
import { EntitlementService } from '../entitlements/entitlement.service.js';
import type { OutboundMessageJobData } from '../whatsapp/outbound/outbound-message-queue.js';
import {
  OutboundMessageError,
  OutboundMessageService,
} from '../whatsapp/outbound/outbound-message.service.js';
import type { OutboundMessageContent } from '../whatsapp/outbound/outbound-message.types.js';
import type { ReminderJobData } from './reminder-queue.js';

@Injectable()
export class ReminderProcessor {
  constructor(
    private readonly database: DatabaseService,
    private readonly outbound: OutboundMessageService,
    private readonly entitlements: EntitlementService,
  ) {}

  async process(data: ReminderJobData): Promise<void> {
    if (
      !(await this.entitlements.hasActiveFeatures(data.clinicId, [
        'whatsapp',
        'reminders',
      ]))
    ) {
      await this.database.client.reminderRecord.updateMany({
        data: {
          lastError: 'PLAN_FEATURE_NOT_AVAILABLE',
          status: 'CANCELLED',
        },
        where: {
          clinicId: data.clinicId,
          id: data.reminderId,
          status: 'SCHEDULED',
        },
      });
      return;
    }
    const job = await this.database.client.$transaction((transaction) =>
      this.stage(transaction, data),
    );
    if (job === null) return;
    try {
      await this.outbound.enqueueStaged(job);
    } catch (error: unknown) {
      await this.database.client.reminderRecord.updateMany({
        data: { lastError: 'OUTBOUND_QUEUE_UNAVAILABLE' },
        where: {
          clinicId: data.clinicId,
          id: data.reminderId,
          status: 'SCHEDULED',
        },
      });
      throw error;
    }
  }

  /** A staged outbound is recovered by the outbound dispatcher, not failed here. */
  async markRetryExhausted(data: ReminderJobData): Promise<void> {
    await this.database.client.reminderRecord.updateMany({
      where: {
        clinicId: data.clinicId,
        id: data.reminderId,
        status: 'SCHEDULED',
        OR: [{ messageId: null }, { message: { is: { status: 'FAILED' } } }],
      },
      data: { lastError: 'REMINDER_RETRY_EXHAUSTED', status: 'FAILED' },
    });
  }

  private async stage(
    transaction: Prisma.TransactionClient,
    data: ReminderJobData,
  ): Promise<OutboundMessageJobData | null> {
    await transaction.$queryRaw`SELECT pg_advisory_xact_lock(hashtextextended(${data.reminderId}, 0))::text`;
    const reminder = await transaction.reminderRecord.findFirst({
      include: {
        appointment: {
          include: {
            clinic: { select: { name: true } },
            doctor: { select: { name: true } },
            patient: { select: { name: true } },
            tokenQueueEntry: {
              include: {
                queueSession: { select: { startsAt: true } },
              },
            },
          },
        },
        message: true,
      },
      where: { clinicId: data.clinicId, id: data.reminderId },
    });
    if (reminder === null) throw new UnrecoverableError('REMINDER_NOT_FOUND');
    if (reminder.status !== 'SCHEDULED') return null;
    if (
      reminder.appointment.status !== 'CONFIRMED' ||
      this.presentationStart(reminder.appointment) <= new Date()
    ) {
      await transaction.reminderRecord.update({
        data: { status: 'CANCELLED' },
        where: { id: reminder.id },
      });
      return null;
    }
    if (reminder.message !== null) {
      if (['SENT', 'DELIVERED', 'READ'].includes(reminder.message.status)) {
        await transaction.reminderRecord.update({
          data: {
            lastError: null,
            providerMessageId: reminder.message.providerMessageId,
            status: 'SENT',
          },
          where: { id: reminder.id },
        });
        return null;
      }
      if (reminder.message.status === 'FAILED') {
        if (reminder.message.failureCode !== 'OUTBOUND_QUEUE_UNAVAILABLE') {
          await this.fail(
            transaction,
            reminder.id,
            reminder.message.failureCode ?? 'REMINDER_SEND_FAILED',
          );
          return null;
        }
        await transaction.message.update({
          data: { failureCode: null, failureMessage: null, status: 'QUEUED' },
          where: { id: reminder.message.id },
        });
      }
      return this.outboundJob(
        transaction,
        data.clinicId,
        reminder.message.id,
        reminder.id,
      );
    }

    await transaction.reminderRecord.update({
      data: { attempts: { increment: 1 }, lastError: null },
      where: { id: reminder.id },
    });
    const template = await transaction.messageTemplate.findFirst({
      orderBy: [{ updatedAt: 'desc' }, { id: 'asc' }],
      where: {
        approvalStatus: 'APPROVED',
        clinicId: data.clinicId,
        isActive: true,
        provider: 'META',
        purpose: 'APPOINTMENT_REMINDER',
      },
    });
    if (template === null) {
      await this.fail(
        transaction,
        reminder.id,
        'REMINDER_TEMPLATE_UNAVAILABLE',
      );
      return null;
    }
    const conversation = await transaction.conversation.findFirst({
      orderBy: [{ lastMessageAt: 'desc' }, { id: 'asc' }],
      where: {
        clinicId: data.clinicId,
        patientId: reminder.appointment.patientId,
        status: 'OPEN',
      },
    });
    if (conversation === null) {
      await this.fail(
        transaction,
        reminder.id,
        'REMINDER_CONVERSATION_UNAVAILABLE',
      );
      return null;
    }
    let job: OutboundMessageJobData;
    let components: NonNullable<
      Extract<OutboundMessageContent, { type: 'TEMPLATE' }>['components']
    >;
    try {
      components = this.reminderComponents(
        template.componentsJson,
        template.parameterMappingJson,
        reminder.appointment,
      );
    } catch {
      await this.fail(
        transaction,
        reminder.id,
        'REMINDER_TEMPLATE_MAPPING_INVALID',
      );
      return null;
    }
    try {
      job = await this.outbound.stageMessage(transaction, {
        clinicId: data.clinicId,
        content: {
          ...(components.length === 0 ? {} : { components }),
          languageCode: template.languageCode,
          templateName: template.providerTemplateName,
          type: 'TEMPLATE',
        },
        conversationId: conversation.id,
        senderType: 'SYSTEM',
      });
    } catch (error: unknown) {
      const code =
        error instanceof OutboundMessageError
          ? error.code
          : 'REMINDER_CONFIGURATION_INVALID';
      await this.fail(transaction, reminder.id, code);
      return null;
    }
    await transaction.reminderRecord.update({
      data: { messageId: job.messageId },
      where: { id: reminder.id },
    });
    return job;
  }

  private async outboundJob(
    transaction: Prisma.TransactionClient,
    clinicId: string,
    messageId: string,
    reminderId: string,
  ): Promise<OutboundMessageJobData | null> {
    const message = await transaction.message.findFirstOrThrow({
      include: { conversation: true },
      where: { clinicId, id: messageId },
    });
    const connection = await transaction.whatsAppConnection.findFirst({
      where: {
        clinicId,
        connectionStatus: 'CONNECTED',
        phoneNumberId: message.conversation.whatsappPhoneNumberId,
        provider: 'META',
      },
    });
    if (connection === null) {
      await this.fail(
        transaction,
        reminderId,
        'WHATSAPP_CONNECTION_UNAVAILABLE',
      );
      return null;
    }
    return { clinicId, messageId, whatsappConnectionId: connection.id };
  }

  private async fail(
    transaction: Prisma.TransactionClient,
    reminderId: string,
    code: string,
  ): Promise<void> {
    await transaction.reminderRecord.update({
      data: { lastError: code, status: 'FAILED' },
      where: { id: reminderId },
    });
  }

  private reminderComponents(
    componentsJson: Prisma.JsonValue,
    mappingJson: Prisma.JsonValue,
    appointment: {
      bookingReference: string;
      clinic: { name: string };
      doctor: { name: string };
      patient: { name: string | null };
      startAt: Date;
      timezone: string;
      bookingMode: 'TIME_SLOT' | 'TOKEN_QUEUE';
      tokenQueueEntry: {
        queueSession: { startsAt: Date };
      } | null;
    },
  ): NonNullable<
    Extract<OutboundMessageContent, { type: 'TEMPLATE' }>['components']
  > {
    if (!Array.isArray(componentsJson)) throw new Error('INVALID_COMPONENTS');
    const body = componentsJson.find(
      (component) =>
        typeof component === 'object' &&
        component !== null &&
        !Array.isArray(component) &&
        typeof component.type === 'string' &&
        component.type.toUpperCase() === 'BODY',
    );
    const text =
      typeof body === 'object' &&
      body !== null &&
      !Array.isArray(body) &&
      typeof body.text === 'string'
        ? body.text
        : '';
    const placeholders = [...text.matchAll(/\{\{(\d+)\}\}/g)].map((match) =>
      Number(match[1]),
    );
    const unique = [...new Set(placeholders)].sort(
      (left, right) => left - right,
    );
    if (unique.some((position, index) => position !== index + 1)) {
      throw new Error('NON_CONTIGUOUS_TEMPLATE_PARAMETERS');
    }
    const mappings = templateParameterSourceSchema
      .array()
      .safeParse(mappingJson);
    if (!mappings.success || mappings.data.length !== unique.length) {
      throw new Error('TEMPLATE_PARAMETER_MAPPING_MISMATCH');
    }
    if (mappings.data.length === 0) return [];
    const localStart = DateTime.fromJSDate(
      this.presentationStart(appointment),
      {
        zone: appointment.timezone,
      },
    );
    if (!localStart.isValid) throw new Error('APPOINTMENT_TIME_INVALID');
    const patientName = appointment.patient.name?.trim();
    const values: Partial<Record<(typeof mappings.data)[number], string>> = {
      APPOINTMENT_LOCAL_DATETIME: localStart.toFormat("ccc, LLL d 'at' h:mm a"),
      BOOKING_REFERENCE: appointment.bookingReference,
      CLINIC_NAME: appointment.clinic.name,
      DOCTOR_NAME: appointment.doctor.name,
      PATIENT_NAME:
        patientName === undefined || patientName === ''
          ? 'Patient'
          : patientName,
    };
    return [
      {
        parameters: mappings.data.map((source) => {
          const text = values[source];
          if (text === undefined) {
            throw new Error('REMINDER_TEMPLATE_MAPPING_INVALID');
          }
          return { text, type: 'TEXT' as const };
        }),
        type: 'BODY',
      },
    ];
  }

  private presentationStart(appointment: {
    bookingMode: 'TIME_SLOT' | 'TOKEN_QUEUE';
    startAt: Date;
    tokenQueueEntry: { queueSession: { startsAt: Date } } | null;
  }): Date {
    return appointment.bookingMode === 'TOKEN_QUEUE' &&
      appointment.tokenQueueEntry !== null
      ? appointment.tokenQueueEntry.queueSession.startsAt
      : appointment.startAt;
  }
}
