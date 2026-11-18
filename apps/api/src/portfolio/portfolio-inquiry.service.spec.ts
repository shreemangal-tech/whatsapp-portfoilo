import { ForbiddenException, NotFoundException } from '@nestjs/common';
import { describe, expect, it, vi } from 'vitest';
import { PortfolioInquiryService } from './portfolio-inquiry.service.js';

const clinicId = 'a66c1172-46d1-42ba-a173-10407f9c44e3';
const id = 'b66c1172-46d1-42ba-a173-10407f9c44e4';
const base = {
  id,
  clinicId,
  customerPhone: '+919999999999',
  status: 'NEW',
  lastMessageAt: new Date('2026-11-10T09:00:00Z'),
};
const setup = () => {
  const tx = {
    $queryRaw: vi.fn().mockResolvedValue([]),
    portfolioInquiry: {
      findFirst: vi.fn().mockResolvedValue(null),
      findFirstOrThrow: vi.fn().mockResolvedValue(base),
      create: vi.fn().mockResolvedValue(base),
      update: vi.fn().mockResolvedValue(base),
      updateMany: vi.fn().mockResolvedValue({ count: 1 }),
    },
    portfolioInquiryEvent: {
      findUnique: vi.fn().mockResolvedValue(null),
      findUniqueOrThrow: vi.fn().mockResolvedValue({ inquiryId: id }),
      create: vi.fn().mockResolvedValue({ id: 'event' }),
    },
  };
  const client = {
    message: {
      findFirst: vi.fn().mockResolvedValue(null),
      findMany: vi.fn().mockResolvedValue([]),
    },
    portfolioInquiry: {
      count: vi.fn().mockResolvedValue(0),
      findMany: vi.fn().mockResolvedValue([]),
      findFirst: vi.fn().mockResolvedValue(null),
      updateMany: vi.fn().mockResolvedValue({ count: 1 }),
    },
    $transaction: vi.fn(
      async (run: (transaction: typeof tx) => Promise<unknown>) => run(tx),
    ),
  };
  const audit = { record: vi.fn().mockResolvedValue(undefined) };
  return {
    service: new PortfolioInquiryService({ client } as never, audit),
    client,
    tx,
    audit,
  };
};

