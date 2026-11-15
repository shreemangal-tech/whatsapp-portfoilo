import { describe, expect, it, vi } from 'vitest';
import type { Prisma } from '@clinic/database';
import { recordPortfolioMeetingTransition } from './portfolio-meeting-outbox.js';

const meeting = {
  id: 'd8d68d8d-2a48-4f92-a36e-a71628a26061',
  clinicId: 'a66c1172-46d1-42ba-a173-10407f9c44e3',
  status: 'CONFIRMED',
  startsAt: new Date('2099-12-01T10:00:00Z'),
  updatedAt: new Date('2099-11-01T10:00:00Z'),
};

function mockTransaction() {
  return {
    portfolioMeetingNotice: {
      create: vi
        .fn<
          (input: {
            data: Prisma.PortfolioMeetingNoticeUncheckedCreateInput;
          }) => Promise<object>
        >()
        .mockResolvedValue({}),
      updateMany: vi.fn().mockResolvedValue({ count: 2 }),
      findMany: vi.fn().mockResolvedValue([]),
      update: vi.fn().mockResolvedValue({}),
    },
    message: { updateMany: vi.fn().mockResolvedValue({ count: 1 }) },
  };
}

describe('Portfolio meeting outbox (code-only tests)', () => {
  it('writes confirmation and both reminders atomically for a confirmed meeting', async () => {
    const tx = mockTransaction();
    await recordPortfolioMeetingTransition(tx as never, meeting);
    expect(tx.portfolioMeetingNotice.create).toHaveBeenCalledTimes(3);
    const rows = tx.portfolioMeetingNotice.create.mock.calls.map(
      (call) => call[0].data,
    );
    expect(rows.map((row) => row.kind)).toEqual([
      'CONFIRMED',
      'DAY_BEFORE',
      'HOUR_BEFORE',
    ]);
    expect(
      rows.every(
        (row) =>
          row.clinicId === meeting.clinicId && row.meetingId === meeting.id,
      ),
    ).toBe(true);
    expect(rows[1]?.scheduledFor).toEqual(new Date('2099-11-30T10:00:00.000Z'));
    expect(rows[2]?.scheduledFor).toEqual(new Date('2099-12-01T09:00:00.000Z'));
  });

  it('does not duplicate the immediate reply already sent by the WhatsApp bot', async () => {
    const tx = mockTransaction();
    await recordPortfolioMeetingTransition(tx as never, meeting, {
      customerAlreadyNotified: true,
    });
    expect(tx.portfolioMeetingNotice.create).toHaveBeenCalledTimes(2);
    expect(
      tx.portfolioMeetingNotice.create.mock.calls.map(
        (call) => call[0].data.kind,
      ),
    ).toEqual(['DAY_BEFORE', 'HOUR_BEFORE']);
  });

  it('cancels unsent reminders and writes a cancellation notice', async () => {
    const tx = mockTransaction();
    await recordPortfolioMeetingTransition(tx as never, {
      ...meeting,
      status: 'CANCELLED',
    });
    expect(tx.portfolioMeetingNotice.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          clinicId: meeting.clinicId,
          meetingId: meeting.id,
        }) as unknown,
        data: { status: 'CANCELLED' },
      }),
    );
    expect(tx.portfolioMeetingNotice.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        kind: 'CANCELLED',
        clinicId: meeting.clinicId,
      }) as unknown,
    });
  });

  it('suppresses a queued but not yet claimed confirmation when the owner cancels', async () => {
    const tx = mockTransaction();
    tx.portfolioMeetingNotice.findMany.mockResolvedValueOnce([
      { id: 'notice-id', messageId: 'message-id' },
    ]);
    await recordPortfolioMeetingTransition(tx as never, {
      ...meeting,
      status: 'CANCELLED',
    });
    expect(tx.message.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          status: 'QUEUED',
          outboundSendState: 'NOT_STARTED',
        }) as unknown,
        data: expect.objectContaining({
          status: 'FAILED',
          failureCode: 'BUSINESS_MEETING_CHANGED',
        }) as unknown,
      }),
    );
    expect(tx.portfolioMeetingNotice.update).toHaveBeenCalledWith({
      where: { id: 'notice-id' },
      data: { status: 'CANCELLED' },
    });
  });
});
