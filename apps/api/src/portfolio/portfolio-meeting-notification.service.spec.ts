import { describe, expect, it, vi } from 'vitest';
import { PortfolioMeetingNotificationService } from './portfolio-meeting-notification.service.js';
import { MessagingWindowClosedError } from '../whatsapp/outbound/messaging-policy.service.js';

const clinicId = 'a66c1172-46d1-42ba-a173-10407f9c44e3';
const meeting = {
  clinicId,
  customerPhone: '+919999999999',
  startsAt: new Date('2026-12-01T10:00:00Z'),
  endsAt: new Date('2026-12-01T10:30:00Z'),
  status: 'CONFIRMED',
};

const setup = () => {
  const client = {
    portfolioCalendar: { findUnique: vi.fn().mockResolvedValue({ timezone: 'Asia/Kolkata' }) },
    clinic: { findUniqueOrThrow: vi.fn().mockResolvedValue({ timezone: 'Asia/Kolkata' }) },
    patient: { findFirst: vi.fn().mockResolvedValue({ id: 'patient-id' }) },
    conversation: { findFirst: vi.fn().mockResolvedValue({ id: 'conversation-id' }) },
  };
  const outbound = {
    queueMessage: vi.fn().mockResolvedValue({ id: 'message-id', status: 'QUEUED' }),
  };
  const service = new PortfolioMeetingNotificationService(
    { client } as never, outbound as never,
  );
  return { service, client, outbound };
};

describe('Existing WhatsApp outbound for business meetings (tests written only)', () => {
  it('queues only a date/time confirmation and never a meeting URL', async () => {
    const { service, outbound } = setup();
    await expect(service.notify(meeting)).resolves.toEqual({
      state: 'QUEUED', messageId: 'message-id',
    });
    expect(outbound.queueMessage).toHaveBeenCalledWith(
      expect.objectContaining({
        clinicId,
        conversationId: 'conversation-id',
        senderType: 'SYSTEM',
        content: expect.objectContaining({
          type: 'TEXT', text: expect.stringContaining('3:30 PM'),
        }),
      }),
    );
    const content = outbound.queueMessage.mock.calls[0]?.[0]?.content;
    expect(content.text).not.toMatch(/https?:\/\/|zoom|meet\.google/i);
  });

  it('respects the existing 24-hour messaging policy and requests a template', async () => {
    const { service, outbound } = setup();
    outbound.queueMessage.mockRejectedValueOnce(new MessagingWindowClosedError());
    const result = await service.notify(meeting);
    expect(result).toMatchObject({ state: 'MANUAL_REQUIRED' });
  });

  it('does not claim the customer received a message when no conversation exists', async () => {
    const { service, client, outbound } = setup();
    client.patient.findFirst.mockResolvedValueOnce(null);
    await expect(service.notify(meeting)).resolves.toMatchObject({
      state: 'MANUAL_REQUIRED',
    });
    expect(outbound.queueMessage).not.toHaveBeenCalled();
  });
});