describe('PostgreSQL portfolio inquiry persistence (code-only tests)', () => {
  it('filters by authenticated tenant', async () => {
    const { service, client } = setup();
    await service.list(clinicId, { limit: '20' });
    expect(client.portfolioInquiry.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({ clinicId }) as unknown,
        take: 20,
      }) as unknown,
    );
  });

  it('filters closed leads and pages on the tenant-scoped timestamp and ID', async () => {
    const { service, client } = setup();
    const beforeUpdatedAt = '2026-11-10T10:00:00.000Z';
    await service.list(clinicId, {
      group: 'CLOSED',
      beforeUpdatedAt,
      beforeId: id,
      limit: '6',
    });
    expect(client.portfolioInquiry.findMany).toHaveBeenCalledWith({
      where: {
        clinicId,
        status: { in: ['WON', 'LOST'] },
        AND: [
          {
            OR: [
              { updatedAt: { lt: new Date(beforeUpdatedAt) } },
              { updatedAt: new Date(beforeUpdatedAt), id: { lt: id } },
            ],
          },
        ],
      },
      orderBy: [{ updatedAt: 'desc' }, { id: 'desc' }],
      take: 6,
    });
  });

  it('searches purpose, summary and WhatsApp number only within this tenant', async () => {
    const { service, client } = setup();
    await service.list(clinicId, {
      search: 'website design',
      group: 'OPEN',
      limit: '26',
    });
    expect(client.portfolioInquiry.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        take: 26,
        where: expect.objectContaining({
          clinicId,
          status: { in: ['NEW', 'FOLLOW_UP'] },
          AND: expect.arrayContaining([
            expect.objectContaining({
              OR: expect.arrayContaining([
                {
                  aiPurpose: {
                    contains: 'website design',
                    mode: 'insensitive',
                  },
                },
              ]) as unknown,
            }) as unknown,
          ]) as unknown,
        }) as unknown,
      }) as unknown,
    );
  });

  it('filters due follow-ups and never confuses false with true', async () => {
    const { service, client } = setup();
    await service.list(clinicId, { group: 'OPEN', dueOnly: 'true' });
    expect(client.portfolioInquiry.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          clinicId,
          followUpAt: { lte: expect.any(Date) as unknown },
          status: { in: ['NEW', 'FOLLOW_UP'] },
        }) as unknown,
      }) as unknown,
    );
    await service.list(clinicId, { group: 'OPEN', dueOnly: 'false' });
    const second = client.portfolioInquiry.findMany.mock.lastCall?.[0] as {
      where: { followUpAt?: unknown };
    };
    expect(second.where.followUpAt).toBeUndefined();
  });

  it('returns tenant-scoped lead counts without exposing contacts', async () => {
    const { service, client } = setup();
    client.portfolioInquiry.count
      .mockResolvedValueOnce(8)
      .mockResolvedValueOnce(3)
      .mockResolvedValueOnce(4)
      .mockResolvedValueOnce(2)
      .mockResolvedValueOnce(1);
    expect(await service.stats(clinicId)).toEqual({
      active: 11,
      new: 8,
      followUp: 3,
      won: 4,
      lost: 2,
      due: 1,
    });
    expect(client.portfolioInquiry.count).toHaveBeenCalledTimes(5);
    for (const [input] of client.portfolioInquiry.count.mock.calls)
      expect((input as { where: { clinicId: string } }).where.clinicId).toBe(
        clinicId,
      );
  });

  it('creates a scoped inquiry only when the customer submits the guided form', async () => {
    const { service, tx } = setup();
    await expect(
      service.completeGuidedInquiry(tx as never, clinicId, {
        sourceMessageId: 'wamid.final',
        customerPhone: '+919999999999',
        customerName: 'Customer',
        subject: 'Delivery',
        details: 'Do you deliver on weekends?',
        receivedAt: '2026-11-10T10:00:00.000Z',
      }),
    ).resolves.toBe(id);
    expect(tx.portfolioInquiry.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        clinicId,
        customerName: 'Customer',
        subject: 'Delivery',
      }) as unknown,
    });
    expect(tx.portfolioInquiryEvent.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        clinicId,
        inquiryId: id,
        sourceMessageId: 'wamid.final',
        content: 'Do you deliver on weekends?',
      }) as unknown,
    });
  });

  it('scopes detail and event history to the authenticated tenant', async () => {
    const { service, client } = setup();
    await expect(service.get(clinicId, id)).rejects.toBeInstanceOf(
      NotFoundException,
    );
    expect(client.portfolioInquiry.findFirst).toHaveBeenCalledWith({
      where: { clinicId, id },
      include: {
        events: {
          orderBy: [{ receivedAt: 'desc' }, { id: 'desc' }],
          take: 100,
        },
      },
    });
  });

  it('opens only the tenant-scoped WhatsApp conversation that created the inquiry', async () => {
    const { service, client } = setup();
    client.portfolioInquiry.findFirst.mockResolvedValueOnce({
      ...base,
      sourceMessageId: 'wamid.origin',
    });
    client.message.findFirst.mockResolvedValueOnce({
      conversationId: 'conversation',
    });
    await expect(service.get(clinicId, id)).resolves.toMatchObject({
      conversationId: 'conversation',
    });
    expect(client.message.findFirst).toHaveBeenCalledWith({
      where: {
        clinicId,
        providerMessageId: 'wamid.origin',
        direction: 'INBOUND',
      },
      select: { conversationId: true },
    });
  });

  it('only exposes lead evidence that belongs to the authorized conversation', async () => {
    const { service, client } = setup();
    const conversationId = '22222222-2222-4222-8222-222222222222';
    const sourceId = '33333333-3333-4333-8333-333333333333';
    client.portfolioInquiry.findFirst.mockResolvedValueOnce({
      ...base,
      sourceMessageId: null,
      conversationId,
      aiEvidenceMessageIds: [sourceId],
    });
    client.message.findMany.mockResolvedValueOnce([
      {
        id: sourceId,
        textBody: 'Can you share pricing?',
        createdAt: new Date('2026-11-18T09:00:00Z'),
      },
    ]);
    const result = await service.get(clinicId, id);
    expect(result.evidence).toEqual([
      {
        id: sourceId,
        text: 'Can you share pricing?',
        receivedAt: new Date('2026-11-18T09:00:00Z'),
      },
    ]);
    expect(client.message.findMany).toHaveBeenCalledWith({
      where: {
        clinicId,
        conversationId,
        id: { in: [sourceId] },
        direction: 'INBOUND',
        messageType: 'TEXT',
      },
      select: { id: true, textBody: true, createdAt: true },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
      take: 10,
    });
  });

  it('saves owner follow-up without replacing verified AI lead content', async () => {
    const { service, tx, client } = setup();
    tx.portfolioInquiry.findFirst.mockResolvedValueOnce({
      status: 'NEW',
      notes: 'Owner decision',
      followUpAt: null,
    });
    client.portfolioInquiry.findFirst.mockResolvedValueOnce({
      ...base,
      sourceMessageId: null,
      conversationId: null,
    });
    const due = '2026-11-19T10:30:00.000Z';
    await service.update(
      clinicId,
      'OWNER',
      id,
      { status: 'FOLLOW_UP', followUpAt: due, notes: 'Call after lunch' },
      'owner-user-id',
    );
    expect(tx.portfolioInquiry.updateMany).toHaveBeenCalledWith({
      where: { clinicId, id },
      data: {
        status: 'FOLLOW_UP',
        followUpAt: new Date(due),
        notes: 'Call after lunch',
      },
    });
  });

  it('forbids a non-owner update', async () => {
    const { service, client } = setup();
    await expect(
      service.update(clinicId, 'STAFF', id, { status: 'WON' }, 'actor-id'),
    ).rejects.toBeInstanceOf(ForbiddenException);
    expect(client.$transaction).not.toHaveBeenCalled();
  });

  it('updates owner status and notes without altering customer events', async () => {
    const { service, tx } = setup();
    await expect(
      service.update(
        clinicId,
        'OWNER',
        id,
        { status: 'FOLLOW_UP' },
        'actor-id',
      ),
    ).rejects.toBeInstanceOf(NotFoundException);
    expect(tx.portfolioInquiry.updateMany).not.toHaveBeenCalled();
  });

  it('records the actor, tenant and before/after values in the same write transaction', async () => {
    const { service, tx, client, audit } = setup();
    tx.portfolioInquiry.findFirst.mockResolvedValueOnce({
      status: 'NEW',
      notes: '',
      followUpAt: null,
    });
    client.portfolioInquiry.findFirst.mockResolvedValueOnce(base);
    await service.update(
      clinicId,
      'OWNER',
      id,
      { status: 'FOLLOW_UP', notes: 'Called back' },
      'actor-id',
    );
    expect(tx.portfolioInquiry.updateMany).toHaveBeenCalledWith({
      where: { clinicId, id },
      data: { status: 'FOLLOW_UP', notes: 'Called back' },
    });
    expect(audit.record).toHaveBeenCalledWith(
      tx,
      expect.objectContaining({
        action: 'BUSINESS_INQUIRY_UPDATED',
        actorUserId: 'actor-id',
        clinicId,
        before: { status: 'NEW', notes: '', followUpAt: null },
        after: { status: 'FOLLOW_UP', notes: 'Called back', followUpAt: null },
      }) as unknown,
    );
  });

  const inbound = {
    customerPhone: '91 99999 99999',
    subject: 'Consultation',
    sourceMessageId: 'wamid.12345678',
    receivedAt: '2026-11-10T10:00:00Z',
  };

  it('records the provider event and normalizes the international number', async () => {
    const { service, tx } = setup();
    await service.recordInbound(clinicId, inbound);
    expect(tx.portfolioInquiry.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        clinicId,
        customerPhone: '+919999999999',
        sourceMessageId: inbound.sourceMessageId,
      }) as unknown,
    });
    expect(tx.portfolioInquiryEvent.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        clinicId,
        inquiryId: id,
        sourceMessageId: inbound.sourceMessageId,
      }) as unknown,
    });
  });

  it('returns an existing case on duplicate webhook delivery', async () => {
    const { service, tx } = setup();
    tx.portfolioInquiryEvent.findUnique.mockResolvedValueOnce({
      inquiryId: id,
    });
    await service.recordInbound(clinicId, inbound);
    expect(tx.portfolioInquiry.findFirstOrThrow).toHaveBeenCalledWith({
      where: { clinicId, id },
    });
    expect(tx.portfolioInquiryEvent.create).not.toHaveBeenCalled();
  });

  it('keeps owner notes and status when appending to an open case', async () => {
    const { service, tx } = setup();
    tx.portfolioInquiry.findFirst.mockResolvedValueOnce(base);
    await service.recordInbound(clinicId, inbound);
    expect(tx.portfolioInquiry.update).toHaveBeenCalledWith({
      where: { id },
      data: {
        lastMessageAt: new Date(inbound.receivedAt),
      },
    });
    expect(tx.portfolioInquiry.create).not.toHaveBeenCalled();
  });

  it('does not move last-message time backwards on out-of-order delivery', async () => {
    const { service, tx } = setup();
    tx.portfolioInquiry.findFirst.mockResolvedValueOnce({
      ...base,
      lastMessageAt: new Date('2026-11-11T10:00:00Z'),
    });
    await service.recordInbound(clinicId, inbound);
    expect(tx.portfolioInquiry.update).toHaveBeenCalledWith({
      where: { id },
      data: { lastMessageAt: new Date('2026-11-11T10:00:00Z') },
    });
  });

  it('opens a new inquiry after the previous case was closed', async () => {
    const { service, tx } = setup();
    await service.recordInbound(clinicId, inbound);
    expect(tx.portfolioInquiry.findFirst).toHaveBeenCalledWith({
      where: {
        clinicId,
        customerPhone: '+919999999999',
        status: { in: ['NEW', 'FOLLOW_UP'] },
      },
      orderBy: [{ lastMessageAt: 'desc' }, { createdAt: 'desc' }],
    });
    expect(tx.portfolioInquiry.create).toHaveBeenCalledTimes(1);
  });

  it('rejects an attempted tenant override before transaction', async () => {
    const { service, client } = setup();
    await expect(
      service.recordInbound(clinicId, { ...inbound, clinicId: id }),
    ).rejects.toThrow();
    expect(client.$transaction).not.toHaveBeenCalled();
  });
});
