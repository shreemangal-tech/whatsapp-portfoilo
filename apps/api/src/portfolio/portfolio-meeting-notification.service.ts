import { Injectable, Logger } from '@nestjs/common';
import { formatBusinessMeetingNotice } from '@clinic/contracts';

import { DatabaseService } from '../database/database.service.js';
import { MessagingWindowClosedError } from '../whatsapp/outbound/messaging-policy.service.js';
import { OutboundMessageService } from '../whatsapp/outbound/outbound-message.service.js';

type Meeting = {
  clinicId: string;
  customerPhone: string;
  startsAt: Date;
  endsAt: Date;
  status: string;
};

export type MeetingCustomerNotification =
  | { state: 'QUEUED'; messageId: string }
  | { state: 'MANUAL_REQUIRED'; reason: string }
  | { state: 'FAILED'; reason: string };

/**
 * Reuses the proven outbound WhatsApp queue. Never bypass the 24-hour session
 * policy, invent a meeting URL, or report QUEUED as DELIVERED.
 */
@Injectable()
export class PortfolioMeetingNotificationService {
  private readonly logger = new Logger(PortfolioMeetingNotificationService.name);

  constructor(
    private readonly database: DatabaseService,
    private readonly outbound: OutboundMessageService,
  ) {}

  async notify(meeting: Meeting): Promise<MeetingCustomerNotification> {
    if (!['CONFIRMED', 'REJECTED', 'CANCELLED'].includes(meeting.status)) {
      return { state: 'MANUAL_REQUIRED', reason: 'No final customer status to send.' };
    }
    const client = this.database.client;
    const [calendar, clinic, patient] = await Promise.all([
      client.portfolioCalendar.findUnique({ where: { clinicId: meeting.clinicId } }),
      client.clinic.findUniqueOrThrow({
        where: { id: meeting.clinicId }, select: { timezone: true },
      }),
      client.patient.findFirst({
        where: {
          clinicId: meeting.clinicId,
          whatsappE164: meeting.customerPhone,
          deletedAt: null,
        },
        select: { id: true },
      }),
    ]);
    if (!patient) {
      return { state: 'MANUAL_REQUIRED', reason: 'No WhatsApp customer conversation exists.' };
    }
    const conversation = await client.conversation.findFirst({
      where: { clinicId: meeting.clinicId, patientId: patient.id },
      orderBy: { lastInboundAt: 'desc' },
      select: { id: true },
    });
    if (!conversation) {
      return { state: 'MANUAL_REQUIRED', reason: 'No WhatsApp conversation is available.' };
    }
    const text = formatBusinessMeetingNotice({
      startsAt: meeting.startsAt,
      endsAt: meeting.endsAt,
      status: meeting.status as 'CONFIRMED' | 'REJECTED' | 'CANCELLED',
    }, calendar?.timezone ?? clinic.timezone);
    try {
      const queued = await this.outbound.queueMessage({
        clinicId: meeting.clinicId,
        conversationId: conversation.id,
        senderType: 'SYSTEM',
        content: { type: 'TEXT', text },
      });
      return { state: 'QUEUED', messageId: queued.id };
    } catch (error) {
      if (error instanceof MessagingWindowClosedError) {
        return {
          state: 'MANUAL_REQUIRED',
          reason: 'The WhatsApp customer-service window has closed; an approved utility template is needed.',
        };
      }
      this.logger.warn('Business meeting notice could not be queued through the existing WhatsApp outbound path.');
      return { state: 'FAILED', reason: 'WhatsApp notice could not be queued. Copy and send the customer message manually.' };
    }
  }
}
