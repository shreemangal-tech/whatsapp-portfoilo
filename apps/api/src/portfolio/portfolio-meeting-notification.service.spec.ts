import { describe, expect, it, vi } from 'vitest';
import { PortfolioMeetingNotificationService } from './portfolio-meeting-notification.service.js';

const clinicId = 'a66c1172-46d1-42ba-a173-10407f9c44e3';
const meetingId = 'd8d68d8d-2a48-4f92-a36e-a71628a26061';
const noticeId = 'd6e583cd-977e-456e-8a21-c7ef1b2e2c4f';
const meeting = {
  id: meetingId,
  clinicId,
  customerName: 'Business client',
  customerPhone: '+919999999999',
  startsAt: new Date('2099-12-01T10:00:00Z'),
  endsAt: new Date('2099-12-01T10:30:00Z'),
  status: 'CONFIRMED',
};

function setup() {
  const notice = {
    id: noticeId,
    clinicId,
    meetingId,
    kind: 'CONFIRMED',
    status: 'PENDING',
    messageId: null,
    scheduledFor: new Date('2020-01-01T00:00:00Z'),
    nextAttemptAt: new Date('2020-01-01T00:00:00Z'),
    attempts: 0,
    meeting,
  };
  const tx = {
    $queryRaw: vi.fn().mockResolvedValue([]),
    portfolioTurnEnvelope: { findMany: vi.fn().mockResolvedValue([]) },
    portfolioMeetingNotice: {
      findFirst: vi.fn().mockResolvedValue(notice),
      update: vi.fn().mockResolvedValue({}),
    },
    patient: { findFirst: vi.fn().mockResolvedValue({ id: 'patient-id' }) },
    conversation: {
      findFirst: vi.fn().mockResolvedValue({ id: 'conversation-id' }),
    },
    clinic: {
      findUniqueOrThrow: vi.fn().mockResolvedValue({
        timezone: 'Asia/Kolkata',
        portfolioActivatedAt: new Date(),
      }),
    },
    portfolioCalendar: {
      findUnique: vi.fn().mockResolvedValue({ timezone: 'Asia/Kolkata' }),
    },
    messageTemplate: { findFirst: vi.fn().mockResolvedValue(null) },
    message: {
      findFirst: vi.fn(),
      updateMany: vi.fn().mockResolvedValue({ count: 1 }),
    },
    whatsAppConnection: {
      findFirst: vi.fn().mockResolvedValue({ id: 'connection-id' }),
    },
  };
  const client = {
    portfolioMeeting: { findMany: vi.fn().mockResolvedValue([]) },
    portfolioMeetingNotice: {
      findFirst: vi.fn().mockResolvedValue({ id: noticeId }),
      findMany: vi.fn().mockResolvedValue([]),
      createMany: vi.fn().mockResolvedValue({ count: 0 }),
    },
    $transaction: vi.fn(
      async (callback: (transaction: typeof tx) => Promise<unknown>) =>
        callback(tx),
    ),
  };
  const outbound = {
    stageMessage: vi
      .fn<
        (
          transaction: unknown,
          input: { content: { text?: string } },
        ) => Promise<object>
      >()
      .mockResolvedValue({
        clinicId,
        messageId: 'message-id',
        whatsappConnectionId: 'connection-id',
      }),
    enqueueStaged: vi.fn().mockResolvedValue(undefined),
  };
  const service = new PortfolioMeetingNotificationService(
    { client } as never,
    outbound as never,
    { get: vi.fn().mockReturnValue('false') } as never,
  );
  return { service, tx, client, outbound, notice };
}

