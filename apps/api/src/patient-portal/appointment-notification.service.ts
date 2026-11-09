import { Injectable } from '@nestjs/common';
import {
  appointmentNotificationStatusSchema,
  type AppointmentNotificationDispatch,
  type AppointmentNotificationStatus,
} from '@clinic/contracts';
import type { Prisma } from '@clinic/database';

import { appointmentNotFound } from '../appointments/appointment.errors.js';
import { DatabaseService } from '../database/database.service.js';
import type { OutboundMessageJobData } from '../whatsapp/outbound/outbound-message-queue.js';
import {
  OutboundMessageService,
  type QueueOutboundMessageInput,
} from '../whatsapp/outbound/outbound-message.service.js';
import { confirmationTemplateMappings } from '../whatsapp/templates/appointment-confirmation-template.js';
import { AppointmentNotificationStager } from './appointment-notification-stager.service.js';

const CONFIGURATION_BLOCKERS = [
  'APPOINTMENT_CONFIRMATION_TEMPLATE_UNAVAILABLE',
  'WHATSAPP_CONNECTION_UNAVAILABLE',
] as const;

@Injectable()
export class AppointmentNotificationService {
  constructor(
    private readonly database: DatabaseService,
    private readonly outbound: OutboundMessageService,
    private readonly stager: AppointmentNotificationStager,
  ) {}

  async sendNewLink(
    clinicId: string,
    appointmentId: string,
    actorUserId: string,
  ): Promise<AppointmentNotificationDispatch> {
    const notificationId = await this.database.client.$transaction(
      (transaction) =>
        this.stager.stageInTransaction(
          transaction,
          clinicId,
          appointmentId,
          { actorType: 'USER', actorUserId },
          { deferRotation: true },
        ),
    );
    await this.dispatch(notificationId);
    const notification =
      await this.database.client.appointmentNotification.findFirstOrThrow({
        select: { status: true },
        where: { clinicId, id: notificationId },
      });
    return { notificationId, status: notification.status };
  }

  async latestStatus(
    clinicId: string,
    appointmentId: string,
  ): Promise<AppointmentNotificationStatus | null> {
    const appointment = await this.database.client.appointment.findFirst({
      select: { id: true },
      where: { clinicId, id: appointmentId },
    });
    if (appointment === null) throw appointmentNotFound();
    const notification =
      await this.database.client.appointmentNotification.findFirst({
        include: { message: { select: { status: true } } },
        orderBy: [{ generation: 'desc' }],
        where: { appointmentId, clinicId, purpose: 'APPOINTMENT_CONFIRMATION' },
      });
    return notification === null
      ? null
      : appointmentNotificationStatusSchema.parse({
          attempts: notification.attempts,
          deliveryStatus: notification.message?.status ?? null,
          failureCode: notification.lastError,
          notificationId: notification.id,
          status: notification.status,
          updatedAt: notification.updatedAt.toISOString(),
        });
  }

  async dispatch(notificationId: string): Promise<void> {
    const job = await this.database.client.$transaction((transaction) =>
      this.prepare(transaction, notificationId),
    );
    if (job === null) return;
    try {
      await this.outbound.enqueueStaged(job);
    } catch {
      await this.database.client.appointmentNotification.updateMany({
        data: { lastError: 'OUTBOUND_QUEUE_UNAVAILABLE', status: 'FAILED' },
        where: { id: notificationId, status: 'QUEUED' },
      });
    }
  }

  async reconcile(): Promise<void> {
    const pending = await this.database.client.appointmentNotification.findMany(
      {
        orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
        select: { id: true },
        take: 100,
        where: {
          OR: [
            { attempts: { lt: 10 }, status: 'PENDING' },
            { lastError: 'OUTBOUND_QUEUE_UNAVAILABLE', status: 'FAILED' },
            {
              lastError: { in: [...CONFIGURATION_BLOCKERS] },
              status: 'FAILED',
            },
          ],
        },
      },
    );
    for (const item of pending) await this.dispatch(item.id);
  }

