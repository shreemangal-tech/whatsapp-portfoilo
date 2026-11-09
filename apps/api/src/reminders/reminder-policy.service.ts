import { Injectable } from '@nestjs/common';
import { reminderSchedule } from '@clinic/contracts';

import type { Prisma } from '@clinic/database';

import { EntitlementService } from '../entitlements/entitlement.service.js';

@Injectable()
export class ReminderPolicyService {
  constructor(private readonly entitlements: EntitlementService) {}

  async syncForAppointment(
    transaction: Prisma.TransactionClient,
    clinicId: string,
    appointmentId: string,
    now = new Date(),
  ): Promise<void> {
    const remindersAllowed = await this.entitlements.hasActiveFeatures(
      clinicId,
      ['whatsapp', 'reminders'],
    );
    const appointment = await transaction.appointment.findFirst({
      include: {
        clinic: {
          select: {
            reminder24HourEnabled: true,
            reminder2HourEnabled: true,
          },
        },
        tokenQueueEntry: {
          include: { queueSession: { select: { startsAt: true } } },
        },
      },
      where: { clinicId, id: appointmentId },
    });
    if (appointment === null) return;

    await transaction.reminderRecord.updateMany({
      data: { status: 'CANCELLED' },
      where: { appointmentId, clinicId, status: 'SCHEDULED' },
    });
    if (appointment.status !== 'CONFIRMED' || !remindersAllowed) return;

    const reminderAnchor =
      appointment.bookingMode === 'TOKEN_QUEUE' &&
      appointment.tokenQueueEntry !== null
        ? appointment.tokenQueueEntry.queueSession.startsAt
        : appointment.startAt;
    for (const reminder of reminderSchedule({
      ...appointment.clinic,
      status: appointment.status,
      allowed: remindersAllowed,
      anchorMillis: reminderAnchor.getTime(),
      nowMillis: now.getTime(),
    })) {
      const scheduledFor = new Date(reminder.scheduledFor);
      await transaction.reminderRecord.upsert({
        create: {
          appointmentId,
          clinicId,
          reminderType: reminder.reminderType,
          scheduledFor,
        },
        update: {
          attempts: 0,
          lastError: null,
          messageId: null,
          providerMessageId: null,
          status: 'SCHEDULED',
        },
        where: {
          appointmentId_reminderType_scheduledFor: {
            appointmentId,
            reminderType: reminder.reminderType,
            scheduledFor,
          },
        },
      });
    }
  }
}
