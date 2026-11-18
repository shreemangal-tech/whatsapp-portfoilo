import { ConfigService } from '@nestjs/config';
import { defaultBusinessAssistantText } from '@clinic/contracts';
import { describe, expect, it, vi } from 'vitest';

import { ConversationAutomationService } from './conversation-automation.service.js';
import type { ConversationStateMachine } from './conversation-state-machine.js';

describe('ConversationAutomationService', () => {
  it('never invokes bot transitions or writes state in HUMAN mode', async () => {
    const transition = vi.fn();
    const service = new ConversationAutomationService(
      new ConfigService({ CONVERSATION_INACTIVITY_MINUTES: '30' }),
      {} as never,
      {} as never,
      {} as never,
      { transition } as unknown as ConversationStateMachine,
      {} as never,
    );
    const updateMany = vi.fn();
    const result = await service.processInbound(
      { conversation: { updateMany } } as never,
      {
        botContextJson: {},
        botState: 'HANDOFF',
        clinicId: '11111111-1111-4111-8111-111111111111',
        id: '22222222-2222-4222-8222-222222222222',
        lastInboundAt: null,
        mode: 'HUMAN',
        patientId: '33333333-3333-4333-8333-333333333333',
      },
      { text: 'menu', type: 'TEXT' },
      new Date('2026-08-08T05:00:00.000Z'),
    );
    expect(result).toEqual({ status: 'BYPASSED_HUMAN' });
    expect(transition).not.toHaveBeenCalled();
    expect(updateMany).not.toHaveBeenCalled();
  });

  it('acknowledges a later greeting once without resuming automation or closing the owner handoff', async () => {
    const transition = vi.fn();
    const service = new ConversationAutomationService(
      new ConfigService({ CONVERSATION_INACTIVITY_MINUTES: '30' }),
      {} as never,
      {} as never,
      {} as never,
      { transition } as unknown as ConversationStateMachine,
      {} as never,
      {} as never,
    );
    const findFirst = vi.fn().mockResolvedValue(null);
    const findUnique = vi
      .fn()
      .mockResolvedValue({ welcomeText: 'Namaste from the owner.' });
    const updateMany = vi.fn();
    const handoffAt = new Date('2026-11-17T19:00:00.000Z');
    const result = await service.processInbound(
      {
        message: { findFirst },
        conversation: { updateMany },
        portfolioAssistant: { findUnique },
      } as never,
      {
        botContextJson: {},
        botState: 'PORTFOLIO_MENU',
        clinicId: '11111111-1111-4111-8111-111111111111',
        id: '22222222-2222-4222-8222-222222222222',
        lastInboundAt: handoffAt,
        handoffReason: 'AI_FALLBACK',
        handoffRequestedAt: handoffAt,
        takenOverAt: null,
        mode: 'HUMAN',
        patientId: '33333333-3333-4333-8333-333333333333',
      },
      { text: 'Hi', type: 'TEXT' },
      new Date('2026-11-17T19:25:00.000Z'),
      'wamid.greeting',
    );
    expect(result).toMatchObject({
      status: 'PROCESSED',
      response: { type: 'TEXT', text: 'Namaste from the owner.' },
    });
    expect(findFirst).toHaveBeenCalledWith({
      select: { id: true },
      where: expect.objectContaining({
        clinicId: '11111111-1111-4111-8111-111111111111',
        conversationId: '22222222-2222-4222-8222-222222222222',
        direction: 'OUTBOUND',
        OR: expect.arrayContaining([
          expect.objectContaining({
            senderType: 'USER',
            createdAt: { gte: handoffAt },
          }) as unknown,
          expect.objectContaining({
            senderType: 'BOT',
            status: { in: ['QUEUED', 'SENT', 'DELIVERED', 'READ'] },
          }) as unknown,
        ]) as unknown,
      }) as unknown,
    });
    expect(updateMany).not.toHaveBeenCalled();
    expect(transition).not.toHaveBeenCalled();
    expect(findUnique).toHaveBeenCalledWith({
      where: { clinicId: '11111111-1111-4111-8111-111111111111' },
      select: { welcomeText: true },
    });
  });

  it('uses only the permitted greeting default when the owner has no custom welcome text', async () => {
    const service = new ConversationAutomationService(
      new ConfigService({ CONVERSATION_INACTIVITY_MINUTES: '30' }),
      {} as never,
      {} as never,
      {} as never,
      {} as unknown as ConversationStateMachine,
      {} as never,
      {} as never,
    );
    const result = await service.processInbound(
      {
        message: { findFirst: vi.fn().mockResolvedValue(null) },
        portfolioAssistant: { findUnique: vi.fn().mockResolvedValue(null) },
      } as never,
      {
        botContextJson: {},
        botState: 'PORTFOLIO_MENU',
        clinicId: '11111111-1111-4111-8111-111111111111',
        id: '22222222-2222-4222-8222-222222222222',
        lastInboundAt: null,
        handoffReason: 'AI_FALLBACK',
        handoffRequestedAt: new Date('2026-11-17T19:00:00.000Z'),
        takenOverAt: null,
        mode: 'HUMAN',
        patientId: '33333333-3333-4333-8333-333333333333',
      },
      { text: 'Hello', type: 'TEXT' },
      new Date('2026-11-17T19:25:00.000Z'),
    );
    expect(result.response).toEqual({
      type: 'TEXT',
      text: defaultBusinessAssistantText.welcomeText,
    });
  });

  it('does not acknowledge repeated greetings or bypass an owner response', async () => {
    const service = new ConversationAutomationService(
      new ConfigService({ CONVERSATION_INACTIVITY_MINUTES: '30' }),
      {} as never,
      {} as never,
      {} as never,
      {} as unknown as ConversationStateMachine,
      {} as never,
      {} as never,
    );
    const findFirst = vi.fn().mockResolvedValue({ id: 'existing-outbound' });
    const result = await service.processInbound(
      { message: { findFirst } } as never,
      {
        botContextJson: {},
        botState: 'PORTFOLIO_MENU',
        clinicId: '11111111-1111-4111-8111-111111111111',
        id: '22222222-2222-4222-8222-222222222222',
        lastInboundAt: null,
        handoffReason: 'AI_FALLBACK',
        handoffRequestedAt: new Date('2026-11-17T19:00:00.000Z'),
        takenOverAt: null,
        mode: 'HUMAN',
        patientId: '33333333-3333-4333-8333-333333333333',
      },
      { text: 'Hello', type: 'TEXT' },
      new Date('2026-11-17T19:25:00.000Z'),
    );
    expect(result).toEqual({ status: 'BYPASSED_HUMAN' });
    expect(findFirst).toHaveBeenCalledOnce();
  });

  it('never sends handoff acknowledgements after owner takeover or for non-AI handoffs', async () => {
    const service = new ConversationAutomationService(
      new ConfigService({ CONVERSATION_INACTIVITY_MINUTES: '30' }),
      {} as never,
      {} as never,
      {} as never,
      {} as unknown as ConversationStateMachine,
      {} as never,
      {} as never,
    );
    const findFirst = vi.fn();
    const base = {
      botContextJson: {},
      botState: 'PORTFOLIO_MENU',
      clinicId: '11111111-1111-4111-8111-111111111111',
      id: '22222222-2222-4222-8222-222222222222',
      lastInboundAt: null,
      handoffRequestedAt: new Date('2026-11-17T19:00:00.000Z'),
      mode: 'HUMAN' as const,
      patientId: '33333333-3333-4333-8333-333333333333',
    };
    for (const snapshot of [
      {
        ...base,
        handoffReason: 'AI_FALLBACK',
        takenOverAt: new Date('2026-11-17T19:05:00.000Z'),
      },
      { ...base, handoffReason: 'OWNER_REQUESTED', takenOverAt: null },
    ]) {
      const result = await service.processInbound(
        { message: { findFirst } } as never,
        snapshot,
        { text: 'Hi', type: 'TEXT' },
        new Date('2026-11-17T19:25:00.000Z'),
      );
      expect(result).toEqual({ status: 'BYPASSED_HUMAN' });
    }
    expect(findFirst).not.toHaveBeenCalled();
  });
});