  private async prepare(
    transaction: Prisma.TransactionClient,
    notificationId: string,
  ): Promise<OutboundMessageJobData | null> {
    const locator = await transaction.appointmentNotification.findUnique({
      select: { appointmentId: true, clinicId: true },
      where: { id: notificationId },
    });
    if (locator === null) return null;
    await transaction.$queryRaw`SELECT "id" FROM "appointments" WHERE "clinic_id" = ${locator.clinicId}::uuid AND "id" = ${locator.appointmentId}::uuid FOR UPDATE`;
    await transaction.$queryRaw`SELECT "id" FROM "appointment_notifications" WHERE "id" = ${notificationId}::uuid FOR UPDATE`;
    const notification = await transaction.appointmentNotification.findUnique({
      include: {
        appointment: { include: { patient: true } },
        grant: { select: { status: true } },
        message: true,
      },
      where: { id: notificationId },
    });
    if (notification === null || notification.status === 'SENT') return null;
    if (notification.grant?.status === 'REVOKED') {
      await transaction.appointmentNotification.update({
        data: { lastError: 'APPOINTMENT_LINK_SUPERSEDED', status: 'FAILED' },
        where: { id: notification.id },
      });
      return null;
    }
    if (notification.message !== null) {
      if (['SENT', 'DELIVERED', 'READ'].includes(notification.message.status)) {
        await transaction.appointmentNotification.update({
          data: { lastError: null, status: 'SENT' },
          where: { id: notification.id },
        });
        return null;
      }
      if (
        notification.message.status === 'FAILED' &&
        notification.message.failureCode === 'OUTBOUND_QUEUE_UNAVAILABLE'
      ) {
        await transaction.message.update({
          data: {
            failureCode: null,
            failureMessage: null,
            outboundSendState: 'NOT_STARTED',
            status: 'QUEUED',
          },
          where: { id: notification.message.id },
        });
      } else if (notification.message.status !== 'QUEUED') {
        return null;
      }
      const connection = await transaction.whatsAppConnection.findFirst({
        where: {
          clinicId: notification.clinicId,
          connectionStatus: 'CONNECTED',
          phoneNumberId: (
            await transaction.conversation.findUniqueOrThrow({
              select: { whatsappPhoneNumberId: true },
              where: { id: notification.message.conversationId },
            })
          ).whatsappPhoneNumberId,
        },
      });
      if (connection === null) return null;
      await transaction.appointmentNotification.update({
        data: { attempts: { increment: 1 }, lastError: null, status: 'QUEUED' },
        where: { id: notification.id },
      });
      return {
        clinicId: notification.clinicId,
        messageId: notification.message.id,
        whatsappConnectionId: connection.id,
      };
    }

    const connection = await transaction.whatsAppConnection.findFirst({
      orderBy: [{ updatedAt: 'desc' }, { id: 'asc' }],
      where: {
        clinicId: notification.clinicId,
        connectionStatus: 'CONNECTED',
        provider: 'META',
      },
    });
    if (connection === null) {
      await this.block(
        transaction,
        notification.id,
        'WHATSAPP_CONNECTION_UNAVAILABLE',
      );
      return null;
    }
    const conversation = await transaction.conversation.upsert({
      create: {
        clinicId: notification.clinicId,
        patientId: notification.appointment.patientId,
        whatsappPhoneNumberId: connection.phoneNumberId,
      },
      update: {},
      where: {
        clinicId_patientId_whatsappPhoneNumberId: {
          clinicId: notification.clinicId,
          patientId: notification.appointment.patientId,
          whatsappPhoneNumberId: connection.phoneNumberId,
        },
      },
    });
    const insideWindow =
      conversation.lastInboundAt !== null &&
      Date.now() - conversation.lastInboundAt.getTime() <= 24 * 60 * 60 * 1_000;
    let content: QueueOutboundMessageInput['content'];
    if (insideWindow) {
      content = {
        deliveryMode: 'TEXT',
        notificationId: notification.id,
        type: 'APPOINTMENT_CONFIRMATION',
      };
    } else {
      const templates = await transaction.messageTemplate.findMany({
        include: { blueprint: true },
        orderBy: [{ updatedAt: 'desc' }, { id: 'asc' }],
        where: {
          approvalStatus: 'APPROVED',
          clinicId: notification.clinicId,
          isActive: true,
          provider: 'META',
          purpose: 'APPOINTMENT_CONFIRMATION',
        },
      });
      const compatible = templates
        .map((template) => ({
          mappings: confirmationTemplateMappings(template),
          template,
        }))
        .find(({ mappings }) => mappings !== null);
      if (compatible?.mappings == null) {
        await this.block(
          transaction,
          notification.id,
          'APPOINTMENT_CONFIRMATION_TEMPLATE_UNAVAILABLE',
        );
        return null;
      }
      content = {
        deliveryMode: 'TEMPLATE',
        languageCode: compatible.template.languageCode,
        notificationId: notification.id,
        parameterMappings: compatible.mappings,
        templateName: compatible.template.providerTemplateName,
        type: 'APPOINTMENT_CONFIRMATION',
      };
    }
    const job = await this.outbound.stageMessage(transaction, {
      clinicId: notification.clinicId,
      content,
      conversationId: conversation.id,
      senderType: 'SYSTEM',
    });
    await transaction.appointmentNotification.update({
      data: {
        attempts: { increment: 1 },
        lastError: null,
        messageId: job.messageId,
        status: 'QUEUED',
      },
      where: { id: notification.id },
    });
    return job;
  }

  private async block(
    transaction: Prisma.TransactionClient,
    notificationId: string,
    code: (typeof CONFIGURATION_BLOCKERS)[number],
  ): Promise<void> {
    await transaction.appointmentNotification.update({
      data: { lastError: code, status: 'FAILED' },
      where: { id: notificationId },
    });
  }
}