describe('Durable business WhatsApp notices (code-only tests)', () => {
  it('only stages an owner-configured approved template, never a canned status message', async () => {
    const { service, outbound, tx } = setup();
    tx.messageTemplate.findFirst.mockResolvedValueOnce({
      providerTemplateName: 'business_meeting_update',
      languageCode: 'en',
      componentsJson: [{ type: 'BODY', text: 'Meeting {{1}} at {{2}}' }],
      parameterMappingJson: ['MEETING_STATUS', 'MEETING_DATETIME'],
    });
    await expect(service.notify(meeting)).resolves.toEqual({
      state: 'QUEUED',
      messageId: 'message-id',
    });
    expect(tx.conversation.findFirst).toHaveBeenCalledWith({
      where: { clinicId, patientId: 'patient-id' },
      orderBy: [{ lastInboundAt: 'desc' }, { id: 'asc' }],
      select: { id: true },
    });
    expect(outbound.stageMessage).toHaveBeenCalledWith(
      tx,
      expect.objectContaining({
        clinicId,
        conversationId: 'conversation-id',
        senderType: 'SYSTEM',
        content: expect.objectContaining({
          type: 'TEMPLATE',
          templateName: 'business_meeting_update',
        }) as unknown,
      }),
    );
    const payload = JSON.stringify(
      outbound.stageMessage.mock.calls[0]?.[1].content,
    );
    expect(payload).not.toMatch(
      /https?:\/\/|zoom|meet\.google|teams\.microsoft/i,
    );
    expect(payload).not.toContain('Reminder:');
    expect(tx.portfolioMeetingNotice.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          status: 'QUEUED',
          messageId: 'message-id',
        }) as unknown,
      }),
    );
    expect(outbound.enqueueStaged).toHaveBeenCalledWith({
      clinicId,
      messageId: 'message-id',
      whatsappConnectionId: 'connection-id',
    });
  });

  it('does not send any hardcoded text without an approved Meta utility template', async () => {
    const { service, outbound, tx } = setup();
    await expect(service.notify(meeting)).resolves.toMatchObject({
      state: 'MANUAL_REQUIRED',
    });
    expect(tx.messageTemplate.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          approvalStatus: 'APPROVED',
          category: 'UTILITY',
          purpose: 'BUSINESS_MEETING_STATUS',
        }) as unknown,
      }),
    );
    expect(outbound.enqueueStaged).not.toHaveBeenCalled();
    expect(outbound.stageMessage).not.toHaveBeenCalled();
  });

  it('uses the approved template and maps date/time without any link', async () => {
    const { service, outbound, tx } = setup();
    tx.messageTemplate.findFirst.mockResolvedValueOnce({
      providerTemplateName: 'business_meeting_update',
      languageCode: 'en',
      componentsJson: [{ type: 'BODY', text: 'Meeting {{1}} at {{2}}' }],
      parameterMappingJson: ['MEETING_STATUS', 'MEETING_DATETIME'],
    });
    await expect(service.notify(meeting)).resolves.toMatchObject({
      state: 'QUEUED',
    });
    expect(outbound.stageMessage).toHaveBeenLastCalledWith(
      tx,
      expect.objectContaining({
        content: expect.objectContaining({
          type: 'TEMPLATE',
          templateName: 'business_meeting_update',
        }) as unknown,
      }),
    );
  });

  it('records a manual follow-up if no WhatsApp customer exists', async () => {
    const { service, outbound, tx } = setup();
    tx.patient.findFirst.mockResolvedValueOnce(null);
    await expect(service.notify(meeting)).resolves.toMatchObject({
      state: 'MANUAL_REQUIRED',
    });
    expect(outbound.stageMessage).not.toHaveBeenCalled();
    expect(outbound.enqueueStaged).not.toHaveBeenCalled();
  });

  it('recovers a staged message by requeueing its original ID without creating another', async () => {
    const { service, outbound, tx, notice } = setup();
    tx.portfolioMeetingNotice.findFirst.mockResolvedValueOnce({
      ...notice,
      status: 'QUEUED',
      messageId: 'message-id',
    });
    tx.message.findFirst.mockResolvedValueOnce({
      id: 'message-id',
      conversationId: 'conversation-id',
      status: 'QUEUED',
      outboundSendState: 'NOT_STARTED',
    });
    await expect(service.notify(meeting)).resolves.toMatchObject({
      state: 'QUEUED',
      messageId: 'message-id',
    });
    expect(outbound.stageMessage).not.toHaveBeenCalled();
    expect(outbound.enqueueStaged).toHaveBeenCalledWith(
      {
        clinicId,
        messageId: 'message-id',
        whatsappConnectionId: 'connection-id',
      },
      true,
    );
  });

  it('replays the same known-rejected message after credentials are validated', async () => {
    const { service, tx, outbound, notice } = setup();
    tx.portfolioMeetingNotice.findFirst.mockResolvedValueOnce({
      ...notice,
      status: 'QUEUED',
      messageId: 'message-id',
    });
    tx.message.findFirst.mockResolvedValueOnce({
      id: 'message-id',
      conversationId: 'conversation-id',
      status: 'FAILED',
      outboundSendState: 'REJECTED',
      providerMessageId: null,
      failureCode: 'PROVIDER_AUTHENTICATION_FAILED',
    });
    tx.whatsAppConnection.findFirst.mockResolvedValueOnce({
      id: 'connection-id',
      credentialsStatus: 'VALIDATED',
    });

    await expect(service.notify(meeting)).resolves.toEqual({
      state: 'QUEUED',
      messageId: 'message-id',
    });
    expect(tx.message.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          clinicId,
          id: 'message-id',
          outboundSendState: 'REJECTED',
          providerMessageId: null,
        }) as unknown,
        data: expect.objectContaining({
          status: 'QUEUED',
          outboundSendState: 'NOT_STARTED',
        }) as unknown,
      }),
    );
    expect(outbound.stageMessage).not.toHaveBeenCalled();
    expect(outbound.enqueueStaged).toHaveBeenCalledWith(
      {
        clinicId,
        messageId: 'message-id',
        whatsappConnectionId: 'connection-id',
      },
      true,
    );
  });

  it('keeps an ambiguous provider send pending without automatically re-sending', async () => {
    const { service, tx, outbound, notice } = setup();
    tx.portfolioMeetingNotice.findFirst.mockResolvedValueOnce({
      ...notice,
      status: 'QUEUED',
      messageId: 'message-id',
    });
    tx.message.findFirst.mockResolvedValueOnce({
      id: 'message-id',
      status: 'QUEUED',
      outboundSendState: 'UNCERTAIN',
    });
    await expect(service.notify(meeting)).resolves.toMatchObject({
      state: 'PENDING',
    });
    expect(outbound.enqueueStaged).not.toHaveBeenCalled();
    expect(outbound.stageMessage).not.toHaveBeenCalled();
  });

  it('does not stage a reminder after the meeting has been cancelled', async () => {
    const { service, outbound, tx, client, notice } = setup();
    tx.portfolioMeetingNotice.findFirst.mockResolvedValueOnce({
      ...notice,
      kind: 'HOUR_BEFORE',
      meeting: { ...meeting, status: 'CANCELLED' },
    });
    client.portfolioMeetingNotice.findMany.mockResolvedValueOnce([
      { id: noticeId, clinicId },
    ]);
    await service.reconcile();
    expect(outbound.stageMessage).not.toHaveBeenCalled();
    expect(tx.portfolioMeetingNotice.update).toHaveBeenCalledWith({
      where: { id: noticeId },
      data: { status: 'CANCELLED' },
    });
  });

  it('backfills missing reminders for previously confirmed upcoming meetings', async () => {
    const { service, client } = setup();
    client.portfolioMeeting.findMany.mockResolvedValueOnce([
      { ...meeting, updatedAt: new Date() },
    ]);
    await service.reconcile();
    expect(client.portfolioMeetingNotice.createMany).toHaveBeenCalledWith(
      expect.objectContaining({
        skipDuplicates: true,
        data: expect.arrayContaining([
          expect.objectContaining({ kind: 'DAY_BEFORE', clinicId, meetingId }),
          expect.objectContaining({ kind: 'HOUR_BEFORE', clinicId, meetingId }),
        ]) as unknown,
      }),
    );
  });
});
